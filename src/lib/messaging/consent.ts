// Who may be texted. Only the booking form's "text me about my booking" box
// counts; the marketing box is a separate permission and is never read here.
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

/** What the owner app shows before he taps: will this customer get a text? */
export type TextState = "ready" | "off" | "no_consent" | "no_phone";

export function textStateFor(
  phone: string | null | undefined,
  enabled: boolean,
  rows: ConsentRow[],
): TextState {
  if (!enabled) return "off";
  if (lastTen(phone).length !== 10) return "no_phone";
  return hasTextConsent(phone, rows) ? "ready" : "no_consent";
}
