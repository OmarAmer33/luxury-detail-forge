import type { SupabaseClient } from "@supabase/supabase-js";
import { createCrm } from "./crm.server";
import { CrmNotConnected, dashboardToken } from "./crm-token.server";

/** Throws unless the signed-in caller is on the owner allow-list. */
export async function assertOwner(supabase: SupabaseClient): Promise<void> {
  const { data, error } = await supabase.rpc("is_owner");
  if (error || data !== true) throw new Error("Unauthorized");
}

/** The owner app's CRM client. Throws CrmNotConnected when its token is unset; never falls back. */
export function crmFromEnv() {
  const token = dashboardToken();
  if (!token) throw new CrmNotConnected();
  return createCrm(token);
}
