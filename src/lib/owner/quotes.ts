// Quote engine logic: pure, offline, shared by the browser and the server.
// Nothing here talks to Wave.
import { CATALOG_SNAPSHOT } from "./quotes-catalog";
import type { OwnerRequest } from "./types";

export type VehicleSize = "car" | "suv" | "xl";
export const SIZES: VehicleSize[] = ["car", "suv", "xl"];
export const SIZE_LABELS: Record<VehicleSize, string> = {
  car: "Car",
  suv: "SUV",
  xl: "Large SUV or truck",
};

export type CatalogProduct = { id: string; name: string; unitPrice: string; taxed: boolean };

/** One row of the quote_service_map table. */
export type MapRow = {
  service: string;
  size: string;
  pricing_mode: string;
  wave_product_id: string | null;
  label: string | null;
};

/** The only tax a quote may ever carry: NJ State Tax (6.625%). */
export const STATE_TAX_ID =
  "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1NhbGVzVGF4OjE5NjQzNTk1ODE=";
export const STATE_TAX_RATE = 0.06625;
/** Amex and card-fee taxes exist in the catalogue and must never be attached. */
export const FORBIDDEN_TAX_IDS = [
  "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1NhbGVzVGF4OjE5NjgwNzQzNjk=",
  "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1NhbGVzVGF4OjE5NjY5OTU0MDk=",
];

export type QuoteLine = {
  key: string;
  productId: string | null;
  name: string;
  quantity: number;
  /** Cents. null = "Price needed": he must enter one before sending. */
  unitCents: number | null;
  source: "catalog" | "owner" | "needed";
  /** STATE_TAX_ID or null. Never any other tax. */
  taxId: string | null;
};

export type Inquiry = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  service: string;
  vehicle: string | null;
  receivedAt: string; // ISO
  source: "website" | "message" | "request";
};

export const QUIET_AFTER_DAYS = 3;

export function toCents(amount: string): number | null {
  const m = /^\s*\$?(\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(amount);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export function formatCents(c: number): string {
  return `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const XL =
  /\b(suburban|tahoe|yukon|escalade|expedition|navigator|sequoia|telluride|palisade|atlas|pilot|highlander|q7|x7|gls|3[- ]?row|third row|minivan|van|sienna|odyssey|pacifica|land cruiser|wagoneer|truck|pick-?up|f-?\d{3}|silverado|sierra|ram|tundra|titan|tacoma|ranger|colorado|gladiator)\b/i;
const SUV =
  /\b(suv|crossover|wrangler|cherokee|bronco|4runner|explorer|rav4|cr-?v|x3|x5|q5|macan|cayenne|model y|range rover|defender|gle|glc|rx|nx|cx-?5|outback|forester|equinox|rogue|tucson|santa fe|sportage|sorento)\b/i;

/** Best guess at the size from free-text vehicle. Never applied without his confirmation. */
export function guessSize(vehicle: string | null): VehicleSize | null {
  if (!vehicle || !vehicle.trim()) return null;
  if (XL.test(vehicle)) return "xl";
  if (SUV.test(vehicle)) return "suv";
  return "car";
}

/** "Full Detail + Ceramic Coating" -> two services. */
export function splitServices(service: string): string[] {
  return service
    .split(/\s*(?:\+|,|&|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function buildDraftLines(
  service: string,
  size: VehicleSize,
  map: MapRow[],
  catalog: Record<string, CatalogProduct> = CATALOG_SNAPSHOT,
): QuoteLine[] {
  return splitServices(service).map((part, i): QuoteLine => {
    const key = `l${i + 1}`;
    const row = map.find((r) => r.service === part && r.size === size);
    const p =
      row?.pricing_mode === "auto" && row.wave_product_id
        ? catalog[row.wave_product_id]
        : undefined;
    const cents = p ? toCents(p.unitPrice) : null;
    if (p && cents !== null)
      return {
        key,
        productId: p.id,
        name: p.name,
        quantity: 1,
        unitCents: cents,
        source: "catalog",
        taxId: p.taxed ? STATE_TAX_ID : null,
      };
    const name = row?.label ?? part;
    return {
      key,
      productId: null,
      name: `${name} (${SIZE_LABELS[size]})`,
      quantity: 1,
      unitCents: null,
      source: "needed",
      taxId: STATE_TAX_ID,
    };
  });
}

// ---- Editing ---------------------------------------------------------------

export function nextKey(lines: QuoteLine[]): string {
  const n = lines.reduce((m, l) => Math.max(m, Number(l.key.slice(1)) || 0), 0);
  return `l${n + 1}`;
}
export function addLine(lines: QuoteLine[], name: string): QuoteLine[] {
  return [
    ...lines,
    {
      key: nextKey(lines),
      productId: null,
      name: name.trim() || "Extra work",
      quantity: 1,
      unitCents: null,
      source: "needed",
      taxId: STATE_TAX_ID,
    },
  ];
}
export function removeLine(lines: QuoteLine[], key: string): QuoteLine[] {
  return lines.filter((l) => l.key !== key);
}
export function setQuantity(lines: QuoteLine[], key: string, q: number): QuoteLine[] {
  const quantity = Math.max(1, Math.min(99, Math.floor(q) || 1));
  return lines.map((l) => (l.key === key ? { ...l, quantity } : l));
}
/** His own price. An empty or unreadable entry puts the line back to "Price needed". */
export function setPrice(lines: QuoteLine[], key: string, raw: string): QuoteLine[] {
  const cents = toCents(raw);
  return lines.map((l) =>
    l.key === key ? { ...l, unitCents: cents, source: cents === null ? "needed" : "owner" } : l,
  );
}

export function totals(lines: QuoteLine[]) {
  let subtotal = 0;
  let taxable = 0;
  for (const l of lines) {
    const t = (l.unitCents ?? 0) * l.quantity;
    subtotal += t;
    if (l.taxId === STATE_TAX_ID) taxable += t;
  }
  const tax = Math.round(taxable * STATE_TAX_RATE);
  return { subtotal, tax, total: subtotal + tax };
}

export function sendBlockers(lines: QuoteLine[], email: string | null): string[] {
  const out: string[] = [];
  if (lines.length === 0) out.push("Add at least one line.");
  if (lines.some((l) => l.unitCents === null)) out.push("Every line needs a price.");
  if (lines.some((l) => l.taxId !== null && l.taxId !== STATE_TAX_ID))
    out.push("A line has a tax other than State Tax.");
  if (!email) out.push("The customer has no email address.");
  return out;
}

/** Stable text of exactly what would be sent; the send token is bound to its hash. */
export function canonicalQuote(lines: QuoteLine[], email: string): string {
  const body = lines.map((l) => [
    l.productId ?? "",
    l.name,
    l.quantity,
    l.unitCents,
    l.taxId ?? "",
  ]);
  return JSON.stringify({
    email: email.trim().toLowerCase(),
    lines: body,
    total: totals(lines).total,
  });
}

export async function quoteHash(lines: QuoteLine[], email: string): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalQuote(lines, email));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function requestToInquiry(r: OwnerRequest): Inquiry {
  return {
    id: r.id,
    name: r.name,
    email: r.email ?? null,
    phone: r.phone,
    service: r.service,
    vehicle: r.vehicle,
    receivedAt: r.createdAt ?? r.startTime,
    source: "request",
  };
}

// ---- Tracking --------------------------------------------------------------

export type QuoteEvent = {
  type: "sent" | "viewed" | "accepted" | "invoiced" | "expired";
  at: string;
};
export type SentQuote = {
  id: string;
  number: string;
  customer: string;
  email: string;
  service: string;
  vehicle?: string | null;
  phone?: string | null;
  totalCents: number;
  dueDate: string; // YYYY-MM-DD
  events: QuoteEvent[];
};
export type QuoteState = "accepted" | "expired" | "quiet" | "viewed" | "sent";

const DAY = 86_400_000;

export function quoteState(q: SentQuote, now: number): QuoteState {
  const has = (t: QuoteEvent["type"]) => q.events.some((e) => e.type === t);
  if (has("accepted")) return "accepted";
  if (has("expired") || Date.parse(`${q.dueDate}T23:59:59-05:00`) < now) return "expired";
  const last = Math.max(...q.events.map((e) => Date.parse(e.at)));
  if (now - last >= QUIET_AFTER_DAYS * DAY) return "quiet";
  return has("viewed") ? "viewed" : "sent";
}

const ORDER: Record<QuoteState, number> = { accepted: 0, quiet: 1, viewed: 2, sent: 3, expired: 4 };

export function sortQuotes(qs: SentQuote[], now: number): SentQuote[] {
  return [...qs].sort((a, b) => ORDER[quoteState(a, now)] - ORDER[quoteState(b, now)]);
}

export function chaseList(qs: SentQuote[], now: number): SentQuote[] {
  return qs.filter((q) => quoteState(q, now) === "quiet");
}

export function chaseMessage(q: SentQuote): string {
  const first = q.customer.split(/\s+/)[0] ?? q.customer;
  return `Hi ${first}, it's Derrick at Top Elite Auto. Just checking you got the quote for your ${q.service.toLowerCase()} (${formatCents(q.totalCents)}). Happy to answer any questions or find a time that suits you.`;
}
