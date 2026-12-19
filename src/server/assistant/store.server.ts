// The only place the assistant writes anything, and it writes only its own
// four tables: the conversation, its messages, the audit of tool calls and the
// requests it could not do. Insert and read only: the app's login has no
// update or delete on any of them (tests/assistant-fence.test.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { Permission } from "@/lib/assistant/contract";

export type StoredMessage = { id: string; role: "owner" | "assistant"; body: string; at: string };

export type ToolCallRecord = {
  conversationId: string;
  messageId: string | null;
  ownerId: string;
  tool: string;
  permission: Permission | "unknown";
  arguments: unknown;
  outcome: "ok" | "error" | "refused";
  result: unknown;
  error: string | null;
  durationMs: number;
};

export type RequestRecord = {
  conversationId: string;
  messageId: string | null;
  ownerId: string;
  /** His message, word for word. */
  asked: string;
  /** The assistant's one-line reading of it, when it gave one. */
  summary: string | null;
  notedBy: "assistant" | "safety_net";
};

/** Every method throws when the row could not be written or read. */
export type AssistantStore = {
  startConversation(ownerId: string, channel: string): Promise<string>;
  ownsConversation(conversationId: string, ownerId: string): Promise<boolean>;
  saveMessage(
    conversationId: string,
    ownerId: string,
    role: "owner" | "assistant",
    body: string,
  ): Promise<string>;
  history(conversationId: string, limit: number): Promise<StoredMessage[]>;
  latestConversation(ownerId: string, channel: string): Promise<string | null>;
  recordToolCall(row: ToolCallRecord): Promise<void>;
  captureRequest(row: RequestRecord): Promise<string>;
};

type Json = Database["public"]["Tables"]["assistant_tool_calls"]["Insert"]["result"];
/** Anything a tool hands back, made safe to keep as JSON. */
const asJson = (value: unknown): Json =>
  value === undefined || value === null ? null : (JSON.parse(JSON.stringify(value)) as Json);

export function dbStore(db: SupabaseClient<Database>): AssistantStore {
  return {
    async startConversation(ownerId, channel) {
      const { data, error } = await db
        .from("assistant_conversations")
        .insert({ owner_id: ownerId, channel })
        .select("id")
        .single();
      if (error || !data)
        throw new Error(`conversation not started: ${error?.message ?? "no row"}`);
      return data.id;
    },
    async ownsConversation(conversationId, ownerId) {
      const { data, error } = await db
        .from("assistant_conversations")
        .select("id")
        .eq("id", conversationId)
        .eq("owner_id", ownerId)
        .maybeSingle();
      if (error) throw new Error(`conversation not read: ${error.message}`);
      return !!data;
    },
    async saveMessage(conversationId, ownerId, role, body) {
      const { data, error } = await db
        .from("assistant_messages")
        .insert({ conversation_id: conversationId, owner_id: ownerId, role, body })
        .select("id")
        .single();
      if (error || !data) throw new Error(`message not saved: ${error?.message ?? "no row"}`);
      return data.id;
    },
    async history(conversationId, limit) {
      const { data, error } = await db
        .from("assistant_messages")
        .select("id, role, body, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);
      if (error) throw new Error(`messages not read: ${error.message}`);
      return (data ?? [])
        .map((m) => ({
          id: m.id,
          role: m.role === "owner" ? ("owner" as const) : ("assistant" as const),
          body: m.body,
          at: m.created_at,
        }))
        .reverse();
    },
    async latestConversation(ownerId, channel) {
      const { data, error } = await db
        .from("assistant_conversations")
        .select("id")
        .eq("owner_id", ownerId)
        .eq("channel", channel)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(`conversation not read: ${error.message}`);
      return data?.id ?? null;
    },
    async recordToolCall(row) {
      const { error } = await db.from("assistant_tool_calls").insert({
        conversation_id: row.conversationId,
        message_id: row.messageId,
        owner_id: row.ownerId,
        tool: row.tool,
        permission: row.permission,
        arguments: asJson(row.arguments) ?? {},
        outcome: row.outcome,
        result: asJson(row.result),
        error: row.error,
        duration_ms: Math.max(0, Math.round(row.durationMs)),
      });
      if (error) throw new Error(`tool call not recorded: ${error.message}`);
    },
    async captureRequest(row) {
      const { data, error } = await db
        .from("assistant_requests")
        .insert({
          conversation_id: row.conversationId,
          message_id: row.messageId,
          owner_id: row.ownerId,
          asked: row.asked,
          summary: row.summary,
          noted_by: row.notedBy,
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(`request not noted: ${error?.message ?? "no row"}`);
      return data.id;
    },
  };
}
