import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner, crmFromEnv } from "@/server/owner/guard.server";
import {
  MAX_REPLY_CHARS,
  normalizeConversation,
  normalizeMessage,
  sortConversations,
  type Conversation,
  type Message,
} from "./inbox";

export const ownerListConversations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Conversation[]> => {
    await assertOwner(context.supabase);
    const raw = await crmFromEnv().searchConversations();
    return sortConversations(
      raw.map(normalizeConversation).filter((c): c is Conversation => c !== null),
    );
  });

export const ownerThread = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(100) }).parse(d))
  .handler(async ({ context, data }): Promise<Message[]> => {
    await assertOwner(context.supabase);
    const raw = await crmFromEnv().listMessages(data.id);
    return raw
      .map(normalizeMessage)
      .filter((m): m is Message => m !== null)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  });

/** Sends one reply he typed and tapped Send on. The only caller of inbox-send. */
export const ownerSendReply = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        conversationId: z.string().min(1).max(100),
        message: z.string().trim().min(1).max(MAX_REPLY_CHARS),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const token = process.env["GHL_PRIVATE_INTEGRATION_TOKEN"];
    if (!token) return { sent: false as const, reason: "failed" as const };
    const { sendReply } = await import("@/server/owner/inbox-send.server");
    return sendReply(token, data);
  });
