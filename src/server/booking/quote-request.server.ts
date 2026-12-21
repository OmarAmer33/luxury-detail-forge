import { notCustomer } from "@/lib/owner/not-customers";
// A request for a quote from the website: the services that cannot be put into
// a time slot (two days or more, or no fixed length). It saves the lead, puts
// the customer in the CRM and emails the shop. It never creates an
// appointment, so it never holds a slot, and it sends nothing to the customer.
//
// Saving is the point of no return. What happened afterwards is written back
// on the same row; if that write fails it is tried once more, and a row still
// blank after that is shown to the owner as "couldn't tell" (booking-health).
const CRM_BASE = "https://services.leadconnectorhq.com";
const CRM_VERSION = "2021-07-28";
const CRM_LOCATION_ID = "JSUxqKsmjxVTSBVYfxDc";
export const QUOTE_REQUEST_TAG = "website-quote-request";
const CALL_TIMEOUT_MS = 4000;

export type QuoteRequest = {
  name: string;
  phone: string;
  email: string;
  vehicle: string;
  condition: string;
  service: string;
  hearAbout: string;
  notes: string;
  gclid: string;
  marketingConsent: boolean;
  transactionalConsent: boolean;
};

export type QuoteOutcome = {
  crm_synced: boolean;
  crm_failure: string | null;
  email_sent: boolean;
  email_failure: string | null;
  delivery_recorded_at: string;
};

export type QuoteRequestDeps = {
  fetch: typeof fetch;
  crmToken: string | undefined;
  emailKey: string | undefined;
  /** Saves the row. False means it was not saved. */
  save: (row: Record<string, unknown>) => Promise<boolean>;
  /** Writes the outcome onto the saved row. False means it was not written. */
  record: (id: string, outcome: QuoteOutcome) => Promise<boolean>;
  newId: () => string;
  now: () => Date;
};

function toE164(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return phone;
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const isTimeout = (err: unknown) =>
  err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");

async function syncContact(
  d: QuoteRequest,
  deps: QuoteRequestDeps,
): Promise<{ ok: boolean; failure: string | null }> {
  if (!deps.crmToken) return { ok: false, failure: "CRM token not configured" };
  const headers = {
    Authorization: `Bearer ${deps.crmToken}`,
    Version: CRM_VERSION,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const name = d.name.trim();
  const ws = /\s+/.exec(name);
  const firstName = ws ? name.slice(0, ws.index) : name;
  const lastName = ws ? name.slice(ws.index + ws[0].length) : "";
  let contactId: string | undefined;
  try {
    const res = await deps.fetch(`${CRM_BASE}/contacts/upsert`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      body: JSON.stringify({
        locationId: CRM_LOCATION_ID,
        firstName,
        ...(lastName ? { lastName } : {}),
        email: d.email,
        phone: toE164(d.phone),
        source: "Website quote request",
        customFields: [
          { key: "vehicle", field_value: d.vehicle },
          { key: "service_requested", field_value: d.service },
          { key: "transactional_consent", field_value: d.transactionalConsent ? "Yes" : "No" },
          { key: "marketing_consent", field_value: d.marketingConsent ? "Yes" : "No" },
        ],
      }),
    });
    const json = (await res.json().catch(() => null)) as { contact?: { id?: string } } | null;
    contactId = json?.contact?.id;
    if (!res.ok || !contactId) {
      console.error("[quote-request] contact upsert failed:", res.status);
      return { ok: false, failure: `contact upsert failed (${res.status})` };
    }
  } catch (err) {
    console.error("[quote-request] contact upsert threw:", err);
    return {
      ok: false,
      failure: isTimeout(err) ? "contact upsert timed out" : "contact upsert threw",
    };
  }
  // The tag is how the request is found in the CRM. The lead exists without
  // it, so a failed tag is logged and does not make the sync a failure.
  try {
    const res = await deps.fetch(`${CRM_BASE}/contacts/${contactId}/tags`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      body: JSON.stringify({ tags: [QUOTE_REQUEST_TAG] }),
    });
    if (!res.ok) console.error("[quote-request] tag add failed:", res.status);
  } catch (err) {
    console.error("[quote-request] tag add threw:", err);
  }
  return { ok: true, failure: null };
}

async function emailShop(
  d: QuoteRequest,
  deps: QuoteRequestDeps,
  ref: string,
): Promise<{ ok: boolean; failure: string | null }> {
  if (notCustomer(d)) return { ok: false, failure: "email held back: not a customer" };
  if (!deps.emailKey) return { ok: false, failure: "Email service not configured" };
  const rows: [string, string][] = [
    ["Name", d.name],
    ["Phone", d.phone],
    ["Email", d.email],
    ["Vehicle", d.vehicle],
    ["Condition", d.condition],
    ["Service", d.service],
    ["Heard via", d.hearAbout || "—"],
  ];
  const intro =
    "A quote request from the topeliteauto.com form. No time is held in the calendar: agree the dates with the customer.";
  try {
    const { isRefused, sendEmail } = await import("@/server/outbound/send-gate.server");
    const res = await sendEmail({
      kind: "quote_request_shop_email",
      apiKey: deps.emailKey,
      fetch: deps.fetch,
      timeoutMs: CALL_TIMEOUT_MS,
      ref,
      payload: {
        from: "Top Elite Auto <bookings@mail.topeliteauto.com>",
        to: ["topeliteauto01@gmail.com"],
        reply_to: d.email,
        subject: `New quote request — ${d.service} — ${d.name}`,
        text: [
          intro,
          "",
          ...rows.map(([k, v]) => `${`${k}:`.padEnd(12)}${v}`),
          "",
          "Notes:",
          d.notes || "—",
        ].join("\n"),
        html: `<!doctype html>
<html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0a0a0a;background:#ffffff;padding:24px;">
  <h2 style="margin:0 0 16px;font-size:20px;">New quote request</h2>
  <p style="margin:0 0 20px;color:#555;font-size:14px;">${escapeHtml(intro)}</p>
  <table cellpadding="8" cellspacing="0" style="border-collapse:collapse;font-size:14px;">
    ${rows
      .map(
        ([k, v]) =>
          `<tr><td style="border-bottom:1px solid #eee;font-weight:600;color:#555;">${escapeHtml(k)}</td><td style="border-bottom:1px solid #eee;">${escapeHtml(v)}</td></tr>`,
      )
      .join("")}
  </table>
  <h3 style="margin:24px 0 8px;font-size:14px;">Notes</h3>
  <p style="margin:0;white-space:pre-wrap;font-size:14px;">${escapeHtml(d.notes || "—")}</p>
</body></html>`,
      },
    });
    if (isRefused(res)) return { ok: false, failure: `email held back: ${res.reason}` };
    if (!res.ok) return { ok: false, failure: `email rejected (${res.status})` };
    return { ok: true, failure: null };
  } catch (err) {
    console.error("[quote-request] email threw:", err);
    return { ok: false, failure: isTimeout(err) ? "email timed out" : "email threw" };
  }
}

export type QuoteRequestResult =
  | { saved: false }
  | { saved: true; id: string; crmSynced: boolean; emailSent: boolean; outcomeRecorded: boolean };

export async function handleQuoteRequest(
  d: QuoteRequest,
  deps: QuoteRequestDeps,
): Promise<QuoteRequestResult> {
  const id = deps.newId();
  const saved = await deps
    .save({
      id,
      kind: "quote",
      name: d.name,
      phone: d.phone,
      email: d.email,
      vehicle: d.vehicle,
      condition: d.condition,
      service: d.service,
      // No date or time is asked for or held.
      preferred_date: "",
      preferred_time: "",
      hear_about: d.hearAbout || null,
      notes: d.notes || null,
      gclid: d.gclid || null,
      source: d.gclid ? "google-ads" : null,
      marketing_consent: d.marketingConsent,
      transactional_consent: d.transactionalConsent,
    })
    .catch((err) => {
      console.error("[quote-request] save threw:", err);
      return false;
    });
  if (!saved) return { saved: false };

  const [crm, email] = await Promise.all([syncContact(d, deps), emailShop(d, deps, id)]);
  const outcome: QuoteOutcome = {
    crm_synced: crm.ok,
    crm_failure: crm.failure,
    email_sent: email.ok,
    email_failure: email.failure,
    delivery_recorded_at: deps.now().toISOString(),
  };
  const write = () => deps.record(id, outcome).catch(() => false);
  const outcomeRecorded = (await write()) || (await write());
  if (!outcomeRecorded) console.error("[quote-request][outcome-not-recorded]", id);
  return { saved: true, id, crmSynced: crm.ok, emailSent: email.ok, outcomeRecorded };
}
