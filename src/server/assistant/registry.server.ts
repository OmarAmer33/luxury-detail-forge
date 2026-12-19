// The tool registry: the only way the assistant can touch anything, and so
// the whole safety story. A tool is a name, a schema, a one-line description
// and a permission class. runTool is the single door: it checks the class,
// checks the arguments, times the call and writes the audit row for every
// outcome. No row, no result.
import type { z } from "zod";
import type { Permission } from "@/lib/assistant/contract";
import type { AssistantReads } from "./reads.server";
import type { AssistantStore } from "./store.server";
import { calendarTool } from "./tools/calendar.server";
import { priceTool } from "./tools/price.server";
import { unconfirmedTool } from "./tools/unconfirmed.server";

export type ToolContext = { now: number; reads: AssistantReads };

export type AssistantTool<Args> = {
  name: string;
  /** One line. The model reads it to decide when to call the tool. */
  description: string;
  permission: Permission;
  /** Checked before the tool runs; a call that fails it is refused and recorded. */
  schema: z.ZodType<Args, z.ZodTypeDef, unknown>;
  /** The same shape as JSON Schema, for the model. */
  parameters: Record<string, unknown>;
  run(args: Args, ctx: ToolContext): Promise<unknown>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each tool keeps its own argument type
export type AnyTool = AssistantTool<any>;

/** Every tool the assistant has. In this build each one is "read". */
export const TOOLS: readonly AnyTool[] = [calendarTool, unconfirmedTool, priceTool];

/** The classes that may actually run in this build. "confirm" and "never" tools are refused. */
export const RUNNABLE: readonly Permission[] = ["read"];

/** The audit row could not be written, so the result is withheld and the turn stops. */
export class AuditError extends Error {
  constructor(cause: unknown) {
    super(`audit row not written: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "AuditError";
  }
}

export type ToolTurn = { conversationId: string; messageId: string | null; ownerId: string };
export type ToolOutcome = {
  outcome: "ok" | "error" | "refused";
  /** What the model is told. For a failure, a plain reason and never a stack. */
  forModel: unknown;
};

const reason = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300) || "It failed.";

/**
 * Runs one tool call and records it. Throws AuditError, and only that, when
 * the record could not be written.
 */
export async function runTool(
  name: string,
  rawArgs: unknown,
  turn: ToolTurn,
  ctx: ToolContext,
  store: AssistantStore,
  tools: readonly AnyTool[] = TOOLS,
  clock: () => number = Date.now,
): Promise<ToolOutcome> {
  const started = clock();
  const tool = tools.find((t) => t.name === name);
  let outcome: ToolOutcome["outcome"];
  let result: unknown = null;
  let error: string | null = null;
  let args: unknown = rawArgs;

  if (!tool) {
    outcome = "refused";
    error = "There is no such tool.";
  } else if (!RUNNABLE.includes(tool.permission)) {
    outcome = "refused";
    error =
      tool.permission === "confirm"
        ? "This needs the owner to confirm it, and that is not built yet."
        : "This is never allowed.";
  } else {
    const parsed = tool.schema.safeParse(rawArgs);
    if (!parsed.success) {
      outcome = "refused";
      error = `The arguments were not valid: ${parsed.error.issues
        .map((i) => `${i.path.join(".") || "arguments"} ${i.message}`)
        .join("; ")
        .slice(0, 300)}`;
    } else {
      args = parsed.data;
      try {
        result = await tool.run(parsed.data, ctx);
        outcome = "ok";
      } catch (e) {
        outcome = "error";
        error = reason(e);
        console.error(`[assistant] tool ${name} failed: ${error}`);
      }
    }
  }

  try {
    await store.recordToolCall({
      ...turn,
      tool: name.slice(0, 100),
      permission: tool?.permission ?? "unknown",
      arguments: args ?? {},
      outcome,
      result,
      error,
      durationMs: clock() - started,
    });
  } catch (e) {
    throw new AuditError(e);
  }
  return { outcome, forModel: outcome === "ok" ? result : { failed: true, why: error } };
}
