// The chat page's adapter: the thin layer between the Ask screen and the
// assistant's brain. It proves who is asking, hands the brain a plain
// AssistantIncoming, and returns the reply. Nothing about the brain is here.
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner, crmFromEnv } from "@/server/owner/guard.server";
import { MAX_MESSAGE_LENGTH, type AssistantReply } from "@/lib/assistant/contract";
import { assistantTurn } from "@/server/assistant/brain.server";
import { gatewayModel } from "@/server/assistant/model.server";
import { liveReads } from "@/server/assistant/reads.server";
import { dbStore } from "@/server/assistant/store.server";
import { liveActs, liveCalendar, liveSends } from "@/server/assistant/writes.server";
import { dashboardToken } from "@/server/owner/crm-token.server";

export const APP_CHAT = "app_chat";
/** A conversation left longer than this is not reopened; the next message starts a new one. */
export const THREAD_FRESH_MS = 12 * 60 * 60 * 1000;

/** A kept reminder. The screen shows it when its time comes; never sent anywhere. */
export type DueReminder = { id: string; text: string; dueAt: string };

export type AssistantThread = {
  conversationId: string | null;
  /** Active reminders: the screen uses its clock to show those now due. */
  due: DueReminder[];
  remindersUnreadable?: boolean;
  messages: { id: string; role: "owner" | "assistant"; body: string; at: string }[];
};

export type AssistantSaid = { ok: true; reply: AssistantReply } | { ok: false };

/**
 * One message from the Ask screen. It can look things up and make changes
 * that can be taken back; anything that may reach a customer waits for his yes.
 */
export const ownerAssistantSay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        text: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
        conversationId: z.string().uuid().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }): Promise<AssistantSaid> => {
    await assertOwner(context.supabase);
    // The owner is checked above. Only the server can write the action and
    // confirmation ledger: a browser must never be able to invent an undo.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Where this request is running decides whether anything can be sent at all.
    let host: string | null = null;
    try {
      host = new URL(getRequest().url).hostname;
    } catch {
      host = null;
    }
    const repliesFlag = process.env["REPLIES_SEND_ENABLED"];
    const quotesFlag = process.env["QUOTES_SEND_ENABLED"];
    try {
      const reply = await assistantTurn(
        {
          ownerId: context.userId,
          channel: APP_CHAT,
          conversationId: data.conversationId,
          text: data.text,
        },
        {
          model: gatewayModel,
          store: dbStore(supabaseAdmin, context.userId),
          reads: liveReads(context.supabase, crmFromEnv, {
            repliesFlag,
            quotesFlag,
            host,
          }),
          acts: liveActs(context.supabase, crmFromEnv),
          calendar: liveCalendar(crmFromEnv),
          sends: liveSends({
            ownerId: context.userId,
            token: dashboardToken,
            repliesFlag,
            quotesFlag,
            host,
            admin: supabaseAdmin,
          }),
        },
      );
      return { ok: true, reply };
    } catch (e) {
      // His message was not saved, so nothing was asked. The screen keeps his words.
      console.error(`[assistant] message not taken: ${e instanceof Error ? e.message : String(e)}`);
      return { ok: false };
    }
  });

/** The conversation he was last in, if it is recent. Read from the record, never kept on the phone. */
export const ownerAssistantThread = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AssistantThread> => {
    await assertOwner(context.supabase);
    // The owner is checked above. Only the server can write the action and
    // confirmation ledger: a browser must never be able to invent an undo.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const store = dbStore(supabaseAdmin, context.userId);
    let remindersUnreadable = false;
    const due = await store
      .kept(context.userId, "reminder")
      .then((all) =>
        all
          .filter((r) => r.dueAt !== null)
          .map((r) => ({ id: r.id, text: r.body, dueAt: r.dueAt ?? r.createdAt })),
      )
      .catch(() => {
        remindersUnreadable = true;
        return [];
      });
    const id = await store.latestConversation(context.userId, APP_CHAT);
    if (!id) return { conversationId: null, due, remindersUnreadable, messages: [] };
    const messages = await store.history(id, 60);
    const last = messages[messages.length - 1];
    if (!last || Date.now() - Date.parse(last.at) > THREAD_FRESH_MS)
      return { conversationId: null, due, remindersUnreadable, messages: [] };
    return { conversationId: id, due, remindersUnreadable, messages };
  });
