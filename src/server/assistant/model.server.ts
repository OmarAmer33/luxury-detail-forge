// The only file that talks to a model. The brain sees a ModelPort and nothing
// about which model answers, so the tests run with a scripted one.
import { streamResponse } from "@lovable.dev/ai-gateway";

export const ASSISTANT_MODEL = "openai/gpt-6.1-sol";

export type ModelItem =
  | { kind: "owner" | "assistant"; text: string }
  | { kind: "call"; id: string; name: string; arguments: string }
  | { kind: "result"; id: string; output: string };

export type ModelToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type ModelStep = {
  text: string;
  calls: { id: string; name: string; arguments: string }[];
};

export type ModelPort = (request: {
  instructions: string;
  items: ModelItem[];
  tools: ModelToolSpec[];
  /** Ties every step of one message together in the model request log. */
  runId: string;
}) => Promise<ModelStep>;

/** One step from the platform's own model access. Read to the end; no deadline of ours. */
export const gatewayModel: ModelPort = async ({ instructions, items, tools, runId }) => {
  const stream = await streamResponse(
    {
      model: ASSISTANT_MODEL,
      instructions,
      reasoning: { effort: "low" },
      parallel_tool_calls: true,
      tools: tools.map((t) => ({
        type: "function" as const,
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        strict: true,
      })),
      input: items.map((item) =>
        item.kind === "call"
          ? {
              type: "function_call" as const,
              call_id: item.id,
              name: item.name,
              arguments: item.arguments,
            }
          : item.kind === "result"
            ? { type: "function_call_output" as const, call_id: item.id, output: item.output }
            : {
                type: "message" as const,
                role: item.kind === "owner" ? ("user" as const) : ("assistant" as const),
                content: item.text,
              },
      ),
    },
    { runId },
  );
  const step: ModelStep = { text: "", calls: [] };
  let finished = false;
  for await (const event of stream) {
    if (event.type === "response.output_item.done") {
      const item = event.item;
      if (item.type === "function_call")
        step.calls.push({ id: item.call_id, name: item.name, arguments: item.arguments });
      else if (item.type === "message")
        for (const part of item.content) if (part.type === "output_text") step.text += part.text;
    } else if (event.type === "response.completed") finished = true;
    // A failed step is thrown by the stream itself; one that stops short never completes.
  }
  if (!finished) throw new Error("model step ended early");
  return step;
};
