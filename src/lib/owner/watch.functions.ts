import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import type { WatchStatus } from "./watch";

/**
 * Whether the scheduled check is alive. While texting is switched off (every
 * preview, and the live site until it is turned on) nothing is read and
 * nothing is shown.
 */
export const ownerWatchStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<WatchStatus> => {
    await assertOwner(context.supabase);
    const { getRequest } = await import("@tanstack/react-start/server");
    const { ownerNudgesEnabled } = await import("@/server/nudges/nudge-switch.server");
    const host = new URL(getRequest().url).hostname;
    if (!ownerNudgesEnabled(process.env["OWNER_NUDGES_ENABLED"], host))
      return { on: false, lastRunAt: null, failed: [] };
    const [run, failed] = await Promise.all([
      context.supabase
        .from("scheduled_runs")
        .select("started_at")
        .order("started_at", { ascending: false })
        .limit(1),
      context.supabase
        .from("owner_nudges")
        .select("about_name,created_at")
        .eq("status", "failed")
        .gte("created_at", new Date(Date.now() - 86_400_000).toISOString())
        .order("created_at", { ascending: false })
        .limit(5),
    ]);
    if (run.error) throw run.error;
    if (failed.error) throw failed.error;
    return {
      on: true,
      lastRunAt: run.data[0]?.started_at ?? null,
      failed: failed.data.map((f) => ({ about: f.about_name, at: f.created_at })),
    };
  });
