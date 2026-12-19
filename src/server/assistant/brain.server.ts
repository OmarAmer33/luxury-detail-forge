// The assistant's brain. It knows nothing about how a message arrived: an
// adapter hands it an AssistantIncoming and delivers the AssistantReply.
//
// What holds here, in code and not only in the instructions:
// - every message in and out is saved; a reply that can't be saved isn't given
// - every tool call goes through runTool, which records it or stops the turn
// - a dollar amount no lookup returned for this message is never sent
// - a turn-down is never left as that: it is written down as a request
import {
  HISTORY_MESSAGES,
  MAX_STEPS,
  NOTED,
  NOT_NOTED,
  NO_ANSWER,
  NO_FIGURE,
  NO_RECORD,
  saysNoted,
  soundsLikeRefusal,
  ungroundedAmounts,
  type AssistantIncoming,
  type AssistantReply,
} from "@/lib/assistant/contract";
import { PASS_ON, assistantInstructions } from "@/lib/assistant/instructions";
import type { ModelItem, ModelPort, ModelToolSpec } from "./model.server";
import { AuditError, TOOLS, runTool, type AnyTool, type ToolTurn } from "./registry.server";
import type { AssistantReads } from "./reads.server";
import type { AssistantStore } from "./store.server";

export type BrainDeps = {
  model: ModelPort;
  store: AssistantStore;
  reads: AssistantReads;
  now?: () => number;
  tools?: readonly AnyTool[];
};

/** Not a registry tool: it touches nothing but the assistant's own request list. */
const PASS_ON_SPEC: ModelToolSpec = {
  name: PASS_ON,
  description:
    "Write down something he asked that you cannot do or answer with a tool, so it is passed on. Also for any question about the people who build and run this app.",
  parameters: {
    type: "object",
    properties: {
      what: { type: "string", description: "One plain line: what he wants." },
    },
    required: ["what"],
    additionalProperties: false,
  },
};

const text = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return '{"failed":true,"why":"The result could not be read."}';
  }
};

/** One message in, one reply out. Throws only when his message could not be saved at all. */
export async function assistantTurn(
  incoming: AssistantIncoming,
  deps: BrainDeps,
): Promise<AssistantReply> {
  const { store, model, reads } = deps;
  const tools = deps.tools ?? TOOLS;
  const now = (deps.now ?? Date.now)();
  const said = incoming.text.trim();

  const continues =
    incoming.conversationId !== null &&
    (await store.ownsConversation(incoming.conversationId, incoming.ownerId));
  const conversationId =
    continues && incoming.conversationId
      ? incoming.conversationId
      : await store.startConversation(incoming.ownerId, incoming.channel);
  const messageId = await store.saveMessage(conversationId, incoming.ownerId, "owner", said);
  const turn: ToolTurn = { conversationId, messageId, ownerId: incoming.ownerId };

  let noted = false;
  let lookups = 0;
  const note = async (summary: string | null, notedBy: "assistant" | "safety_net") => {
    if (noted) return true;
    try {
      await store.captureRequest({ ...turn, asked: said, summary, notedBy });
      noted = true;
    } catch (e) {
      console.error(`[assistant] request not noted: ${e instanceof Error ? e.message : e}`);
    }
    return noted;
  };

  /** The reply is saved before it is given. A reply with no record is not sent. */
  const finish = async (reply: string): Promise<AssistantReply> => {
    try {
      await store.saveMessage(conversationId, incoming.ownerId, "assistant", reply);
    } catch (e) {
      console.error(`[assistant] reply not saved: ${e instanceof Error ? e.message : e}`);
      return { conversationId, text: NO_RECORD, noted, lookups };
    }
    return { conversationId, text: reply, noted, lookups };
  };

  let reply = "";
  const results: string[] = [];
  try {
    const history = await store.history(conversationId, HISTORY_MESSAGES);
    const items: ModelItem[] = history.map((m) => ({ kind: m.role, text: m.body }));
    const specs: ModelToolSpec[] = [
      ...tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
      PASS_ON_SPEC,
    ];
    const instructions = assistantInstructions(now);
    let answered = false;
    for (let step = 0; step < MAX_STEPS && !answered; step++) {
      const out = await model({ instructions, items, tools: specs, runId: messageId });
      if (out.calls.length === 0) {
        reply = out.text.trim();
        answered = true;
        break;
      }
      for (const call of out.calls) {
        let args: unknown;
        try {
          args = call.arguments.trim() ? JSON.parse(call.arguments) : {};
        } catch {
          args = { unreadable: call.arguments.slice(0, 500) };
        }
        let output: unknown;
        if (call.name === PASS_ON) {
          const what =
            args &&
            typeof args === "object" &&
            typeof (args as { what?: unknown }).what === "string"
              ? (args as { what: string }).what.slice(0, 500)
              : null;
          output = (await note(what, "assistant"))
            ? { noted: true }
            : {
                noted: false,
                why: "It could not be written down. Tell him to ask again in a minute.",
              };
        } else {
          lookups++;
          const done = await runTool(call.name, args, turn, { now, reads }, store, tools);
          output = done.forModel;
        }
        const asText = text(output);
        results.push(asText);
        items.push({ kind: "call", id: call.id, name: call.name, arguments: call.arguments });
        items.push({ kind: "result", id: call.id, output: asText });
      }
    }
    if (!answered) reply = "";
  } catch (e) {
    if (e instanceof AuditError) {
      console.error(`[assistant] ${e.message}`);
      return finish(NO_RECORD);
    }
    console.error(`[assistant] turn failed: ${e instanceof Error ? e.message : String(e)}`);
    return finish(NO_ANSWER);
  }

  // No answer at all (or it kept asking for lookups): it is noted, not dropped.
  if (!reply) return finish((await note(null, "safety_net")) ? NOTED : NOT_NOTED);

  // A figure no lookup returned for this message is never sent. The draft is
  // kept in the audit so the miss can be seen from outside.
  const loose = ungroundedAmounts(reply, results);
  if (loose.length) {
    try {
      await store.recordToolCall({
        ...turn,
        tool: "reply_check",
        permission: "unknown",
        arguments: { draft: reply },
        outcome: "refused",
        result: null,
        error: `Amounts no lookup returned: ${loose.join(", ")}`,
        durationMs: 0,
      });
    } catch (e) {
      console.error(`[assistant] ${new AuditError(e).message}`);
      return finish(NO_RECORD);
    }
    return finish(NO_FIGURE);
  }

  // Never "I can't" and nothing more: if it turned him down without noting it, the code notes it.
  if (!noted && soundsLikeRefusal(reply)) {
    const ok = await note(null, "safety_net");
    return finish(`${reply}\n\n${ok ? NOTED : NOT_NOTED}`);
  }
  if (noted && !saysNoted(reply)) return finish(`${reply}\n\n${NOTED}`);
  return finish(reply);
}
