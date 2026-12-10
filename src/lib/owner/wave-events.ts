// Wave's payment notices: checking one really came from Wave, and reading it.
// Pure; runs the same in the server runtime and in tests.
//
// Checked against Wave's published guide: the header is
// `x-wave-signature: t=<unix seconds>,v1=<hex>`, the signed text is
// `<t>.<raw body>` under HMAC-SHA256, and the body is
// { event_id, event_type, business_id, data }. Most field names INSIDE `data`
// are not pinned yet: no real delivery has been seen. Until one has, a notice
// whose money fields can't be read is kept and shown, never turned into a number.
//
// Known from the platform check of 3 Nov: there is no deposit event of its own.
// Deposit figures ride inside estimate.paid / .partially_paid / .overpaid as
// `deposit_amount_paid` and `remaining_deposit_balance`, beside
// `estimate_total_amount`. Those are running totals, so they are read as what
// Wave says the deposit stands at and never as a payment.
import { waveCents } from "./wave-map";

export const NOTICE_MAX_AGE_MS = 5 * 60_000;
/** Business:5bf99373-ec14-47e3-aad1-cca868ccb05d, as a notice carries it. */
export const WAVE_BUSINESS_UUID = "5bf99373-ec14-47e3-aad1-cca868ccb05d";

export type SignatureProblem = "no_signature" | "bad_format" | "stale" | "mismatch";

export function parseSignature(header: string | null): { t: string; v1: string } | null {
  if (!header) return null;
  const parts = new Map(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
    }),
  );
  const t = parts.get("t");
  const v1 = parts.get("v1");
  if (!t || !v1 || !/^\d{9,13}$/.test(t) || !/^[0-9a-f]{64}$/i.test(v1)) return null;
  return { t, v1 };
}

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function signNotice(secret: string, t: string, rawBody: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${rawBody}`)));
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Null when the notice is genuine and fresh; otherwise why it is refused. */
export async function signatureProblem(
  secret: string,
  header: string | null,
  rawBody: string,
  now: number,
): Promise<SignatureProblem | null> {
  if (!header) return "no_signature";
  const sig = parseSignature(header);
  if (!sig) return "bad_format";
  const sentMs = sig.t.length > 10 ? Number(sig.t) : Number(sig.t) * 1000;
  // Too old or too far ahead: either way it is not a delivery made just now.
  if (Math.abs(now - sentMs) > NOTICE_MAX_AGE_MS) return "stale";
  const expected = await signNotice(secret, sig.t, rawBody);
  return sameText(expected, sig.v1.toLowerCase()) ? null : "mismatch";
}

/** A notice carries bare ids; the API wants `Business:<b>;<Kind>:<id>` in Base64. */
export function waveApiId(
  kind: "Invoice" | "Estimate",
  rawId: string,
  business = WAVE_BUSINESS_UUID,
) {
  return btoa(`Business:${business};${kind}:${rawId}`);
}

export const NOTICE_TYPES = [
  "estimate.accepted",
  "estimate.sent",
  "estimate.viewed",
  "estimate.paid",
  "estimate.partially_paid",
  "estimate.overpaid",
  "estimate.approved",
  "estimate.reset",
  "estimate.expired",
  "invoice.approved",
  "invoice.sent",
  "invoice.viewed",
  "invoice.overdue",
  "invoice.paid",
  "invoice.partially_paid",
  "invoice.overpaid",
  "checkout.paid",
] as const;
export type NoticeType = (typeof NOTICE_TYPES)[number];
const MONEY_TYPES = new Set<string>([
  "estimate.paid",
  "estimate.partially_paid",
  "estimate.overpaid",
  "invoice.paid",
  "invoice.partially_paid",
  "invoice.overpaid",
  "checkout.paid",
]);

export type WaveNotice = {
  eventId: string;
  type: string;
  businessId: string;
  known: boolean;
  /** A payment arrived. */
  money: boolean;
  /** API-form id of the estimate or invoice it is about, when the notice names one. */
  estimateId: string | null;
  invoiceId: string | null;
  /** Only set when the notice carries BOTH a payment id and its amount. */
  payment: { id: string; amountCents: number; at: string | null } | null;
  /**
   * What Wave says a quote's deposit stands at, on the estimate money notices
   * only. Running totals: for reading, never added to a ledger as a payment.
   */
  deposit: {
    paidCents: number | null;
    remainingCents: number | null;
    estimateTotalCents: number | null;
  } | null;
};

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Reads a notice body. Null when it is not a notice at all. */
export function readNotice(body: unknown): WaveNotice | null {
  const b = obj(body);
  const eventId = str(b["event_id"]);
  const type = str(b["event_type"]);
  const businessId = str(b["business_id"]);
  if (!eventId || !type || !businessId) return null;
  const data = obj(b["data"]);
  const family = type.split(".")[0];
  const idOf = (name: "estimate" | "invoice") =>
    str(data[`${name}_id`]) ??
    str(obj(data[name])["id"]) ??
    (family === name ? str(data["id"]) : null);
  const est = idOf("estimate");
  const inv = idOf("invoice");
  const pay = obj(data["payment"]);
  const payId = str(data["payment_id"]) ?? str(pay["id"]);
  // Only a per-payment amount will do. A running total ("amount_paid") is not
  // one payment, so it is never read as one.
  const cents = waveCents(str(pay["amount"]) ?? str(data["payment_amount"]));
  const at = str(pay["created_at"]) ?? str(pay["payment_date"]) ?? str(data["paid_at"]);
  const money = MONEY_TYPES.has(type);
  const paidCents = waveCents(str(data["deposit_amount_paid"]));
  const remainingCents = waveCents(str(data["remaining_deposit_balance"]));
  const estimateTotalCents = waveCents(str(data["estimate_total_amount"]));
  const deposit =
    money && family === "estimate" && (paidCents !== null || remainingCents !== null)
      ? { paidCents, remainingCents, estimateTotalCents }
      : null;
  return {
    eventId,
    type,
    businessId,
    known: (NOTICE_TYPES as readonly string[]).includes(type),
    money,
    estimateId: est ? waveApiId("Estimate", est, businessId) : null,
    invoiceId: inv ? waveApiId("Invoice", inv, businessId) : null,
    payment:
      money && payId && cents !== null && cents > 0 ? { id: payId, amountCents: cents, at } : null,
    deposit,
  };
}

export type LedgerRowLite = {
  id: string;
  amountCents: number;
  source: "app" | "wave_notice";
  writeState: string;
  waveId: string | null;
  takenAt: string;
};

/**
 * Where a payment Wave told us about belongs in a job's ledger. A payment the
 * app wrote itself must never be counted a second time when Wave reports it:
 *  - already there under that Wave id: skip.
 *  - an app event for the same amount still waiting to hear back from Wave: the
 *    notice IS that payment landing, so the id is attached to it.
 *  - otherwise it is new money: insert.
 */
export function placePayment(
  ledger: LedgerRowLite[],
  payment: { id: string; amountCents: number },
  now: number,
): { action: "skip" } | { action: "attach"; eventId: string } | { action: "insert" } {
  if (ledger.some((e) => e.waveId === payment.id)) return { action: "skip" };
  const waiting = ledger.filter(
    (e) =>
      e.source === "app" &&
      !e.waveId &&
      (e.writeState === "saving" || e.writeState === "unsure") &&
      e.amountCents === payment.amountCents &&
      now - Date.parse(e.takenAt) < 24 * 3_600_000,
  );
  // Two waiting for the same amount: the older one is the one that landed first.
  const oldest = waiting.sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt))[0];
  if (oldest) return { action: "attach", eventId: oldest.id };
  return { action: "insert" };
}

// ---- Health: silence as well as failure ------------------------------------------

export type NoticeHealth = {
  /** When notices were switched on at Wave. Null: not on, nothing is said. */
  expectedSince: string | null;
  lastNoticeAt: string | null;
  /** Deliveries refused since the last good one (bad signature, stale, unreadable). */
  refusedInARow: number;
  lastRefusedAt: string | null;
  /** Notices kept but not filed in the last day. */
  unfiled: { at: string; what: string }[];
  /** The newest payment Wave's own records show, from the hourly read. */
  latestWavePaymentAt: string | null;
};
/** Wave gives up after this many failed deliveries in a row. */
export const WAVE_SUSPENDS_AFTER = 10;
export const REFUSALS_WORTH_SAYING = 3;
export const SILENCE_AFTER_MS = 30 * 60_000;

const clock = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  })
    .format(new Date(iso))
    .replace(/\u202F/g, " ");

/** One line for Today, or null while notices are off or healthy. */
export function noticeLine(h: NoticeHealth | undefined, now: number): string | null {
  if (!h?.expectedSince) return null;
  if (h.refusedInARow >= REFUSALS_WORTH_SAYING)
    return `Wave's payment notices are being turned away (${h.refusedInARow} in a row). After ${WAVE_SUSPENDS_AFTER}, Wave stops sending them. Money shown on jobs may be behind; check Wave.`;
  const heardMs = Math.max(
    Date.parse(h.expectedSince),
    h.lastNoticeAt ? Date.parse(h.lastNoticeAt) : 0,
  );
  if (h.latestWavePaymentAt) {
    const paid = Date.parse(h.latestWavePaymentAt);
    if (paid > heardMs + SILENCE_AFTER_MS && now - paid > SILENCE_AFTER_MS)
      return `Wave shows a payment from ${clock(h.latestWavePaymentAt)} that this app was never told about. Its payment notices may have stopped, so money shown on jobs may be behind. Check Wave.`;
  }
  const u = h.unfiled[0];
  if (u)
    return `A payment notice from Wave (${clock(u.at)}) couldn't be put on a job: ${u.what}. Check it in Wave.`;
  return null;
}
