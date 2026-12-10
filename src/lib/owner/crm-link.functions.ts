import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { dashboardToken } from "@/server/owner/crm-token.server";

/** Whether the app has been given its CRM connection. Says nothing about the value. */
export const ownerCrmLink = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ connected: boolean }> => {
    await assertOwner(context.supabase);
    return { connected: dashboardToken() !== undefined };
  });
