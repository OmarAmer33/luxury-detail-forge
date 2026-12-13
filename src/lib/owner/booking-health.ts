// Website bookings that were saved but did not fully come through. Pure.
export type BookingOutcomeRow = {
  id: string;
  created_at: string;
  name: string;
  phone: string;
  vehicle: string;
  service: string;
  preferred_date: string;
  preferred_time: string;
  crm_synced: boolean | null;
  email_sent: boolean | null;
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
  missedEmail: boolean;
  /** Saved, but what happened next was never written down: it may or may not have arrived. */
  unknown: boolean;
  /** A request for a quote: no time was asked for. */
  quote: boolean;
};

export const BOOKING_PROBLEM_WINDOW_MS = 7 * 86_400_000;

/**
 * The site began writing outcomes onto the row with the publish of 10 Dec 2026.
 * Rows saved before it are blank because nothing recorded them, and they are
 * left alone. A row saved after it must have an outcome: one still blank a few
 * minutes later is a fault in its own right and is shown, never passed over.
 */
export const OUTCOMES_RECORDED_SINCE = Date.parse("2026-12-10T19:05:10Z");
/** Longer than the slowest a submission can take to finish and write its outcome. */
export const OUTCOME_GRACE_MS = 5 * 60_000;

export function outcomeUnknown(r: BookingOutcomeRow, now: number): boolean {
  const at = Date.parse(r.created_at);
  if (!Number.isFinite(at) || at < OUTCOMES_RECORDED_SINCE || now - at < OUTCOME_GRACE_MS)
    return false;
  return !r.delivery_recorded_at && r.crm_synced == null && r.email_sent == null;
}

/** A recorded "no" counts, and so does a blank where an outcome should have been written. */
export function bookingProblems(rows: BookingOutcomeRow[], now: number): BookingProblem[] {
  return rows
    .filter((r) => {
      const at = Date.parse(r.created_at);
      return Number.isFinite(at) && now - at <= BOOKING_PROBLEM_WINDOW_MS;
    })
    .filter((r) => r.crm_synced === false || r.email_sent === false || outcomeUnknown(r, now))
    .map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      vehicle: r.vehicle,
      service: r.service,
      date: r.preferred_date,
      time: r.preferred_time,
      createdAt: r.created_at,
      missedDiary: r.crm_synced === false,
      missedEmail: r.email_sent === false,
      unknown: outcomeUnknown(r, now),
      quote: r.kind === "quote",
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The one line on Today, or null when there is nothing to say. */
export function bookingProblemLine(problems: BookingProblem[]): string | null {
  const n = problems.length;
  if (n === 0) return null;
  const noun = n === 1 ? "website booking" : "website bookings";
  const diary = problems.filter((p) => p.missedDiary).length;
  const email = problems.filter((p) => p.missedEmail).length;
  if (problems.some((p) => p.unknown)) {
    const all = problems.every((p) => p.unknown);
    return all
      ? `${n} ${noun} in the last 7 days ${n === 1 ? "was" : "were"} saved, but we can't tell if ${n === 1 ? "it" : "they"} reached you`
      : `${n} ${noun} in the last 7 days didn't fully come through`;
  }
  if (email === 0) return `${n} ${noun} in the last 7 days didn't reach your CRM`;
  if (diary === 0)
    return `${n} ${noun} in the last 7 days ${n === 1 ? "was" : "were"}n't emailed to the shop`;
  return `${n} ${noun} in the last 7 days didn't fully come through`;
}

export function bookingProblemDetail(p: BookingProblem): string {
  const call = p.quote ? "Call them about the quote." : "Call to sort a time.";
  if (p.unknown)
    return `Saved, but nothing was recorded about what happened next, so it may not be in your CRM or your email. ${call}`;
  if (p.quote) {
    if (p.missedDiary && p.missedEmail)
      return `A quote request. Saved, but the customer isn't in your CRM and the email to the shop didn't send. ${call}`;
    if (p.missedDiary) return `A quote request. Saved, but the customer isn't in your CRM. ${call}`;
    return "A quote request. The customer is in your CRM, but the email to the shop didn't send.";
  }
  if (p.missedDiary && p.missedEmail)
    return "Saved, but it isn't in your CRM and the email to the shop didn't send. Call to sort a time.";
  if (p.missedDiary) return "Saved, but it isn't in your CRM. Call to sort a time.";
  return "It's in your CRM, but the email to the shop didn't send.";
}
