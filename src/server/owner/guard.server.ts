import type { SupabaseClient } from "@supabase/supabase-js";
import { createCrm } from "./crm.server";

/** Throws unless the signed-in caller is on the owner allow-list. */
export async function assertOwner(supabase: SupabaseClient): Promise<void> {
  const { data, error } = await supabase.rpc("is_owner");
  if (error || data !== true) throw new Error("Unauthorized");
}

export function crmFromEnv() {
  const token = process.env["GHL_PRIVATE_INTEGRATION_TOKEN"];
  if (!token) throw new Error("Appointments are not configured");
  return createCrm(token);
}
