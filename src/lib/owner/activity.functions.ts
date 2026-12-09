import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import {
  customerMessageActivity,
  gapActivity,
  nudgeActivity,
  sortSentActivity,
  type SentActivity,
} from "./activity";
import { NUDGE_LABEL } from "./nudges";
import { formatDuration, timeOfDay } from "./time";
import { MESSAGE_KIND_LABEL } from "@/lib/messaging/customer-messages";

export const ownerListSentActivity = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SentActivity[]> => {
    await assertOwner(context.supabase);
    const { data, error } = await context.supabase
      .from("owner_sent_activity")
      .select("id,kind,recipient_name,recipient_detail,body,sent_at")
      .order("sent_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    // Booking texts: every owner sees all of them, his own taps and the automatic ones.
    const texts = await context.supabase
      .from("customer_messages")
      .select("id,kind,recipient_name,recipient_phone,body,status,sent_by,created_at,sent_at")
      .order("created_at", { ascending: false })
      .limit(300);
    if (texts.error) throw texts.error;
    // Texts the app sent to him, and any time its check was not running.
    const nudges = await context.supabase
      .from("owner_nudges")
      .select("id,rule,about_name,body,status,created_at,sent_at")
      .order("created_at", { ascending: false })
      .limit(300);
    if (nudges.error) throw nudges.error;
    const gaps = await context.supabase
      .from("scheduled_runs")
      .select("id,started_at,gap_minutes")
      .not("gap_minutes", "is", null)
      .order("started_at", { ascending: false })
      .limit(50);
    if (gaps.error) throw gaps.error;
    return sortSentActivity([
      ...nudges.data.map((row) => nudgeActivity(row, NUDGE_LABEL)),
      ...gaps.data
        .map((row) =>
          gapActivity(
            row,
            (from, to) =>
              `The app wasn't checking from ${timeOfDay(from)} to ${timeOfDay(to)} (${formatDuration((to - from) / 60000)}). Nothing was sent to you or to customers in that time.`,
          ),
        )
        .filter((g): g is SentActivity => g !== null),
      ...texts.data.map((row) => customerMessageActivity(row, MESSAGE_KIND_LABEL)),
      ...data.map(
        (row): SentActivity => ({
          id: row.id,
          kind: row.kind === "quote" ? "quote" : "reply",
          recipientName: row.recipient_name,
          recipientDetail: row.recipient_detail,
          body: row.body,
          sentAt: row.sent_at,
        }),
      ),
    ]);
  });
