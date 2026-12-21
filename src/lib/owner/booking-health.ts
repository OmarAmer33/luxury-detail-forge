// Website bookings that were saved but did not fully come through. Pure.
export type BookingOutcomeRow = {
  id: string;
  created_at: string;
  name: string;
  phone: string;
  /** Read only to tell our own test bookings from customers; never shown. */
  email?: string | null;
  vehicle: string;
  service: string;
  preferred_date: string;
  preferred_time: string;
  crm_synced: boolean | null;
  email_sent: boolean | null;
  /** Why the shop email did not go. "held back: …" is a choice the send list made, not a fault. */
  email_failure?: string | null;
  /** The new-booking text to the shop's own phone. Quote requests never send one. */
  owner_sms_sent?: boolean | null;
  /** "switched off", "held back: …", or what went wrong. */
  owner_sms_failure?: string | null;
  /** When the outcome was written onto the row; null while it never was. */
  delivery_recorded_at?: string | null;
  /** "quote": a request for a quote, with no date or time. */
  kind?: string | null;
};

export type BookingProblem = {
  id: string;
  name: string;
  phone: string;
  vehicle: string;
  service: string;
  /** As the customer picked them, e.g. "2026-12-11" and "11:00 AM". */
  date: string;
  time: string;
  createdAt: string;
  missedDiary: boolean;
  /** The email to the shop was tried and failed. Never true for one held back on purpose. */
  missedEmail: boolean;
  /** The text to the shop was tried and failed. Never true for one switched off or held back. */
  missedShopText: boolean;
  /** What was left unsent on purpose, one plain sentence each. Never a fault. */
  notes: string[];
  /** Saved, but what happened next was never written down: it may or may not have arrived. */
  unknown: boolean;
  /** A request for a quote: no time was asked for. */
  quote: boolean;
};

export const BOOKING_PROBLEM_WINDOW_MS = 7 * 86_400_000;

/** Longer than the slowest a submission can take to finish and write its outcome. */
export const OUTCOME_GRACE_MS = 5 * 60_000;

/**
 * What became of one message. "held" (the test list refused it) and "off" (its
 * switch is off) are choices and are never worded or counted as a fault;
 * "failed" is one that was tried and did not go.
 */
export type SendState = "sent" | "held" | "off" | "failed" | "unrecorded";

const HELD = /^(?:email )?held back:\s*(.*)$/;
const heldReason = (failure: string | null | undefined): string | null =>
  HELD.exec(failure ?? "")?.[1]?.trim() ?? null;

export function emailState(r: BookingOutcomeRow): SendState {
  if (r.email_sent === true) return "sent";
  if (r.email_sent == null) return "unrecorded";
  return heldReason(r.email_failure) === null ? "failed" : "held";
}

export function shopTextState(r: BookingOutcomeRow): SendState {
  if (r.owner_sms_sent === true) return "sent";
  if (r.owner_sms_sent == null) return "unrecorded";
  if (r.owner_sms_failure === "switched off") return "off";
  return heldReason(r.owner_sms_failure) === null ? "failed" : "held";
}

const TEXT_HELD_WORDS: Record<string, string> = {
  not_listed: "your number isn't on the test list",
  unchecked: "your number couldn't be looked up, so it couldn't be checked against the test list",
  no_number:
    "there's no phone number on the shop's contact, so it couldn't be checked against the test list",
};

/** What was left unsent on purpose for this booking, said plainly. Empty when nothing was. */
export function onPurposeNotes(r: BookingOutcomeRow): string[] {
  const notes: string[] = [];
  if (emailState(r) === "held")
    notes.push(
      heldReason(r.email_failure) === "not_listed"
        ? "Nothing was emailed to the shop: the shop's address isn't on the test list."
        : "Nothing was emailed to the shop: the test list held it back.",
    );
  const text = shopTextState(r);
  if (text === "off")
    notes.push("No text was sent to you: texts about new bookings are switched off.");
  if (text === "held")
    notes.push(
      `No text was sent to you: ${TEXT_HELD_WORDS[heldReason(r.owner_sms_failure) ?? ""] ?? "the test list held it back"}.`,
    );
  return notes;
}

/**
 * `recordedSince` is when the site began writing outcomes onto the row: the
 * save time of the oldest row that has one (null while no row ever has). Rows
 * saved before it are blank because nothing recorded them, so they are not
 * applicable rather than unverified. A row saved after it must have an outcome:
 * one still blank a few minutes later is a fault in its own right and is shown,
 * never passed over.
 */
export function outcomeUnknown(
  r: BookingOutcomeRow,
  now: number,
  recordedSince: number | null,
): boolean {
  const at = Date.parse(r.created_at);
  if (recordedSince === null || !Number.isFinite(at)) return false;
  if (at < recordedSince || now - at < OUTCOME_GRACE_MS) return false;
  return !r.delivery_recorded_at && r.crm_synced == null && r.email_sent == null;
}

const inWindow = (r: BookingOutcomeRow, now: number) => {
  const at = Date.parse(r.created_at);
  return Number.isFinite(at) && now - at <= BOOKING_PROBLEM_WINDOW_MS;
};

function toItem(r: BookingOutcomeRow, now: number, recordedSince: number | null): BookingProblem {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    vehicle: r.vehicle,
    service: r.service,
    date: r.preferred_date,
    time: r.preferred_time,
    createdAt: r.created_at,
    missedDiary: r.crm_synced === false,
    missedEmail: emailState(r) === "failed",
    missedShopText: shopTextState(r) === "failed",
    notes: onPurposeNotes(r),
    unknown: outcomeUnknown(r, now, recordedSince),
    quote: r.kind === "quote",
  };
}

const newestFirst = (a: BookingProblem, b: BookingProblem) =>
  b.createdAt.localeCompare(a.createdAt);

/**
 * Bookings where something was tried and failed, or where an outcome should
 * have been written and was not. A message held back or switched off on
 * purpose is never one of these (bookingHolds lists those).
 */
export function bookingProblems(
  rows: BookingOutcomeRow[],
  now: number,
  recordedSince: number | null,
): BookingProblem[] {
  return rows
    .filter((r) => inWindow(r, now))
    .map((r) => toItem(r, now, recordedSince))
    .filter((p) => p.missedDiary || p.missedEmail || p.missedShopText || p.unknown)
    .sort(newestFirst);
}

/** Bookings where a message was left unsent on purpose. A choice, shown apart from the faults. */
export function bookingHolds(rows: BookingOutcomeRow[], now: number): BookingProblem[] {
  return rows
    .filter((r) => inWindow(r, now))
    .map((r) => toItem(r, now, null))
    .filter((p) => p.notes.length > 0)
    .sort(newestFirst);
}

/** The quiet line for what was left unsent on purpose, or null. */
export function bookingHoldLine(holds: BookingProblem[]): string | null {
  const n = holds.length;
  if (n === 0) return null;
  return `On purpose, not a fault: a message wasn't sent for ${n} website ${n === 1 ? "booking" : "bookings"} in the last 7 days`;
}

/** The one line on Today, or null when there is nothing to say. */
export function bookingProblemLine(problems: BookingProblem[]): string | null {
  const n = problems.length;
  if (n === 0) return null;
  const noun = n === 1 ? "website booking" : "website bookings";
  const diary = problems.filter((p) => p.missedDiary).length;
  const email = problems.filter((p) => p.missedEmail).length;
  const text = problems.filter((p) => p.missedShopText).length;
  if (problems.some((p) => p.unknown)) {
    const all = problems.every((p) => p.unknown);
    return all
      ? `${n} ${noun} in the last 7 days ${n === 1 ? "was" : "were"} saved, but we can't tell if ${n === 1 ? "it" : "they"} reached you`
      : `${n} ${noun} in the last 7 days didn't fully come through`;
  }
  if (email === 0 && text === 0) return `${n} ${noun} in the last 7 days didn't reach your CRM`;
  if (diary === 0 && email === 0)
    return `The text to you didn't send for ${n} ${noun} in the last 7 days`;
  if (diary === 0 && text === 0)
    return `${n} ${noun} in the last 7 days ${n === 1 ? "was" : "were"}n't emailed to the shop`;
  return `${n} ${noun} in the last 7 days didn't fully come through`;
}

export function bookingProblemDetail(p: BookingProblem): string {
  const call = p.quote ? "Call them about the quote." : "Call to sort a time.";
  if (p.unknown)
    return `Saved, but nothing was recorded about what happened next, so it may not be in your CRM or your email. ${call}`;
  if (!p.missedDiary && !p.missedEmail)
    return `${p.quote ? "A quote request. The customer is" : "It's"} in your CRM, but the text to you didn't send.`;
  const also = p.missedShopText ? " The text to you didn't send either." : "";
  if (p.quote) {
    if (p.missedDiary && p.missedEmail)
      return `A quote request. Saved, but the customer isn't in your CRM and the email to the shop didn't send. ${call}${also}`;
    if (p.missedDiary)
      return `A quote request. Saved, but the customer isn't in your CRM. ${call}${also}`;
    return `A quote request. The customer is in your CRM, but the email to the shop didn't send.${also}`;
  }
  if (p.missedDiary && p.missedEmail)
    return `Saved, but it isn't in your CRM and the email to the shop didn't send. Call to sort a time.${also}`;
  if (p.missedDiary) return `Saved, but it isn't in your CRM. Call to sort a time.${also}`;
  return `It's in your CRM, but the email to the shop didn't send.${also}`;
}
