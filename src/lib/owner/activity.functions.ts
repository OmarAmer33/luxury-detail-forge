import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { sortSentActivity, type SentActivity } from "./activity";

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
    return sortSentActivity(
      data.map((row) => ({
        id: row.id,
        kind: row.kind === "quote" ? "quote" : "reply",
        recipientName: row.recipient_name,
        recipientDetail: row.recipient_detail,
        body: row.body,
        sentAt: row.sent_at,
      })),
    );
  });
