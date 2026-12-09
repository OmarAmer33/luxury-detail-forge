// Reads the consent tick-boxes saved with website bookings. Server only.
import type { ConsentRow } from "@/lib/messaging/consent";

export async function loadConsentRows(): Promise<ConsentRow[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("booking_submissions")
    .select("phone, transactional_consent, created_at")
    .order("created_at", { ascending: false })
    .limit(1000)
    .abortSignal(AbortSignal.timeout(3000));
  if (error) throw new Error(`Consent check failed: ${error.message}`);
  return (data ?? []) as ConsentRow[];
}
