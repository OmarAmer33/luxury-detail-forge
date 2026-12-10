// Recognises the shop's own templated texts by their wording, so the Inbox
// knows one when it sees it whatever sent it. These go out through the same
// messaging route as a reply the owner types, and the CRM records both the
// same way, so the source of a message cannot tell them apart. The wording
// can: every pattern here is built from the template itself, so changing a
// template changes what is recognised, and a new kind without an entry here
// does not compile.
import {
  allowLine,
  customerMessage,
  readyMessage,
  reviewMessage,
  type BookingKind,
  type JobLength,
  type MessageKind,
} from "./customer-messages";

const SLOTS = ["ZZNAMEZZ", "ZZSVCZZ", "ZZCARZZ", "ZZDAYZZ", "ZZTIMEZZ", "ZZURLZZ"] as const;
const [NAME, SVC, CAR, DAY, TIME, URL] = SLOTS;
const NUMBER = "\\d+(?:\\.5)?";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const LENGTHS: (JobLength | undefined)[] = [
  undefined,
  { kind: "fullDay" },
  { kind: "twoDays" },
  { kind: "hours", hours: 1 },
  { kind: "hours", hours: 2 },
  { kind: "hours", hours: 9 },
];

/** One template with given blanks, as the source of a pattern for any values. */
function pattern(text: string, length?: JobLength): string {
  let p = escape(text);
  if (length?.kind === "hours" && length.hours !== 1) {
    const said = escape(allowLine(length));
    p = p.replace(said, said.replace(String(length.hours), NUMBER));
  }
  for (const slot of SLOTS) p = p.split(slot).join(".+?");
  return p;
}

function booking(kind: BookingKind): string[] {
  const out: string[] = [];
  for (const service of [SVC, null])
    for (const vehicle of [CAR, null])
      for (const length of LENGTHS)
        out.push(
          pattern(
            customerMessage(kind, {
              name: NAME,
              service,
              vehicle,
              when: { day: DAY, time: TIME },
              ...(length ? { length } : {}),
            }),
            length,
          ),
        );
  return out;
}

const SOURCES: Record<MessageKind, () => string[]> = {
  received: () => booking("received"),
  confirmed: () => booking("confirmed"),
  rescheduled: () => booking("rescheduled"),
  declined: () => booking("declined"),
  reminder_day_before: () => booking("reminder_day_before"),
  reminder_morning: () => booking("reminder_morning"),
  ready: () => [CAR, null].map((vehicle) => pattern(readyMessage({ name: NAME, vehicle }))),
  review: () =>
    [CAR, null].map((vehicle) => pattern(reviewMessage({ name: NAME, vehicle, url: URL }))),
};

let built: RegExp[] | null = null;
function patterns(): RegExp[] {
  built ??= [...new Set(Object.values(SOURCES).flatMap((make) => make()))].map(
    // Anchored at the start only: the messaging platform adds its own last line.
    (p) => new RegExp(`^${p}`),
  );
  return built;
}

/**
 * True when a message is one of the shop's templated texts (booking received,
 * confirmed, moved, declined, reminders, car ready, review request). Nobody
 * typed it, so it never counts as a person's answer.
 */
export function isAutomaticText(body: string | null | undefined): boolean {
  if (!body) return false;
  const text = body
    .slice(0, 800)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return text !== "" && patterns().some((re) => re.test(text));
}
