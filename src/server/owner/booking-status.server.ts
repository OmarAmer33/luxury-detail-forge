// Keeps the website booking row in step with what he did about it, from
// 1 Jan 2027 on. Before that the row's status was never written for a
// booking, so an older row reading "new" says nothing; no history is filled in.
//
// The row and the appointment share no id, so the row is found by the day the
// customer asked for and their number (last ten digits) or address. Exactly one
// match is recorded; none or several records nothing, because a status on the
// wrong customer's row is worse than a blank. It never throws: what he did in
// the calendar has already happened and must not be failed by this.
import { nyWall } from "@/lib/owner/time";

/** The row's own allowed words: booked (confirmed or moved), closed (declined or cancelled). */
export type BookingRowStatus = "booked" | "closed";
export type BookingRowNote = "recorded" | "no_row" | "unclear" | "failed";

type Row = { id: string; phone: string | null; email: string | null };
export type BookingRows = {
  find(day: string): Promise<Row[]>;
  set(id: string, status: BookingRowStatus, at: string, by: string): Promise<void>;
};

const lastTen = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "").slice(-10);
const lower = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

export async function recordBookingStatus(
  rows: BookingRows,
  appt: { phone: string | null; email?: string | null; startTime: string } | null,
  status: BookingRowStatus,
  by: string,
  now = Date.now(),
): Promise<BookingRowNote> {
  if (!appt) return "no_row";
  try {
    const phone = lastTen(appt.phone);
    const email = lower(appt.email);
    if (phone.length !== 10 && !email) return "no_row";
    const day = nyWall(Date.parse(appt.startTime)).date;
    const same = (await rows.find(day)).filter(
      (r) =>
        (phone.length === 10 && lastTen(r.phone) === phone) ||
        (!!email && lower(r.email) === email),
    );
    if (same.length === 0) return "no_row";
    if (same.length > 1) return "unclear";
    const only = same[0];
    if (!only) return "no_row";
    await rows.set(only.id, status, new Date(now).toISOString(), by);
    return "recorded";
  } catch (e) {
    console.error("[owner][booking-row] status not recorded:", e);
    return "failed";
  }
}

/** The live rows. Owners can only read this table, so the one write is made here after the owner check. */
export async function liveBookingRows(): Promise<BookingRows> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return {
    async find(day) {
      const { data, error } = await supabaseAdmin
        .from("booking_submissions")
        .select("id, phone, email")
        .eq("kind", "booking")
        .eq("preferred_date", day)
        .in("status", ["new", "booked"]);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
    async set(id, status, at, by) {
      const { error } = await supabaseAdmin
        .from("booking_submissions")
        .update({ status, status_updated_at: at, status_updated_by: by })
        .eq("id", id)
        .eq("kind", "booking");
      if (error) throw new Error(error.message);
    },
  };
}
