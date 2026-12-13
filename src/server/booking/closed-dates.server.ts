// Reads the shop's list of closed days. The list is public (the booking form
// shows which days are open), so this is a plain read; if it cannot be read
// the built-in floor is used, so a failed read never re-opens a holiday.
import { CLOSED_FLOOR, toClosedDates, type ClosedDate } from "@/lib/closed-dates";

export async function loadClosedDates(): Promise<ClosedDate[]> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("closed_dates")
      .select("closed_on, every_year, reason")
      .abortSignal(AbortSignal.timeout(2500));
    if (error) throw new Error(error.message);
    return toClosedDates(data ?? []);
  } catch (err) {
    console.error("[booking][closed-days-not-read]", err);
    return CLOSED_FLOOR;
  }
}
