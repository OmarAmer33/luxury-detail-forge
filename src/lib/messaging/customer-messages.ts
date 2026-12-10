// The exact words of every text a customer can get about a booking. Pure and
// browser-safe, so the owner app can show the same text before he taps.
// No opt-out or sign-off wording here: the messaging platform adds its own.
export const SHOP_PHONE = "(908) 293-3934";
export const SHOP_ADDRESS = "3 Dundar Road, Springfield";
const SHOP = "Top Elite Auto";
const TZ = "America/New_York";

export const MESSAGE_KINDS = [
  "received",
  "confirmed",
  "rescheduled",
  "declined",
  "reminder_day_before",
  "reminder_morning",
  "ready",
  "review",
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const MESSAGE_KIND_LABEL: Record<MessageKind, string> = {
  received: "Booking received",
  confirmed: "Booking confirmed",
  rescheduled: "Booking moved",
  declined: "Booking declined",
  reminder_day_before: "Reminder, day before",
  reminder_morning: "Reminder, morning of",
  ready: "Car is ready",
  review: "Review request",
};

/** Plain phone-keyboard characters only, so a text stays one short message. */
export function plain(s: string, max = 60): string {
  const one = s
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\s+/g, " ")
    .trim();
  return one.length > max ? one.slice(0, max).trim() : one;
}

export function firstName(name: string): string {
  return plain(name, 40).split(" ")[0] || "there";
}

/** A service worth naming to the customer, or null ("Not sure - recommend something"). */
function serviceName(service: string | null | undefined): string | null {
  const s = plain(service ?? "", 50);
  if (!s || /^not sure/i.test(s) || /^service not given$/i.test(s)) return null;
  return s;
}

export type When = { day: string; time: string };

/** "Mon, Dec 14" and "10:00 AM" in shop time. */
export function whenFromInstant(ms: number): When {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
  return { day, time: time.replace(/\u202F/g, " ") };
}

/** The booking form's own date ("2026-12-14") and time ("10:00 AM"). */
export function whenFromForm(date: string, time: string): When {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const day = m
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC",
        weekday: "short",
        month: "short",
        day: "numeric",
      }).format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))))
    : plain(date, 20);
  return { day, time: plain(time, 12) };
}

export type JobLength =
  | { kind: "hours"; hours: number }
  | { kind: "fullDay" }
  | { kind: "twoDays" };

/** How long to tell the customer the job takes. */
export function allowLine(length: JobLength): string {
  if (length.kind === "fullDay") return "Plan to leave it with us for the day";
  if (length.kind === "twoDays") return "Plan to leave it with us for 2 days";
  const h = Math.round(length.hours * 2) / 2;
  if (h > 8) return `Plan to leave it with us, about ${h} hours`;
  return `Allow about ${h} ${h === 1 ? "hour" : "hours"}`;
}

export type MessageInput = {
  name: string;
  service: string | null;
  vehicle?: string | null;
  when: When;
  length?: JobLength;
};

/** The booking texts. "ready" and "review" belong to a job and have their own wording below. */
export type BookingKind = Exclude<MessageKind, "ready" | "review">;

/** "Your car's ready", sent when he marks the job ready for pickup. */
export function readyMessage(p: { name: string; vehicle: string | null }): string {
  const vehicle = plain(p.vehicle ?? "", 40);
  return `Hi ${firstName(p.name)}, ${SHOP} here. Your ${vehicle || "car"} is ready for pickup at ${SHOP_ADDRESS}. Questions? Call ${SHOP_PHONE}.`;
}

/** The review request after a finished job. The link is his own, from settings. */
export function reviewMessage(p: { name: string; vehicle: string | null; url: string }): string {
  const vehicle = plain(p.vehicle ?? "", 40);
  return `Hi ${firstName(p.name)}, thanks for bringing your ${vehicle || "car"} to ${SHOP}. If you're happy with it, a quick Google review helps us a lot: ${p.url.trim()} Anything not right? Call ${SHOP_PHONE}.`;
}

export function customerMessage(kind: BookingKind, p: MessageInput): string {
  const first = firstName(p.name);
  const svc = serviceName(p.service);
  const yours = svc ? `your ${svc}` : "your appointment";
  const { day, time } = p.when;
  const call = SHOP_PHONE;
  switch (kind) {
    case "received": {
      const vehicle = plain(p.vehicle ?? "", 40);
      const what = [svc, vehicle ? `for your ${vehicle}` : ""].filter(Boolean).join(" ");
      return `Hi ${first}, ${SHOP} here. We got your request${what ? `: ${what}` : ""}, ${day} at ${time}. We'll confirm shortly. Need it sooner? Call ${call}.`;
    }
    case "confirmed":
      return `Hi ${first}, you're booked at ${SHOP}: ${svc ? `${svc}, ` : ""}${day} at ${time}, ${SHOP_ADDRESS}.${p.length ? ` ${allowLine(p.length)}.` : ""} To change it, call ${call}.`;
    case "rescheduled":
      return `Hi ${first}, ${SHOP} here. We've moved ${yours} to ${day} at ${time}, ${SHOP_ADDRESS}. If that doesn't work, call ${call}.`;
    case "declined":
      return `Hi ${first}, this is ${SHOP}. We can't take ${yours} on ${day}. Call us at ${call} and we'll work something out.`;
    case "reminder_day_before":
      return `Reminder from ${SHOP}: ${yours} is tomorrow at ${time}, ${SHOP_ADDRESS}. Need to change it? Call ${call}.`;
    case "reminder_morning":
      return `${SHOP}: see you today at ${time} for ${yours}. ${SHOP_ADDRESS}. Running late? Call ${call}.`;
  }
}

/**
 * Last line of defence before anything is sent: no opt-out or sign-off wording
 * (the platform adds its own) and never the messaging number in the body.
 */
export function bodyProblem(body: string): string | null {
  if (!body.trim()) return "empty";
  if (/\bSTOP\b|opt[\s-]?out|unsubscribe|\bHELP\b/i.test(body)) return "opt-out wording";
  const digits = body.replace(/\D/g, "");
  if (digits.includes("9083410202")) return "messaging number in body";
  if (!body.includes(SHOP_PHONE)) return "shop number missing";
  return null;
}
