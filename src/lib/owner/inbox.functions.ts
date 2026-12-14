import { lastTen } from "@/lib/messaging/consent";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner, crmFromEnv } from "@/server/owner/guard.server";
import { CrmError } from "@/server/owner/crm.server";
import { CrmNotConnected, dashboardToken } from "@/server/owner/crm-token.server";
import { repliesSendingEnabled } from "@/server/owner/reply-switch.server";
import { isLiveHost } from "@/server/owner/quote-switch.server";
import { listConversations } from "@/server/owner/inbox.server";
import {
  MAX_REPLY_CHARS,
  normalizeMessage,
  type InboxList,
  type Message,
  type ThreadResult,
} from "./inbox";

// The URL host, not a forwarding header a caller could set.
const hostName = () => new URL(getRequest().url).hostname;
// The provider refused on permissions (not an outage).
const isRefused = (e: unknown) => e instanceof CrmError && (e.status === 401 || e.status === 403);

export const ownerListConversations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<InboxList> => {
    await assertOwner(context.supabase);
    const sendingEnabled = repliesSendingEnabled(process.env["REPLIES_SEND_ENABLED"], hostName());
    const lock = sendingEnabled
      ? {}
      : { sendingLock: isLiveHost(hostName()) ? ("off" as const) : ("preview" as const) };
    try {
      const found = await listConversations(crmFromEnv());
      // Per conversation: a reply the test list would hold is never offered as sendable.
      const { sendListForPreview } = await import("@/server/outbound/send-refusals.server");
      const list = sendingEnabled ? sendListForPreview() : null;
      const conversations = list
        ? found.map((c) =>
            lastTen(c.phone).length === 10 && !list.phones.has(lastTen(c.phone))
              ? { ...c, sendHeld: true }
              : c,
          )
        : found;
      return { access: "ok", conversations, sendingEnabled, ...lock };
    } catch (e) {
      if (e instanceof CrmNotConnected)
        return { access: "unlinked", conversations: [], sendingEnabled, ...lock };
      if (isRefused(e)) return { access: "denied", conversations: [], sendingEnabled, ...lock };
      throw e;
    }
  });

export const ownerThread = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(100) }).parse(d))
  .handler(async ({ context, data }): Promise<ThreadResult> => {
    await assertOwner(context.supabase);
    try {
      const raw = await crmFromEnv().listMessages(data.id);
      const messages = raw
        .map(normalizeMessage)
        .filter((m): m is Message => m !== null)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      return { access: "ok", messages };
    } catch (e) {
      if (e instanceof CrmNotConnected) return { access: "unlinked", messages: [] };
      if (isRefused(e)) return { access: "denied", messages: [] };
      throw e;
    }
  });

/** Sends one reply he typed and tapped Send on. The only caller of inbox-send. */
export const ownerSendReply = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        conversationId: z.string().min(1).max(100),
        message: z.string().trim().min(1).max(MAX_REPLY_CHARS),
        recipientName: z.string().trim().min(1).max(200),
        recipientPhone: z.string().trim().max(50).nullable(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const token = dashboardToken();
    const flag = process.env["REPLIES_SEND_ENABLED"];
    const host = hostName();
    if (!repliesSendingEnabled(flag, host))
      return { sent: false as const, reason: "disabled" as const };
    if (!token) return { sent: false as const, reason: "failed" as const };
    const { sendReply } = await import("@/server/owner/inbox-send.server");
    const result = await sendReply(token, { ...data, flag, host });
    if (!result.sent) return result;
    // The send has already succeeded: never retry it if recording fails.
    const { error } = await context.supabase.from("owner_sent_activity").insert({
      owner_id: context.userId,
      kind: "reply",
      recipient_name: data.recipientName,
      recipient_detail: data.recipientPhone,
      body: data.message,
    });
    if (error) console.error("[owner][inbox] sent but activity record failed:", error.message);
    return { sent: true as const, recorded: !error };
  });
