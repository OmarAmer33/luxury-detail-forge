import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";

/**
 * Whether booking texts to customers are really on for this request: the flag
 * must be exactly "true" and the address the live site. The first-run screen
 * reads this so its promise matches what the app actually does.
 */
export const ownerTextsOn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    const { getRequest } = await import("@tanstack/react-start/server");
    const { customerTextsEnabled } = await import("@/server/messaging/texts-switch.server");
    return {
      on: customerTextsEnabled(
        process.env["CUSTOMER_TEXTS_ENABLED"],
        new URL(getRequest().url).hostname,
      ),
    };
  });

/** Set only by the explicit Show me tap, never merely by rendering orientation. */
export const ownerMarkWelcomeSeen = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    const { error } = await context.supabase.from("owner_preferences").upsert({
      owner_id: context.userId,
      welcome_seen_at: new Date().toISOString(),
    });
    if (error) throw error;
    return { ok: true as const };
  });
