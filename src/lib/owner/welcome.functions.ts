import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";

/** A run older than this means reminders are not actually going out. */
const RUN_FRESH_MS = 40 * 60_000;

/**
 * What the app is really set to send for this request, from the same switches
 * the send paths read (flag exactly "true" and the live site). The first-run
 * screen shows only the wording for this state. Reminders count only when the
 * scheduled check has actually run recently.
 */
export const ownerSendingState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    const { getRequest } = await import("@tanstack/react-start/server");
    const { customerTextsEnabled } = await import("@/server/messaging/texts-switch.server");
    const { repliesSendingEnabled } = await import("@/server/owner/reply-switch.server");
    const { quoteSendingEnabled } = await import("@/server/owner/quote-switch.server");
    const { sendListState } = await import("@/server/outbound/send-refusals.server");
    const host = new URL(getRequest().url).hostname;
    const quotes = quoteSendingEnabled(process.env["QUOTES_SEND_ENABLED"], host);
    // The test list holds back everything not on it, whatever the switches say.
    const testList = sendListState().on;
    const texts = customerTextsEnabled(process.env["CUSTOMER_TEXTS_ENABLED"], host);
    const replies = repliesSendingEnabled(process.env["REPLIES_SEND_ENABLED"], host);
    let reminders = false;
    if (texts) {
      const run = await context.supabase
        .from("scheduled_runs")
        .select("started_at")
        .order("started_at", { ascending: false })
        .limit(1);
      const last = run.data?.[0]?.started_at;
      reminders = !!last && Date.now() - new Date(last).getTime() < RUN_FRESH_MS;
    }
    // The shop's own texts, from the same switches their send paths read.
    const { ownerSmsEnabled } = await import("@/server/messaging/shop-text-switch.server");
    const { ownerNudgesEnabled } = await import("@/server/nudges/nudge-switch.server");
    const shopText = ownerSmsEnabled(process.env["OWNER_BOOKING_SMS_ENABLED"], host);
    const nudges = ownerNudgesEnabled(process.env["OWNER_NUDGES_ENABLED"], host);
    return { texts, replies, reminders, quotes, testList, shopText, nudges };
  });

/** Set only by the explicit Show me tap, never merely by rendering orientation. */
export const ownerMarkWelcomeSeen = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    // Written once and never moved: the first tap is the day Money starts
    // counting from, so looking at this screen again from Help must not shift it.
    const seenAt = new Date().toISOString();
    const { error } = await context.supabase
      .from("owner_preferences")
      .upsert(
        { owner_id: context.userId, welcome_seen_at: seenAt },
        { onConflict: "owner_id", ignoreDuplicates: true },
      );
    if (error) throw error;
    const { error: blank } = await context.supabase
      .from("owner_preferences")
      .update({ welcome_seen_at: seenAt })
      .eq("owner_id", context.userId)
      .is("welcome_seen_at", null);
    if (blank) throw blank;
    return { ok: true as const };
  });
