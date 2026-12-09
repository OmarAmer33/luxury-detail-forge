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
};

export const BOOKING_PROBLEM_WINDOW_MS = 7 * 86_400_000;

/** Only a recorded "no" counts. A blank (never recorded) is not a failure. */
export function bookingProblems(rows: BookingOutcomeRow[], now: number): BookingProblem[] {
  return rows
    .filter((r) => {
      const at = Date.parse(r.created_at);
      return Number.isFinite(at) && now - at <= BOOKING_PROBLEM_WINDOW_MS;
    })
    .filter((r) => r.crm_synced === false || r.email_sent === false)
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
  if (email === 0) return `${n} ${noun} in the last 7 days didn't reach your diary`;
  if (diary === 0)
    return `${n} ${noun} in the last 7 days ${n === 1 ? "was" : "were"}n't emailed to the shop`;
  return `${n} ${noun} in the last 7 days didn't fully come through`;
}

export function bookingProblemDetail(p: BookingProblem): string {
  if (p.missedDiary && p.missedEmail)
    return "Saved, but it isn't in your diary and the email to the shop didn't send. Call to sort a time.";
  if (p.missedDiary) return "Saved, but it isn't in your diary. Call to sort a time.";
  return "It's in your diary, but the email to the shop didn't send.";
}
