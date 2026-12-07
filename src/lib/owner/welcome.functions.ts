import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";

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
