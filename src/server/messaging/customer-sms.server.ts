// THE ONLY place a booking text to a customer may be sent from. Three callers
// are allowed and nothing else (ESLint + tests/customer-messages.test.ts):
//   - the booking endpoint, for "we got your request"
//   - src/lib/owner/requests.functions.ts, for Confirm / Reschedule / Decline
//   - reminders.server.ts, for the two reminders
// It is off unless CUSTOMER_TEXTS_ENABLED is exactly "true" AND the request is
// on topeliteauto.com, checked before any database or network call. It sends
// once, never retries, never throws, and writes the record first: a text that
// cannot be recorded is not sent.
import { bodyProblem, type MessageKind } from "@/lib/messaging/customer-messages";
import { hasTextConsent, lastTen, type ConsentRow } from "@/lib/messaging/consent";
import { clearSms, isRefused, postSms } from "@/server/outbound/send-gate.server";

/** The shop's messaging number every customer text is sent from. */
export const CUSTOMER_SMS_FROM = "+19083410202";
export const CUSTOMER_SMS_TIMEOUT_MS = 4000;
// The switch lives in its own file so a screen can ask "are texts on?"
// without being able to reach the send path in this one.
import { customerTextsEnabled } from "./texts-switch.server";
export { customerTextsEnabled };

export type TextOutcome =
  | { sent: true; body: string }
  | {
      sent: false;
      reason:
        | "disabled"
        | "not_configured"
        | "no_contact"
        | "no_consent"
        | "bad_body"
        | "held_back"
        | "already_sent"
        | "already_tried"
        | "not_recorded"
        | "failed";
    };

export type TextRequest = {
  kind: MessageKind;
  /** One text per key, ever. A second call with the same key sends nothing. */
  dedupeKey: string;
  /** The customer's contact record. The text goes to that record's number. */
  contactId: string | null | undefined;
  recipientName: string;
  recipientPhone: string | null | undefined;
  /**
   * The number on the contact record, when the caller was just told it by the
   * record's own source. Given, the send gate checks it without a lookup.
   */
  knownNumber?: string | null | undefined;
  appointmentId?: string | null;
  body: string;
  /** true = ticked on this very booking; "lookup" = check saved bookings by phone. */
  consent: boolean | "lookup";
  /** The owner whose tap caused it, or null when it was automatic. */
  sentBy?: string | null;
  flag: string | undefined;
  host: string | null | undefined;
  token: string | undefined;
};

export type TextStore = {
  consentRows(): Promise<ConsentRow[]>;
  /** Writes the record before sending. "taken" means this key was used before. */
  claim(row: Record<string, unknown>): Promise<"claimed" | "taken_sent" | "taken" | "error">;
  finish(key: string, patch: Record<string, unknown>): Promise<void>;
};

async function defaultStore(): Promise<TextStore> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadConsentRows } = await import("./consent.server");
  const cap = () => AbortSignal.timeout(3000);
  return {
    consentRows: loadConsentRows,
    async claim(row) {
      const { error } = await supabaseAdmin
        .from("customer_messages")
        .insert(row as never)
        .abortSignal(cap());
      if (!error) return "claimed";
      if (error.code !== "23505") {
        console.error("[customer-text][record-failed]", error.message);
        return "error";
      }
      const { data } = await supabaseAdmin
        .from("customer_messages")
        .select("status")
        .eq("dedupe_key", String(row["dedupe_key"]))
        .abortSignal(cap())
        .maybeSingle();
      return data?.status === "sent" ? "taken_sent" : "taken";
    },
    async finish(key, patch) {
      const { error } = await supabaseAdmin
        .from("customer_messages")
        .update(patch as never)
        .eq("dedupe_key", key)
        .abortSignal(cap());
      if (error) console.error("[customer-text][record-update-failed]", key, error.message);
    },
  };
}

export async function sendCustomerText(req: TextRequest, store?: TextStore): Promise<TextOutcome> {
  try {
    // Checked first, before any database or network call.
    if (!customerTextsEnabled(req.flag, req.host)) return { sent: false, reason: "disabled" };
    if (!req.token) return { sent: false, reason: "not_configured" };
    if (!req.contactId || lastTen(req.recipientPhone).length !== 10)
      return { sent: false, reason: "no_contact" };
    const problem = bodyProblem(req.body);
    if (problem) {
      console.error("[customer-text][blocked]", req.kind, problem);
      return { sent: false, reason: "bad_body" };
    }
    const db = store ?? (await defaultStore());
    const consent =
      req.consent === "lookup"
        ? hasTextConsent(req.recipientPhone, await db.consentRows())
        : req.consent === true;
    if (!consent) return { sent: false, reason: "no_consent" };

    // The send gate, before anything is recorded: a refusal is not a try, so
    // the same text can still go once the list allows it.
    const pass = await clearSms({
      kind: `customer_text:${req.kind}`,
      contactId: req.contactId,
      token: req.token,
      ref: req.dedupeKey,
      knownNumber: req.knownNumber,
    });
    if (isRefused(pass)) return { sent: false, reason: "held_back" };

    const claimed = await db.claim({
      kind: req.kind,
      dedupe_key: req.dedupeKey,
      recipient_name: req.recipientName,
      recipient_phone: req.recipientPhone ?? null,
      contact_id: req.contactId,
      appointment_id: req.appointmentId ?? null,
      body: req.body,
      status: "sending",
      sent_by: req.sentBy ?? null,
    });
    if (claimed === "taken_sent") return { sent: false, reason: "already_sent" };
    if (claimed === "taken") return { sent: false, reason: "already_tried" };
    if (claimed === "error") return { sent: false, reason: "not_recorded" };

    // Exactly one attempt.
    let failure: string | null = null;
    try {
      const res = await postSms(pass, {
        fromNumber: CUSTOMER_SMS_FROM,
        message: req.body,
        timeoutMs: CUSTOMER_SMS_TIMEOUT_MS,
      });
      if (!res.ok) {
        failure = `rejected (${res.status})`;
        console.error("[customer-text][failed]", res.status, await res.text().catch(() => ""));
      }
    } catch (err) {
      const timedOut =
        err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      failure = timedOut ? "timed out" : "threw";
      console.error("[customer-text][failed]", err);
    }
    await db
      .finish(
        req.dedupeKey,
        failure
          ? { status: "failed", failure }
          : { status: "sent", sent_at: new Date().toISOString() },
      )
      .catch((err) => console.error("[customer-text][record-update-failed]", err));
    return failure ? { sent: false, reason: "failed" } : { sent: true, body: req.body };
  } catch (err) {
    console.error("[customer-text][failed]", err);
    return { sent: false, reason: "failed" };
  }
}
