// Reads which saved website bookings fell short, as the signed-in owner (RLS).
// Read-only: it never touches the booking endpoint or its rules.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BOOKING_PROBLEM_WINDOW_MS,
  bookingProblems,
  type BookingOutcomeRow,
  type BookingProblem,
} from "@/lib/owner/booking-health";

export async function listBookingProblems(
  supabase: SupabaseClient,
  now = Date.now(),
): Promise<BookingProblem[]> {
  const { data, error } = await supabase
    .from("booking_submissions")
    .select(
      "id, created_at, name, phone, vehicle, service, preferred_date, preferred_time, crm_synced, email_sent, delivery_recorded_at, kind",
    )
    .gte("created_at", new Date(now - BOOKING_PROBLEM_WINDOW_MS).toISOString())
    // A recorded "no", or a row with no outcome written at all (bookingProblems
    // decides which blanks are faults: only ones from after outcomes began).
    .or("crm_synced.is.false,email_sent.is.false,delivery_recorded_at.is.null")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(`Booking check failed: ${error.message}`);
  return bookingProblems((data ?? []) as BookingOutcomeRow[], now);
}
