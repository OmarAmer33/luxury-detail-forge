import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { customerMessageActivity, sortSentActivity, type SentActivity } from "./activity";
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
    return sortSentActivity([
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
