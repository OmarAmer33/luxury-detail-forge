// THE ONLY place a text or an email leaves this app. Every send path gets its
// message out through here and nowhere else: the provider addresses below
// appear in no other file (ESLint + tests/send-allowlist.test.ts).
//
// The rule: when SEND_ALLOWLIST holds anything, a message may only go to a
// phone number or email address on it. Anything else is refused BEFORE the
// provider is called, and the refusal is recorded (send_refusals) so it shows
// in the shop app. When SEND_ALLOWLIST is empty or unset this file adds
// nothing: no lookup, no record, the same single request as before.
//
// Texts go to a contact record, and the provider picks the number from it. So
// with a list set, the number has to be known before it can be checked. A
// caller that already holds it (knownNumber) hands it over and it is checked
// as given: no lookup. Otherwise the contact's number is read first. A number
// that cannot be read is refused ("unchecked"), never assumed, and that stays
// a different reason from a number that was checked and is not on the list.
import {
  emailAllowed,
  parseAllowlist,
  phoneAllowed,
  type RefusalReason,
  type SendChannel,
} from "@/lib/messaging/send-allowlist";

const CRM = "https://services.leadconnectorhq.com";
const SMS_URL = `${CRM}/conversations/messages`;
const EMAIL_URL = "https://api.resend.com/emails";
const SMS_VERSION = "2021-04-15";
const CONTACT_VERSION = "2021-07-28";
const LOOKUP_TIMEOUT_MS = 4000;

export type Refused = { refused: true; reason: RefusalReason; destination: string };
export const isRefused = (x: unknown): x is Refused =>
  typeof x === "object" && x !== null && (x as { refused?: unknown }).refused === true;

export type RefusalRecord = {
  kind: string;
  channel: SendChannel;
  destination: string;
  reason: RefusalReason;
  ref: string;
};

/** For tests. Left out, the real list, the real lookup and the real record are used. */
export type GateEnv = {
  allowlist?: string | undefined;
  /** The phone number on a contact record. Throws when it cannot be read. */
  lookup?: (contactId: string, token: string) => Promise<string | null>;
  record?: (r: RefusalRecord) => Promise<void>;
};

const listFrom = (env: GateEnv) =>
  parseAllowlist("allowlist" in env ? env.allowlist : process.env["SEND_ALLOWLIST"]);

async function contactPhone(contactId: string, token: string): Promise<string | null> {
  const res = await fetch(`${CRM}/contacts/${encodeURIComponent(contactId)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Version: CONTACT_VERSION,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`contact lookup ${res.status}`);
  const body = (await res.json()) as { contact?: { phone?: unknown } };
  const phone = body.contact?.phone;
  return typeof phone === "string" && phone ? phone : null;
}

/** Never throws: a refusal that cannot be stored is still logged. */
async function note(r: RefusalRecord, env: GateEnv): Promise<void> {
  console.error("[send-refused]", r.kind, r.channel, r.reason, r.ref);
  try {
    if (env.record) return await env.record(r);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .rpc("note_send_refusal", {
        p_kind: r.kind,
        p_channel: r.channel,
        p_destination: r.destination,
        p_reason: r.reason,
        p_ref: r.ref,
      })
      .abortSignal(AbortSignal.timeout(3000));
    if (error) console.error("[send-refused][not-recorded]", r.kind, error.message);
  } catch (err) {
    console.error("[send-refused][not-recorded]", r.kind, err);
  }
}

async function refuse(r: RefusalRecord, env: GateEnv): Promise<Refused> {
  await note(r, env);
  return { refused: true, reason: r.reason, destination: r.destination };
}

/** Proof that a text was cleared. Only clearSms can make one, and it is used once. */
export type SmsPass = { readonly contactId: string; readonly token: string };
const issued = new WeakSet<SmsPass>();

/**
 * Clears one text to one contact, or refuses and records it. Call it before
 * anything is written about the send, so a refusal is not counted as a try.
 */
export async function clearSms(
  req: {
    kind: string;
    contactId: string;
    token: string;
    ref?: string | null;
    /**
     * The number this text will reach, when the caller already holds it from
     * somewhere it can stand behind (see AGENTS.md here). It is trusted as
     * given: a wrong one makes the check wrong. Left out, the gate looks it up.
     */
    knownNumber?: string | null | undefined;
  },
  env: GateEnv = {},
): Promise<SmsPass | Refused> {
  const pass: SmsPass = { contactId: req.contactId, token: req.token };
  const list = listFrom(env);
  if (list) {
    const base = { kind: req.kind, channel: "sms" as const, ref: req.ref ?? "" };
    let phone: string | null;
    const known = typeof req.knownNumber === "string" ? req.knownNumber.trim() : "";
    if (known) phone = known;
    else
      try {
        phone = await (env.lookup ?? contactPhone)(req.contactId, req.token);
      } catch (err) {
        console.error("[send-refused] contact lookup failed:", err);
        return refuse(
          { ...base, destination: `contact ${req.contactId}`, reason: "unchecked" },
          env,
        );
      }
    if (!phone)
      return refuse({ ...base, destination: `contact ${req.contactId}`, reason: "no_number" }, env);
    if (!phoneAllowed(list, phone))
      return refuse({ ...base, destination: phone, reason: "not_listed" }, env);
  }
  issued.add(pass);
  return pass;
}

/** The one request that sends a text. One attempt; errors and timeouts are the caller's to handle. */
export async function postSms(
  pass: SmsPass,
  msg: { message: string; fromNumber?: string; timeoutMs: number },
): Promise<Response> {
  if (!issued.delete(pass)) throw new Error("This text was not cleared to send");
  return fetch(SMS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${pass.token}`,
      Version: SMS_VERSION,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: "SMS",
      contactId: pass.contactId,
      ...(msg.fromNumber ? { fromNumber: msg.fromNumber } : {}),
      message: msg.message,
    }),
    signal: AbortSignal.timeout(msg.timeoutMs),
  });
}

/**
 * Checks email addresses against the list without sending. Every address
 * must be on it: one that is not refuses the whole message, so nobody is
 * quietly dropped from it.
 */
export async function clearEmail(
  req: { kind: string; to: string[]; ref?: string | null },
  env: GateEnv = {},
): Promise<{ refused: false } | Refused> {
  const list = listFrom(env);
  if (!list) return { refused: false };
  const off = req.to.filter((address) => !emailAllowed(list, address));
  if (!off.length) return { refused: false };
  for (const destination of off)
    await note(
      { kind: req.kind, channel: "email", destination, reason: "not_listed", ref: req.ref ?? "" },
      env,
    );
  return { refused: true, reason: "not_listed", destination: off.join(", ") };
}

export type EmailPayload = {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  reply_to?: string;
  subject: string;
  text: string;
  html: string;
};

/** The one request that sends an email, after the same check. One attempt. */
export async function sendEmail(
  req: {
    kind: string;
    apiKey: string;
    payload: EmailPayload;
    timeoutMs: number;
    ref?: string | null;
    /** A stand-in for tests; the global fetch otherwise. */
    fetch?: typeof fetch;
  },
  env: GateEnv = {},
): Promise<Response | Refused> {
  const everyone = [...req.payload.to, ...(req.payload.cc ?? []), ...(req.payload.bcc ?? [])];
  const cleared = await clearEmail({ kind: req.kind, to: everyone, ref: req.ref ?? null }, env);
  if (cleared.refused) return cleared;
  return (req.fetch ?? fetch)(EMAIL_URL, {
    method: "POST",
    signal: AbortSignal.timeout(req.timeoutMs),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${req.apiKey}` },
    body: JSON.stringify(req.payload),
  });
}

const WAVE_URL = "https://connector-gateway.lovable.dev/waveapps/graphql/public";

/**
 * The one request that makes Wave email a quote to a customer, after the same
 * check as every other email. One attempt. The quote must already exist in
 * Wave; this file creates nothing. Its only caller is the quote send module
 * (src/server/owner/quote-send.server.ts).
 */
export async function sendWaveEstimate(
  req: {
    kind: string;
    estimateId: string;
    to: string;
    lovableKey: string;
    connectionKey: string;
    timeoutMs: number;
    ref?: string | null;
    /** A stand-in for tests; the global fetch otherwise. */
    fetch?: typeof fetch;
  },
  env: GateEnv = {},
): Promise<Response | Refused> {
  const cleared = await clearEmail({ kind: req.kind, to: [req.to], ref: req.ref ?? null }, env);
  if (cleared.refused) return cleared;
  return (req.fetch ?? fetch)(WAVE_URL, {
    method: "POST",
    signal: AbortSignal.timeout(req.timeoutMs),
    headers: {
      Authorization: `Bearer ${req.lovableKey}`,
      "X-Connection-Api-Key": req.connectionKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query:
        "mutation($input:EstimateSendInput!){ estimateSend(input:$input){ didSucceed inputErrors{ message } } }",
      variables: { input: { estimateId: req.estimateId, to: [req.to], attachPDF: true } },
    }),
  });
}

/**
 * The shop app's sign-in email, and nothing else. It DELIBERATELY SKIPS
 * SEND_ALLOWLIST: held back, the owner could not get into his own app whenever
 * the test list is on, and the list is on exactly when he most needs to.
 *
 * It is safe to skip because of who can receive it: its only caller
 * (src/server/owner/login.server.ts) returns before reaching here unless the
 * address is on owner_allowlist, so the only possible recipients are the
 * owner's own addresses and the support logins. One recipient, no copies.
 *
 * Never use this for any other message, and never give clearEmail or
 * sendEmail a way round the list. tests/send-allowlist.test.ts holds both.
 */
export async function sendSignInEmailBypassingAllowlist(req: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  timeoutMs: number;
}): Promise<Response> {
  return fetch(EMAIL_URL, {
    method: "POST",
    signal: AbortSignal.timeout(req.timeoutMs),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${req.apiKey}` },
    body: JSON.stringify({
      from: req.from,
      to: [req.to],
      subject: req.subject,
      text: req.text,
      html: req.html,
    }),
  });
}
