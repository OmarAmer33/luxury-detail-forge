// The only place the assistant writes its own records: the conversation, its
// messages, the audit of tool calls, the requests it could not do, the ledger
// of what it changed, the questions it asked him, and the things it keeps for
// him. Insert and read only, with one exception: a kept item can be marked
// removed or put back (tests/assistant-fence.test.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { Permission, Stated } from "@/lib/assistant/contract";
import type { Twin } from "@/lib/assistant/quote-twin";

export type StoredMessage = { id: string; role: "owner" | "assistant"; body: string; at: string };

export type ToolCallRecord = {
  conversationId: string;
  messageId: string | null;
  ownerId: string;
  tool: string;
  permission: Permission | "unknown";
  arguments: unknown;
  outcome: "ok" | "error" | "refused" | "started" | "held";
  result: unknown;
  error: string | null;
  durationMs: number;
};

/** One change the assistant made, and how to take it back. `undo` null: it cannot be undone from here. */
export type DoneAction = {
  id: string;
  messageId: string | null;
  tool: string;
  permission: "act" | "confirm";
  summary: string;
  undo: unknown;
};
export type ActionRecord = {
  conversationId: string;
  messageId: string | null;
  ownerId: string;
  tool: string;
  permission: "act" | "confirm";
  summary: string;
  arguments: unknown;
  undo: unknown;
};
/** One change he was asked to confirm: the tool, its arguments, and the line he was shown. */
export type HeldAction = {
  tool: string;
  arguments: unknown;
  line: string;
  plan: unknown;
  /** Words he gave for a customer, checked for figures before he is asked. Not part of what is compared. */
  words?: string;
  /** Figures of his own on a quote, checked before he is asked. Not part of what is compared. */
  stated?: Stated[];
  /**
   * Set on a quote that looks like a second one for the same person: the
   * earlier quote he was told about. A question holding one is answered only
   * by "send it anyway" in so many words, never by a bare yes. Not part of
   * what is compared.
   */
  twin?: Twin;
};
export type OpenQuestion = { id: string; askedAt: string; actions: HeldAction[] };

/**
 * "call": a phone call he answered, in his words, kept against a person.
 * "offer": a suggestion already made to him, so it is not made twice.
 */
export type KeptKind = "note" | "reminder" | "draft" | "call" | "offer";
export type KeptItem = {
  id: string;
  kind: KeptKind;
  customerKey: string | null;
  customerName: string | null;
  body: string;
  dueAt: string | null;
  createdAt: string;
};
export type KeptRecord = {
  ownerId: string;
  conversationId: string | null;
  kind: KeptKind;
  customerKey: string | null;
  customerName: string | null;
  body: string;
  dueAt: string | null;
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
/** One text or quote, written down before it is attempted. */
export type SendRecord = {
  conversationId: string;
  messageId: string | null;
  ownerId: string;
  kind: "text" | "quote";
  channel: "sms" | "email";
  recipientName: string;
  /** The phone number or the email address. */
  recipient: string;
  /** The exact words, or the quote's lines and total. */
  body: string;
  /** What the send is permitted under. Null when it was skipped for having none. */
  basis: "open_quote" | "website_booking" | "owner_sent_quote" | "owner_resent_quote" | null;
  /** For a quote: each line with its price and where the price came from, and any discount. */
  detail?: unknown;
  /** "started" for one about to be attempted; anything else is final from the start. */
  outcome: SendOutcome | "started";
  reason: string | null;
};
/** One quote email on the record, as far as a repeat needs it. */
export type QuoteSend = {
  at: string;
  outcome: "sent" | "unsure" | "started";
  recipient: string;
  recipientName: string;
  basis: SendRecord["basis"];
  detail: unknown;
  waveId: string | null;
};
export type SendOutcome = "sent" | "held" | "off" | "skipped" | "failed" | "unsure";

export type AssistantStore = {
  /** Writes a send down. Returns the row's id. */
  startSend(row: SendRecord): Promise<string>;
  /** How a started send ended. */
  finishSend(
    id: string,
    ownerId: string,
    end: { outcome: SendOutcome; reason: string | null; waveId?: string | null },
  ): Promise<void>;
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
  /** Writes down a change that was made. Returns the row's id. */
  recordAction(row: ActionRecord): Promise<string>;
  /** Writes down that a change was taken back. Fails if it was already taken back. */
  claimUndo(actionId: string, turn: { conversationId: string; ownerId: string }): Promise<boolean>;
  releaseUndo(actionId: string, ownerId: string): Promise<void>;
  recordUndone(
    action: DoneAction,
    turn: { conversationId: string; messageId: string | null; ownerId: string },
  ): Promise<void>;
  /**
   * The changes made by the most recent message that changed anything in this
   * conversation, for this owner, that have not been taken back. Newest first.
   */
  lastActions(conversationId: string, ownerId: string): Promise<DoneAction[]>;
  /** Asks him once for everything held in one message. Returns the question's id. */
  ask(row: {
    conversationId: string;
    messageId: string | null;
    ownerId: string;
    actions: HeldAction[];
  }): Promise<string>;
  /** One question by its id, with how it was answered, for showing what was held. Null when it is not his. */
  question(
    questionId: string,
    ownerId: string,
  ): Promise<(OpenQuestion & { answer: "yes" | "no" | "dropped" | null }) | null>;
  /**
   * Quotes a later quote was sent in place of: the earlier quote's Wave id and
   * the later one's. For the whole shop, not one login: the books are shared.
   */
  replacedQuotes(): Promise<{ oldId: string; newId: string }[]>;
  /**
   * Every quote email from here since the given moment that went, may have
   * gone or is going right now, for the whole shop, newest first: what a
   * second send of the same quote is checked against. Throws when unreadable.
   */
  quoteSends(since: string): Promise<QuoteSend[]>;
  /** The newest question in this conversation for this owner, if nobody has answered it. */
  openQuestion(conversationId: string, ownerId: string): Promise<OpenQuestion | null>;
  /** Records his answer. Fails if the question already has one, so a yes is used once. */
  answer(
    questionId: string,
    kind: "yes" | "no" | "dropped",
    turn: { conversationId: string; messageId: string | null; ownerId: string },
  ): Promise<void>;
  keep(row: KeptRecord): Promise<string>;
  /** Marks a kept item removed, or puts it back. Only his own. */
  setKeptRemoved(id: string, ownerId: string, removed: boolean): Promise<void>;
  kept(ownerId: string, kind: KeptKind): Promise<KeptItem[]>;
};

type Json = Database["public"]["Tables"]["assistant_tool_calls"]["Insert"]["result"];
/** Anything a tool hands back, made safe to keep as JSON. */
const asJson = (value: unknown): Json =>
  value === undefined || value === null ? null : (JSON.parse(JSON.stringify(value)) as Json);

export function dbStore(db: SupabaseClient<Database>, checkedOwnerId: string): AssistantStore {
  const own = (ownerId: string) => {
    if (ownerId !== checkedOwnerId) throw new Error("Wrong owner for these records.");
  };
  return {
    async startConversation(ownerId, channel) {
      own(ownerId);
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
      own(ownerId);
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
      own(ownerId);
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
        .eq("owner_id", checkedOwnerId)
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
      own(ownerId);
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
    async startSend(row) {
      own(row.ownerId);
      const { data, error } = await db
        .from("assistant_sends")
        .insert({
          conversation_id: row.conversationId,
          message_id: row.messageId,
          owner_id: row.ownerId,
          kind: row.kind,
          channel: row.channel,
          recipient_name: row.recipientName,
          recipient: row.recipient,
          body: row.body,
          basis: row.basis,
          detail: asJson(row.detail),
          outcome: row.outcome,
          reason: row.reason,
          finished_at: row.outcome === "started" ? null : new Date().toISOString(),
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(`send not recorded: ${error?.message ?? "no row"}`);
      return data.id;
    },
    async finishSend(id, ownerId, end) {
      own(ownerId);
      const { data, error } = await db
        .from("assistant_sends")
        .update({
          outcome: end.outcome,
          reason: end.reason,
          wave_id: end.waveId ?? null,
          finished_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("owner_id", ownerId)
        .eq("outcome", "started")
        .select("id");
      if (error || data?.length !== 1)
        throw new Error(`send outcome not recorded: ${error?.message ?? "no row"}`);
    },
    async recordToolCall(row) {
      own(row.ownerId);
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
    async recordAction(row) {
      own(row.ownerId);
      const { data, error } = await db
        .from("assistant_actions")
        .insert({
          conversation_id: row.conversationId,
          message_id: row.messageId,
          owner_id: row.ownerId,
          kind: "done",
          tool: row.tool,
          permission: row.permission,
          summary: row.summary,
          arguments: asJson(row.arguments) ?? {},
          undo: asJson(row.undo),
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(`change not recorded: ${error?.message ?? "no row"}`);
      return data.id;
    },
    async claimUndo(actionId, turn) {
      own(turn.ownerId);
      const { error } = await db.from("assistant_undo_claims").insert({
        action_id: actionId,
        owner_id: turn.ownerId,
        conversation_id: turn.conversationId,
      });
      if (error?.code === "23505") return false;
      if (error) throw new Error(`undo not claimed: ${error.message}`);
      return true;
    },
    async releaseUndo(actionId, ownerId) {
      own(ownerId);
      const { error } = await db
        .from("assistant_undo_claims")
        .delete()
        .eq("action_id", actionId)
        .eq("owner_id", ownerId);
      if (error) throw new Error(`undo claim not released: ${error.message}`);
    },
    async recordUndone(action, turn) {
      own(turn.ownerId);
      const { error } = await db.from("assistant_actions").insert({
        conversation_id: turn.conversationId,
        message_id: turn.messageId,
        owner_id: turn.ownerId,
        kind: "undone",
        tool: action.tool,
        permission: action.permission,
        summary: action.summary,
        reverses: action.id,
      });
      if (error) throw new Error(`undo not recorded: ${error.message}`);
    },
    async lastActions(conversationId, ownerId) {
      own(ownerId);
      const { data, error } = await db
        .from("assistant_actions")
        .select("id, message_id, kind, tool, permission, summary, undo, reverses, created_at")
        .eq("conversation_id", conversationId)
        .eq("owner_id", ownerId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(200);
      if (error) throw new Error(`changes not read: ${error.message}`);
      const rows = data ?? [];
      const takenBack = new Set(rows.map((r) => r.reverses).filter(Boolean));
      const left = rows.filter((r) => r.kind === "done" && !takenBack.has(r.id));
      const first = left[0];
      if (!first) return [];
      return left
        .filter((r) => r.message_id === first.message_id)
        .map((r) => ({
          id: r.id,
          messageId: r.message_id,
          tool: r.tool,
          permission: r.permission === "confirm" ? ("confirm" as const) : ("act" as const),
          summary: r.summary,
          undo: r.undo,
        }));
    },
    async ask(row) {
      own(row.ownerId);
      const { data, error } = await db
        .from("assistant_confirmations")
        .insert({
          conversation_id: row.conversationId,
          message_id: row.messageId,
          owner_id: row.ownerId,
          kind: "asked",
          actions: asJson(row.actions) ?? [],
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(`question not recorded: ${error?.message ?? "no row"}`);
      return data.id;
    },
    async openQuestion(conversationId, ownerId) {
      own(ownerId);
      const { data, error } = await db
        .from("assistant_confirmations")
        .select("id, kind, actions, answers, created_at")
        .eq("conversation_id", conversationId)
        .eq("owner_id", ownerId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(20);
      if (error) throw new Error(`question not read: ${error.message}`);
      const rows = data ?? [];
      const asked = rows.find((r) => r.kind === "asked");
      if (!asked || rows.some((r) => r.answers === asked.id)) return null;
      return {
        id: asked.id,
        askedAt: asked.created_at,
        actions: Array.isArray(asked.actions) ? (asked.actions as unknown as HeldAction[]) : [],
      };
    },
    async question(questionId, ownerId) {
      own(ownerId);
      const { data, error } = await db
        .from("assistant_confirmations")
        .select("id, kind, actions, answers, created_at")
        .eq("owner_id", ownerId)
        .or(`id.eq.${questionId},answers.eq.${questionId}`)
        .limit(5);
      if (error) throw new Error(`question not read: ${error.message}`);
      const rows = data ?? [];
      const asked = rows.find((r) => r.id === questionId && r.kind === "asked");
      if (!asked) return null;
      const kind = rows.find((r) => r.answers === questionId)?.kind;
      return {
        id: asked.id,
        askedAt: asked.created_at,
        actions: Array.isArray(asked.actions) ? (asked.actions as unknown as HeldAction[]) : [],
        answer: kind === "yes" || kind === "no" || kind === "dropped" ? kind : null,
      };
    },
    async quoteSends(since) {
      const { data, error } = await db
        .from("assistant_sends")
        .select("created_at, outcome, recipient, recipient_name, basis, detail, wave_id")
        .eq("kind", "quote")
        .in("outcome", ["sent", "unsure", "started"])
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw new Error(`quote sends not read: ${error.message}`);
      return (data ?? []).map(
        (r: {
          created_at: string;
          outcome: string;
          recipient: string;
          recipient_name: string;
          basis: string | null;
          detail: unknown;
          wave_id: string | null;
        }): QuoteSend => ({
          at: r.created_at,
          outcome: r.outcome as QuoteSend["outcome"],
          recipient: r.recipient,
          recipientName: r.recipient_name,
          basis: r.basis as QuoteSend["basis"],
          detail: r.detail,
          waveId: r.wave_id,
        }),
      );
    },
    async replacedQuotes() {
      const pairs: { oldId: string; newId: string }[] = [];
      let offset = 0;
      for (;;) {
        const { data, error } = await db
          .from("assistant_sends")
          .select("wave_id, detail")
          .eq("kind", "quote")
          .eq("outcome", "sent")
          .not("wave_id", "is", null)
          .not("detail->replaces", "is", null)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + 199);
        if (error) throw new Error(`replaced quotes not read: ${error.message}`);
        if (!data?.length) break;
        for (const r of data) {
          const old = (r.detail as { replaces?: { id?: unknown } } | null)?.replaces?.id;
          if (typeof old === "string" && r.wave_id) pairs.push({ oldId: old, newId: r.wave_id });
        }
        offset += data.length;
      }
      return pairs;
    },
    async answer(questionId, kind, turn) {
      own(turn.ownerId);
      const { error } = await db.from("assistant_confirmations").insert({
        conversation_id: turn.conversationId,
        message_id: turn.messageId,
        owner_id: turn.ownerId,
        kind,
        answers: questionId,
      });
      if (error) throw new Error(`answer not recorded: ${error.message}`);
    },
    async keep(row) {
      own(row.ownerId);
      const { data, error } = await db
        .from("assistant_kept")
        .insert({
          owner_id: row.ownerId,
          conversation_id: row.conversationId,
          kind: row.kind,
          customer_key: row.customerKey,
          customer_name: row.customerName,
          body: row.body,
          due_at: row.dueAt,
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(`not kept: ${error?.message ?? "no row"}`);
      return data.id;
    },
    async setKeptRemoved(id, ownerId, removed) {
      own(ownerId);
      const { data, error } = await db
        .from("assistant_kept")
        .update({ removed_at: removed ? new Date().toISOString() : null })
        .eq("id", id)
        .eq("owner_id", ownerId)
        .select("id");
      if (error || !data?.length)
        throw new Error(`kept item not changed: ${error?.message ?? "not found"}`);
    },
    async kept(ownerId, kind) {
      own(ownerId);
      const { data, error } = await db
        .from("assistant_kept")
        .select("id, kind, customer_key, customer_name, body, due_at, created_at")
        .eq("owner_id", ownerId)
        .eq("kind", kind)
        .is("removed_at", null)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw new Error(`kept items not read: ${error.message}`);
      return (data ?? []).map((k) => ({
        id: k.id,
        kind,
        customerKey: k.customer_key,
        customerName: k.customer_name,
        body: k.body,
        dueAt: k.due_at,
        createdAt: k.created_at,
      }));
    },
    async captureRequest(row) {
      own(row.ownerId);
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
