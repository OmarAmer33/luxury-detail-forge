// Who may be texted. Only the booking form's "text me about my booking" box
// counts; the marketing box is a separate permission and is never read here.
import type { SendAllowlist } from "./send-allowlist";

export type ConsentRow = {
  phone: string | null;
  transactional_consent: boolean | null;
  created_at: string;
};

export const lastTen = (phone: string | null | undefined) =>
  (phone ?? "").replace(/\D/g, "").slice(-10);

/**
 * True only when this number's most recent website booking ticked the box.
 * No booking on file, a short number, or a later booking without the tick all
 * mean no.
 */
export function hasTextConsent(phone: string | null | undefined, rows: ConsentRow[]): boolean {
  const key = lastTen(phone);
  if (key.length !== 10) return false;
  let latest: ConsentRow | null = null;
  for (const r of rows) {
    if (lastTen(r.phone) !== key) continue;
    if (!latest || Date.parse(r.created_at) > Date.parse(latest.created_at)) latest = r;
  }
  return latest?.transactional_consent === true;
}

/**
 * What the owner app shows before he taps: will this customer get a text?
 * "held": everything else is in order, but the test list is on and this
 * customer's number is not on it, so the send gate will hold the text back.
 */
export type TextState = "ready" | "off" | "no_consent" | "no_phone" | "held";

/**
 * Checked in the order the send itself checks: the switch, the number, consent,
 * then the test list, per recipient. `list` is the parsed test list, or null
 * when none is set. "ready" is only ever said for a text the gate would pass.
 */
export function textStateFor(
  phone: string | null | undefined,
  enabled: boolean,
  rows: ConsentRow[],
  list: Pick<SendAllowlist, "phones"> | null,
): TextState {
  if (!enabled) return "off";
  const key = lastTen(phone);
  if (key.length !== 10) return "no_phone";
  if (!hasTextConsent(phone, rows)) return "no_consent";
  return list && !list.phones.has(key) ? "held" : "ready";
}
