// The tool registry: the only way the assistant can touch anything, and so
// the whole safety story. A tool is a name, a schema, a one-line description
// and a permission class. Two doors, both here:
//
// - runTool: what the model may ask for. A look-up runs. A reversible change
//   runs and is written into the ledger with how to take it back. A confirm
//   tool is only previewed and held. A never tool is refused with its reason.
// - runHeld: runs one held change, and is called only after he said yes.
//
// Every outcome is an audit row. A change gets a "started" row before it is
// attempted. No row, no result.
import { z } from "zod";
import { markReplaced } from "@/lib/owner/quotes";
import {
  NOTHING_TO_UNDO,
  UNDO,
  type HeldVerb,
  type Permission,
  type Stated,
} from "@/lib/assistant/contract";
import type { AssistantReads } from "./reads.server";
import type {
  AssistantStore,
  DoneAction,
  HeldAction,
  QuoteSend,
  KeptItem,
  KeptKind,
  SendOutcome,
  SendRecord,
} from "./store.server";
import type { ActWrites, CalendarWrites, CustomerSends, SendEnd } from "./writes.server";
import {
  replaceQuoteTool,
  sendMessageTool,
  sendQuoteAgainTool,
  sendQuoteTool,
} from "./tools/send.server";
import { callsTool, logCallTool } from "./tools/call.server";
import { standingTool } from "./tools/standing.server";
import { bookTool, cancelTool, moveTool } from "./tools/appointments.server";
import { blockTool } from "./tools/block.server";
import { calendarTool } from "./tools/calendar.server";
import { historyTool } from "./tools/customer.server";
import { finishJobTool } from "./tools/job.server";
import { draftTool, keptTool, noteTool, reminderTool } from "./tools/kept.server";
import { repliedTool, waitingTool } from "./tools/messages.server";
import { owedTool, takenTool } from "./tools/money.server";
import { NEVER_TOOLS } from "./tools/never.server";
import { priceTool } from "./tools/price.server";
import { unconfirmedTool } from "./tools/unconfirmed.server";

/** What every tool gets: the time, the look-up port, and what is kept for this owner. */
export type LookContext = {
  now: number;
  reads: AssistantReads;
  kept(kind: KeptKind): Promise<KeptItem[]>;
  /**
   * True the first time a suggestion is asked about for what currently lies
   * under it (`about` names exactly that: the ids, the count), and false ever
   * after until that changes. Asking uses it up: the assistant's own record,
   * nothing else. False when the record can't be read or kept, so a doubt is
   * never a repeat.
   */
  offerOnce(key: string, about: string): Promise<boolean>;
};
/** What a reversible change gets on top: the internal writes, and nothing that reaches a customer. */
export type ActContext = LookContext & {
  acts: ActWrites;
  keep(row: {
    kind: KeptKind;
    customerKey: string | null;
    customerName: string | null;
    body: string;
    dueAt: string | null;
  }): Promise<string>;
  setKeptRemoved(id: string, removed: boolean): Promise<void>;
};
/**
 * Sends as a confirmed tool sees them. Each call writes its own record before
 * anything leaves and its outcome after: a tool cannot send without one.
 */
export type RecordedSends = {
  text(m: Parameters<CustomerSends["text"]>[0] & { basis: SendRecord["basis"] }): Promise<SendEnd>;
  /** `detail`: each line with its price and its source, and any discount. Kept on the record. */
  quote(q: Parameters<CustomerSends["quote"]>[0] & { detail: unknown }): Promise<SendEnd>;
  /** A quote the customer already has, emailed once more. */
  again(q: Parameters<CustomerSends["again"]>[0]): Promise<SendEnd>;
  /** Somebody who was left out: written down so the record shows who was not messaged and why. */
  skipped(m: {
    kind: "text" | "quote";
    channel: "sms" | "email";
    name: string;
    recipient: string;
    body: string;
    outcome: "skipped" | "held";
    why: string;
  }): Promise<void>;
};
/** What a confirmed change gets: the calendar writes and the sends. Built only inside runHeld. */
export type ConfirmContext = LookContext & { calendar: CalendarWrites; sends: RecordedSends };

type Base<Args> = {
  name: string;
  /** One line. The model reads it to decide when to call the tool. */
  description: string;
  /** Checked before the tool runs; a call that fails it is refused and recorded. */
  schema: z.ZodType<Args, z.ZodTypeDef, unknown>;
  /** The same shape as JSON Schema, for the model. */
  parameters: Record<string, unknown>;
};
/** An act that changes nothing. */
export type LookTool<Args> = Base<Args> & {
  permission: "act";
  changes: false;
  run(args: Args, ctx: LookContext): Promise<unknown>;
};
export type Did<Undo> =
  | { done: true; summary: string; undo: Undo }
  /** Nothing was changed (nobody by that name, more than one match): the model is told why. */
  | { done: false; result: unknown };
/** An act that changes something, and so carries its own reversal. */
export type ActTool<Args, Undo> = Base<Args> & {
  permission: "act";
  changes: true;
  undoSchema: z.ZodType<Undo, z.ZodTypeDef, unknown>;
  run(args: Args, ctx: ActContext): Promise<Did<Undo>>;
  /** Takes it back. Returns the line he is shown. */
  reverse(undo: Undo, ctx: ActContext): Promise<string>;
};
/** May reach a customer. `preview` only looks; `execute` runs after his yes and at no other time. */
export type ConfirmTool<Args, Plan> = Base<Args> & {
  permission: "confirm";
  /** Said once under the question, in the app's words: what he should know before he says yes. */
  footer: string;
  /** What undo says about it afterwards, when it can never be taken back. */
  noUndo?: string;
  /** Finishes "Reply yes and …" when this is the only thing held: "it goes to their email". */
  closing?: string;
  /** What it does, so that its own verb answers its question: "book it" is a yes to a booking only. */
  verb?: HeldVerb;
  /** "quote": what is held is a whole quote, so the question links to a page that lays it out. */
  shows?: "quote";
  /**
   * A quote email. "new" writes a quote and emails it; "again" emails one the
   * customer already has. Checked against what has already gone (repeatOf)
   * before he is asked and again before it runs: one quote is one email.
   */
  quote?: "new" | "again";
  preview(
    args: Args,
    ctx: LookContext,
  ): Promise<{
    line: string;
    plan: Plan;
    words?: string;
    /** Figures on a quote that are his own and not his price list's. Checked before he is asked. */
    stated?: Stated[];
  }>;
  /**
   * Returns the line he is shown. A tool that may end with nothing done (a
   * send that was held back or failed) says so with `changed: false`, and then
   * nothing is written into the ledger of things done.
   */
  execute(plan: Plan, ctx: ConfirmContext): Promise<string | { line: string; changed: boolean }>;
};
/** Has no way to run at all: only the reason it is refused. */
export type NeverTool = Base<Record<string, never>> & { permission: "never"; reason: string };

/* eslint-disable @typescript-eslint/no-explicit-any -- each tool keeps its own argument type */
export type AnyTool = LookTool<any> | ActTool<any, any> | ConfirmTool<any, any> | NeverTool;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Every tool the assistant has. */
export const TOOLS: readonly AnyTool[] = [
  standingTool,
  calendarTool,
  unconfirmedTool,
  priceTool,
  waitingTool,
  repliedTool,
  owedTool,
  takenTool,
  historyTool,
  keptTool,
  noteTool,
  reminderTool,
  draftTool,
  logCallTool,
  callsTool,
  finishJobTool,
  blockTool,
  bookTool,
  moveTool,
  cancelTool,
  sendMessageTool,
  sendQuoteTool,
  sendQuoteAgainTool,
  replaceQuoteTool,
  ...NEVER_TOOLS,
];

/** The built-in undo, as the model sees it. It takes no arguments: what to undo comes from the ledger alone. */
export const UNDO_SPEC = {
  name: UNDO,
  description:
    "Take back what you last changed in this conversation. Takes nothing: it reads what was last done from the record.",
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
};

/** The audit row could not be written, so the result is withheld and the turn stops. */
export class AuditError extends Error {
  /** True when something may already have been changed and could not be put back. */
  changed: boolean;
  constructor(cause: unknown, changed = false) {
    super(`audit row not written: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "AuditError";
    this.changed = changed;
  }
}

export type ToolTurn = { conversationId: string; messageId: string | null; ownerId: string };
export type ToolPorts = {
  now: number;
  reads: AssistantReads;
  acts: ActWrites;
  calendar: CalendarWrites;
  /** Texts and quotes to customers. Reached only from runHeld, after his yes. */
  sends: CustomerSends;
};
export type ToolOutcome = {
  outcome: "ok" | "error" | "refused" | "held";
  /** What the model is told. For a failure, a plain reason and never a stack. */
  forModel: unknown;
  /** Lines saying what was changed, in the app's words. Empty when nothing was. */
  did: string[];
  /** Set when a confirm tool was previewed and is waiting for his yes. */
  held?: HeldAction;
  /** Set when a never tool was refused: the reason he is given. */
  never?: string;
};

/** JSONB changes object-key order. Plans are compared by content, never that order. */
const canonical = (value: unknown): string => {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => [k, sorted(x)]),
      );
    return v;
  };
  return JSON.stringify(sorted(value));
};

const reason = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300) || "It failed.";
const badArgs = (error: z.ZodError): string =>
  `The arguments were not valid: ${error.issues
    .map((i) => `${i.path.join(".") || "arguments"} ${i.message}`)
    .join("; ")
    .slice(0, 300)}`;

function contexts(turn: ToolTurn, ports: ToolPorts, store: AssistantStore) {
  const look: LookContext = {
    now: ports.now,
    reads: {
      ...ports.reads,
      // A quote a later one was sent in place of reads as replaced to every tool.
      // If that record can't be read the look-up fails: a replaced quote is never chased on a guess.
      async books() {
        const [books, pairs] = await Promise.all([ports.reads.books(), store.replacedQuotes()]);
        return {
          ...books,
          quotes: markReplaced(books.quotes, pairs),
          testQuotes: markReplaced(books.testQuotes, pairs),
        };
      },
    },
    kept: (kind) => store.kept(turn.ownerId, kind),
    async offerOnce(key, about) {
      try {
        const made = await store.kept(turn.ownerId, "offer");
        if (made.some((o) => o.customerKey === key && o.body === about)) return false;
        await store.keep({
          ownerId: turn.ownerId,
          conversationId: turn.conversationId,
          kind: "offer",
          customerKey: key,
          customerName: null,
          body: about,
          dueAt: null,
        });
        return true;
      } catch {
        return false;
      }
    },
  };
  const act: ActContext = {
    ...look,
    acts: ports.acts,
    keep: (row) =>
      store.keep({ ...row, ownerId: turn.ownerId, conversationId: turn.conversationId }),
    setKeptRemoved: (id, removed) => store.setKeptRemoved(id, turn.ownerId, removed),
  };
  return { look, act };
}

type Row = {
  tool: string;
  permission: Permission | "unknown";
  arguments: unknown;
  outcome: "ok" | "error" | "refused" | "started" | "held";
  result: unknown;
  error: string | null;
};

/**
 * Runs one tool call the model asked for and records it. Throws AuditError,
 * and only that, when the record could not be written.
 */
export async function runTool(
  name: string,
  rawArgs: unknown,
  turn: ToolTurn,
  ports: ToolPorts,
  store: AssistantStore,
  tools: readonly AnyTool[] = TOOLS,
  clock: () => number = Date.now,
): Promise<ToolOutcome> {
  const started = clock();
  const write = async (row: Row, changed = false) => {
    try {
      await store.recordToolCall({ ...turn, ...row, durationMs: clock() - started });
    } catch (e) {
      throw new AuditError(e, changed);
    }
  };
  const failed = (why: string) => ({ failed: true, why });
  const label = name.slice(0, 100);
  if (name === UNDO) return undoLast(turn, ports, store, tools, write);

  const tool = tools.find((t) => t.name === name);
  if (!tool) {
    const error = "There is no such tool.";
    await write({
      tool: label,
      permission: "unknown",
      arguments: rawArgs ?? {},
      outcome: "refused",
      result: null,
      error,
    });
    return { outcome: "refused", forModel: failed(error), did: [] };
  }
  const base = { tool: label, permission: tool.permission };
  if (tool.permission === "never") {
    await write({
      ...base,
      arguments: rawArgs ?? {},
      outcome: "refused",
      result: null,
      error: tool.reason,
    });
    return {
      outcome: "refused",
      forModel: { refused: true, never: true, why: tool.reason },
      did: [],
      never: tool.reason,
    };
  }
  const parsed = tool.schema.safeParse(rawArgs);
  if (!parsed.success) {
    const error = badArgs(parsed.error);
    await write({ ...base, arguments: rawArgs ?? {}, outcome: "refused", result: null, error });
    return { outcome: "refused", forModel: failed(error), did: [] };
  }
  const args: unknown = parsed.data;
  const { look, act } = contexts(turn, ports, store);

  if (tool.permission === "confirm") {
    // Looked at, never run: the calendar port is not even built here.
    try {
      const { line, plan, words, stated } = await tool.preview(parsed.data, look);
      const held: HeldAction = {
        tool: tool.name,
        arguments: args,
        line,
        plan,
        ...(words ? { words } : {}),
        ...(stated?.length ? { stated } : {}),
      };
      await write({ ...base, arguments: args, outcome: "held", result: { line }, error: null });
      return {
        outcome: "held",
        forModel: {
          held: true,
          line,
          note: "Not done. The app asks him once for everything held in this message. Do not ask him yourself and do not say it is done.",
        },
        did: [],
        held,
      };
    } catch (e) {
      if (e instanceof AuditError) throw e;
      const error = reason(e);
      await write({ ...base, arguments: args, outcome: "error", result: null, error });
      return { outcome: "error", forModel: failed(error), did: [] };
    }
  }

  if (!tool.changes) {
    try {
      const result = await tool.run(parsed.data, look);
      await write({ ...base, arguments: args, outcome: "ok", result, error: null });
      return { outcome: "ok", forModel: result, did: [] };
    } catch (e) {
      if (e instanceof AuditError) throw e;
      const error = reason(e);
      console.error(`[assistant] tool ${name} failed: ${error}`);
      await write({ ...base, arguments: args, outcome: "error", result: null, error });
      return { outcome: "error", forModel: failed(error), did: [] };
    }
  }

  // A reversible change. The record that it is about to happen comes first:
  // if that can't be written, nothing is attempted.
  await write({ ...base, arguments: args, outcome: "started", result: null, error: null });
  let out: Did<unknown>;
  try {
    out = await tool.run(parsed.data, act);
  } catch (e) {
    const error = reason(e);
    console.error(`[assistant] tool ${name} failed: ${error}`);
    await write({ ...base, arguments: args, outcome: "error", result: null, error });
    return { outcome: "error", forModel: failed(error), did: [] };
  }
  if (!out.done) {
    await write({ ...base, arguments: args, outcome: "ok", result: out.result, error: null });
    return { outcome: "ok", forModel: out.result, did: [] };
  }
  let actionId: string | null = null;
  try {
    actionId = await store.recordAction({
      ...turn,
      tool: tool.name,
      permission: "act",
      summary: out.summary,
      arguments: args,
      undo: out.undo,
    });
    await store.recordToolCall({
      ...turn,
      ...base,
      arguments: args,
      outcome: "ok",
      result: { done: out.summary },
      error: null,
      durationMs: clock() - started,
    });
  } catch (e) {
    // Done but not recorded: take it straight back, so nothing stands without a record.
    let back = false;
    try {
      await tool.reverse(out.undo, act);
      back = true;
      // If the reversal record survived but the audit failed, it must not
      // remain available to undo a second time after compensation.
      if (actionId)
        await store.recordUndone(
          {
            id: actionId,
            messageId: turn.messageId,
            tool: tool.name,
            permission: "act",
            summary: out.summary,
            undo: out.undo,
          },
          turn,
        );
    } catch (again) {
      console.error(`[assistant] ${name} could not be put back: ${reason(again)}`);
    }
    throw new AuditError(e, !back);
  }
  return { outcome: "ok", forModel: { done: true, changed: out.summary }, did: [out.summary] };
}

/**
 * Before a yes for several things runs any of them: does every one still read
 * as he was shown? Only looks. One yes is for the whole question, so if any
 * part has changed, no part is run.
 */
/** True when what was just held is, thing for thing, what an open question already asks about. */
const field = (plan: unknown, key: string): unknown =>
  plan && typeof plan === "object" ? (plan as Record<string, unknown>)[key] : undefined;
/**
 * The earlier email this held quote would repeat, or null. A new quote repeats
 * one that went to the same address with the same lines, prices, discount and
 * total; an "again" repeats any email of that same Wave quote. `rows` are
 * newest first, so the latest one is named.
 */
export function repeatOf(
  tool: AnyTool | undefined,
  plan: unknown,
  rows: readonly QuoteSend[],
): QuoteSend | null {
  if (tool?.permission !== "confirm" || !tool.quote) return null;
  if (tool.quote === "again") {
    const id = field(plan, "quoteId");
    if (typeof id !== "string" || !id) return null;
    return rows.find((r) => r.waveId === id || field(r.detail, "again") === id) ?? null;
  }
  return rows.find((r) => sameQuoteAgain(plan, r)) ?? null;
}
/**
 * True when an email on the record is this very quote: the same address, the
 * same lines, prices, discount and total, under the same name. The same lines
 * under another name is not this quote again: it is a second quote for what
 * may be the same person, which twinOf asks him about.
 */
export function sameQuoteAgain(plan: unknown, r: QuoteSend): boolean {
  const email = field(plan, "email");
  const name = field(plan, "name");
  if (typeof email !== "string") return false;
  return (
    r.basis === "owner_sent_quote" &&
    r.recipient.trim().toLowerCase() === email.trim().toLowerCase() &&
    (typeof name !== "string" ||
      r.recipientName.trim().toLowerCase() === name.trim().toLowerCase()) &&
    canonical(r.detail ?? null) === canonical(field(plan, "detail") ?? null)
  );
}

export function sameHeld(asked: readonly HeldAction[], held: readonly HeldAction[]): boolean {
  return (
    asked.length === held.length &&
    asked.every((a, i) => {
      const h = held[i];
      return (
        h !== undefined &&
        a.tool === h.tool &&
        a.line === h.line &&
        canonical(a.plan) === canonical(h.plan)
      );
    })
  );
}

export async function allAsShown(
  actions: readonly HeldAction[],
  turn: ToolTurn,
  ports: ToolPorts,
  store: AssistantStore,
  tools: readonly AnyTool[] = TOOLS,
): Promise<boolean> {
  const { look } = contexts(turn, ports, store);
  for (const action of actions) {
    const tool = tools.find((t) => t.name === action.tool);
    if (!tool || tool.permission !== "confirm") return false;
    const parsed = tool.schema.safeParse(action.arguments);
    if (!parsed.success) return false;
    try {
      const fresh = await tool.preview(parsed.data, look);
      if (fresh.line !== action.line || canonical(fresh.plan) !== canonical(action.plan))
        return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Runs one change he was asked about. Called only after his yes. The change
 * is previewed again first: if it no longer reads the same, it is not run.
 */
export async function runHeld(
  action: HeldAction,
  turn: ToolTurn,
  ports: ToolPorts,
  store: AssistantStore,
  tools: readonly AnyTool[] = TOOLS,
  clock: () => number = Date.now,
): Promise<{ ok: boolean; line: string }> {
  const started = clock();
  const tool = tools.find((t) => t.name === action.tool);
  const permission = tool?.permission ?? "unknown";
  const write = async (
    outcome: Row["outcome"],
    result: unknown,
    error: string | null,
    changed = false,
  ) => {
    try {
      await store.recordToolCall({
        ...turn,
        tool: action.tool.slice(0, 100),
        permission,
        arguments: action.arguments ?? {},
        outcome,
        result,
        error,
        durationMs: clock() - started,
      });
    } catch (e) {
      throw new AuditError(e, changed);
    }
  };
  const notDone = async (why: string) => {
    await write(tool ? "error" : "refused", null, why);
    return { ok: false, line: `Not done: ${action.line} ${why}` };
  };
  if (!tool || tool.permission !== "confirm")
    return notDone("That is not something that was held.");
  const parsed = tool.schema.safeParse(action.arguments);
  if (!parsed.success) return notDone("What was held could not be read.");
  await write("started", null, null);
  const { look } = contexts(turn, ports, store);
  let done: string;
  let changed = true;
  try {
    const fresh = await tool.preview(parsed.data, look);
    if (fresh.line !== action.line || canonical(fresh.plan) !== canonical(action.plan))
      return await notDone("It has changed since you were asked. Ask again.");
    const ran = await tool.execute(fresh.plan, {
      ...look,
      calendar: ports.calendar,
      sends: recordedSends(turn, ports.sends, store),
    });
    done = typeof ran === "string" ? ran : ran.line;
    changed = typeof ran === "string" ? true : ran.changed;
  } catch (e) {
    if (e instanceof AuditError) throw e;
    return notDone(reason(e));
  }
  // Nothing went: it is said, and recorded as a call, but it is not a thing done.
  if (!changed) {
    await write("ok", { notDone: done }, null);
    return { ok: false, line: done };
  }
  try {
    await store.recordAction({
      ...turn,
      tool: tool.name,
      permission: "confirm",
      summary: done,
      arguments: action.arguments,
      undo: null,
    });
  } catch (e) {
    throw new AuditError(e, true);
  }
  await write("ok", { done }, null, true);
  return { ok: true, line: done };
}

const END: Record<SendEnd["state"], SendOutcome> = {
  sent: "sent",
  held: "held",
  off: "off",
  failed: "failed",
  unsure: "unsure",
};

/**
 * Wraps the sends so every one is written down first and its outcome after.
 * No record, no send: if the row can't be written nothing leaves and the turn
 * stops. If the outcome can't be written the turn stops too, and says
 * something may have gone.
 */
function recordedSends(turn: ToolTurn, sends: CustomerSends, store: AssistantStore): RecordedSends {
  const run = async (
    row: Omit<SendRecord, keyof ToolTurn | "outcome" | "reason">,
    go: () => Promise<SendEnd>,
  ) => {
    let id: string;
    try {
      id = await store.startSend({ ...turn, ...row, outcome: "started", reason: null });
    } catch (e) {
      throw new AuditError(e);
    }
    let end: SendEnd;
    try {
      end = await go();
    } catch (e) {
      end = {
        state: "unsure",
        why: `it stopped part-way, so it may or may not have gone (${reason(e)})`,
      };
    }
    try {
      await store.finishSend(id, turn.ownerId, {
        outcome: END[end.state],
        reason: end.state === "sent" ? null : end.why,
        waveId: end.state === "sent" ? (end.waveId ?? null) : null,
      });
    } catch (e) {
      throw new AuditError(e, end.state === "sent" || end.state === "unsure");
    }
    return end;
  };
  return {
    text: (m) =>
      run(
        {
          kind: "text",
          channel: "sms",
          recipientName: m.name,
          recipient: m.phone,
          body: m.body,
          basis: m.basis,
        },
        () => sends.text(m),
      ),
    quote: (q) =>
      run(
        {
          kind: "quote",
          channel: "email",
          recipientName: q.name,
          recipient: q.email,
          body: q.summary,
          basis: "owner_sent_quote",
          detail: q.detail,
        },
        () => sends.quote(q),
      ),
    again: (q) =>
      run(
        {
          kind: "quote",
          channel: "email",
          recipientName: q.name,
          recipient: q.email,
          body: q.summary,
          basis: "owner_resent_quote",
          detail: { again: q.quoteId, number: q.number, totalCents: q.totalCents },
        },
        () => sends.again(q),
      ),
    async skipped(m) {
      try {
        await store.startSend({
          ...turn,
          kind: m.kind,
          channel: m.channel,
          recipientName: m.name,
          recipient: m.recipient,
          body: m.body,
          basis: null,
          outcome: m.outcome,
          reason: m.why,
        });
      } catch (e) {
        throw new AuditError(e);
      }
    },
  };
}

/** Takes back the changes of the last message that changed anything. Reads only the ledger. */
async function undoLast(
  turn: ToolTurn,
  ports: ToolPorts,
  store: AssistantStore,
  tools: readonly AnyTool[],
  write: (row: Row, changed?: boolean) => Promise<void>,
): Promise<ToolOutcome> {
  const base = { tool: UNDO, permission: "act" as const, arguments: {} };
  await write({ ...base, outcome: "started", result: null, error: null });
  let last: DoneAction[];
  try {
    last = await store.lastActions(turn.conversationId, turn.ownerId);
  } catch (e) {
    const error = reason(e);
    await write({ ...base, outcome: "error", result: null, error });
    return { outcome: "error", forModel: { failed: true, why: error }, did: [] };
  }
  if (last.length === 0) {
    const result = { undone: [], why: NOTHING_TO_UNDO };
    await write({ ...base, outcome: "ok", result, error: null });
    return { outcome: "ok", forModel: result, did: [] };
  }
  const { act } = contexts(turn, ports, store);
  const undone: string[] = [];
  const left: string[] = [];
  for (const action of last) {
    const tool = tools.find((t) => t.name === action.tool);
    // Only a reversible act the registry holds, with the undo it wrote itself.
    if (tool?.permission === "confirm" && tool.noUndo) {
      left.push(`${action.summary} ${tool.noUndo}`);
      continue;
    }
    if (action.permission !== "act" || !tool || tool.permission !== "act" || !tool.changes) {
      left.push(
        `${action.summary} That is not taken back from here. Ask for the change you want and you will be asked first.`,
      );
      continue;
    }
    const how = tool.undoSchema.safeParse(action.undo);
    if (!how.success) {
      left.push(`${action.summary} How to take that back could not be read, so it was left.`);
      continue;
    }
    // Claim before touching anything. A second simultaneous undo sees the
    // claim and never reverses the same action a second time.
    const claimed = await store.claimUndo(action.id, turn);
    if (!claimed) {
      left.push(`${action.summary} It is already being taken back or has been taken back.`);
      continue;
    }
    let line: string;
    try {
      line = await tool.reverse(how.data, act);
    } catch (e) {
      await store.releaseUndo(action.id, turn.ownerId);
      left.push(`${action.summary} It could not be taken back: ${reason(e)}`);
      continue;
    }
    try {
      await store.recordUndone(action, turn);
    } catch (e) {
      throw new AuditError(e, true);
    }
    undone.push(line);
  }
  const result = { undone, notUndone: left };
  await write({ ...base, outcome: "ok", result, error: null }, undone.length > 0);
  return { outcome: "ok", forModel: result, did: undone };
}

export const noArgs = z.object({});
