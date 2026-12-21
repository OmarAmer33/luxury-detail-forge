// The website's open quote requests, read by both Waiting and the assistant.
// One window, one filter, so its count can be compared with the badge.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { customersOnly } from "@/lib/owner/not-customers";
import type { Inquiry } from "@/lib/owner/quotes";

export const QUOTE_REQUEST_BACK_DAYS = 90;
export async function quoteInquiries(
  db: SupabaseClient<Database>,
  now: number,
): Promise<Inquiry[]> {
  const { data, error } = await db
    .from("booking_submissions")
    .select("id, created_at, name, phone, email, vehicle, service")
    .eq("kind", "quote")
    .eq("status", "new")
    .gte("created_at", new Date(now - QUOTE_REQUEST_BACK_DAYS * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error("Could not load quote requests");
  return customersOnly(data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    service: r.service,
    vehicle: r.vehicle,
    receivedAt: r.created_at,
    source: "website" as const,
  }));
}
