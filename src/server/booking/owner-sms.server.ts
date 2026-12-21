// The text that tells the shop a booking has landed. It goes to the shop's own
// phone, never to a customer, and is used only by the booking endpoint after
// the booking is saved. It never throws: every outcome is returned as a result.
// The text itself leaves through the send gate (send-gate.server.ts).
import { notCustomer } from "@/lib/owner/not-customers";
import { clearSms, isRefused, postSms } from "@/server/outbound/send-gate.server";

/** The shop's messaging number the text is sent from. */
export const OWNER_SMS_FROM = "+19083410202";
export const OWNER_SMS_TIMEOUT_MS = 4000;
const LIVE_HOSTS = new Set(["topeliteauto.com", "www.topeliteauto.com"]);

/** Off unless the flag is exactly "true" AND the request is on the real site. */
export function ownerSmsEnabled(
  flag: string | undefined,
  host: string | null | undefined,
): boolean {
  if (flag !== "true" || !host) return false;
  return LIVE_HOSTS.has(host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, ""));
}

type Booking = {
  phone?: string;
  name: string;
  vehicle: string;
  service: string;
  date: string;
  time: string;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s;
  const mo = Number(m[2]);
  const day = Number(m[3]);
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return s;
  const wd = new Date(Date.UTC(Number(m[1]), mo - 1, day)).getUTCDay();
  return `${DAYS[wd]} ${MONTHS[mo - 1]} ${day}`;
}

const clip = (s: string, max: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/**
 * Short enough for a lock screen. No opt-out or sign-off wording: the
 * messaging platform appends its own footer and signature.
 */
export function ownerSmsBody(d: Booking): string {
  return (
    `New booking: ${clip(d.name, 40)}, ${clip(d.vehicle, 40)}. ` +
    `${clip(d.service, 50)}, ${shortDate(d.date)} at ${clip(d.time, 12)}. ` +
    `Open the shop app to confirm or decline.`
  );
}

export type OwnerSmsResult = { sent: boolean; failure: string | null };

export async function sendOwnerBookingSms(
  d: Booking,
  cfg: {
    flag: string | undefined;
    host: string | null;
    token: string | undefined;
    /** The shop's own contact record; the text goes to that record's number. */
    contactId: string | undefined;
    /**
     * That record's phone number (OWNER_SMS_NUMBER), if it has been set. With
     * it the send gate needs no lookup, which the website form's access could
     * not do anyway. It must be the number on that record.
     */
    number?: string | undefined;
  },
): Promise<OwnerSmsResult> {
  try {
    // Checked first, before any network call.
    if (!ownerSmsEnabled(cfg.flag, cfg.host)) return { sent: false, failure: "switched off" };
    if (notCustomer(d)) return { sent: false, failure: "held back: not a customer" };
    if (!cfg.token) return { sent: false, failure: "messaging token not configured" };
    if (!cfg.contactId) return { sent: false, failure: "shop contact not configured" };
    // Exactly one attempt; never retried, so the shop never gets it twice.
    const pass = await clearSms({
      kind: "owner_booking_text",
      contactId: cfg.contactId,
      token: cfg.token,
      knownNumber: cfg.number,
    });
    if (isRefused(pass)) return { sent: false, failure: `held back: ${pass.reason}` };
    const res = await postSms(pass, {
      fromNumber: OWNER_SMS_FROM,
      message: ownerSmsBody(d),
      timeoutMs: OWNER_SMS_TIMEOUT_MS,
    });
    if (!res.ok) {
      console.error("[booking][owner-sms-failed]", res.status, await res.text().catch(() => ""));
      return { sent: false, failure: `rejected (${res.status})` };
    }
    return { sent: true, failure: null };
  } catch (err) {
    const timedOut =
      err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    console.error("[booking][owner-sms-failed]", err);
    return { sent: false, failure: timedOut ? "timed out" : "threw" };
  }
}
