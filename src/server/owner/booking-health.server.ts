// Reads which saved website bookings fell short, as the signed-in owner (RLS).
// Read-only: it never touches the booking endpoint or its rules.
// The table is granted to owners column by column: a column read here that has
// no grant makes the whole read fail (tests/owner-booking-honesty.test.tsx).
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BOOKING_PROBLEM_WINDOW_MS,
  bookingHolds,
  bookingProblems,
  type BookingOutcomeRow,
  type BookingProblem,
} from "@/lib/owner/booking-health";
import { notCustomer } from "@/lib/owner/not-customers";

export const BOOKING_HEALTH_COLUMNS =
  "id, created_at, name, phone, email, vehicle, service, preferred_date, preferred_time, crm_synced, email_sent, email_failure, owner_sms_sent, owner_sms_failure, delivery_recorded_at, kind";

export type BookingHealth = {
  /** Something was tried and failed, or no outcome was written when one should have been. */
  problems: BookingProblem[];
  /** A message was left unsent on purpose. Never a fault. */
  holds: BookingProblem[];
};

export async function listBookingProblems(
  supabase: SupabaseClient,
  now = Date.now(),
): Promise<BookingHealth> {
  const [recent, first] = await Promise.all([
    supabase
      .from("booking_submissions")
      .select(BOOKING_HEALTH_COLUMNS)
      .gte("created_at", new Date(now - BOOKING_PROBLEM_WINDOW_MS).toISOString())
      // A recorded "no", or a row with no outcome written at all (bookingProblems
      // decides which blanks are faults: only ones from after outcomes began).
      .or(
        "crm_synced.is.false,email_sent.is.false,owner_sms_sent.is.false,delivery_recorded_at.is.null",
      )
      .order("created_at", { ascending: false })
      .limit(50),
    // When outcomes began being written: the oldest row that has one. Read from
    // the data, so rows from before it are not applicable rather than unverified.
    supabase
      .from("booking_submissions")
      .select("created_at")
      .not("delivery_recorded_at", "is", null)
      .order("created_at", { ascending: true })
      .limit(1),
  ]);
  const error = recent.error ?? first.error;
  if (error) throw new Error(`Booking check failed: ${error.message}`);
  const firstAt = Date.parse(String((first.data ?? [])[0]?.created_at ?? ""));
  // Our own test bookings are not his to chase. Only a row that carries one of
  // our own numbers or addresses, or a name that can be nothing but a test, is
  // left out: a real booking that failed must never be hidden.
  const rows = ((recent.data ?? []) as unknown as BookingOutcomeRow[]).filter(
    (r) => !notCustomer(r),
  );
  return {
    problems: bookingProblems(rows, now, Number.isFinite(firstAt) ? firstAt : null),
    holds: bookingHolds(rows, now),
  };
}
