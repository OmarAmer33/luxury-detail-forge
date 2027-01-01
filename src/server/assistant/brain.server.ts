// The assistant's brain. It knows nothing about how a message arrived: an
// adapter hands it an AssistantIncoming and delivers the AssistantReply.
//
// What holds here, in code and not only in the instructions:
// - every message in and out is saved; a reply that can't be saved isn't given
// - every tool call goes through the registry, which records it or stops the turn
// - a change that may reach a customer is never run because the model asked:
//   it is held, he is asked once for everything held in the message, in the
//   app's words, and only his plain yes to that question runs it
// - a reply to a question that is neither a yes nor a no never gets the same
//   thing built and asked again: the question stays open and he is asked which
// - one quote is one email: a quote that has already gone is never sent again
//   on a bare "send" or "yes"; only his asking for it again in so many words
//   starts a second one, and that is asked about like any other send
// - one job is one quote: a quote that looks like a second one for the same
//   person (the same address in the last day, or the same total to the same
//   name or number) is not sent on a yes; he is told what already went, and
//   only "send it anyway" in so many words sends it
// - when he says he has dealt with something himself ("I booked it") and the
//   calendar still has it unconfirmed, he is told what the calendar shows, in
//   the app's words; the model is never left to take his word for it
// - what was changed is said in the app's words, not the model's
// - a dollar amount no lookup returned for this message is never sent
// - a turn-down is never left as that: it is written down as a request
import {
  CANT_CHECK_RECENT,
  CANT_CHECK_SENT,
  anywayWaiting,
  askAnyway,
  twinSinceAsked,
  CHANGED_SINCE_ASKED,
  REPEAT_WINDOW_MS,
  alreadyWent,
  asksAgain,
  bareGoAhead,
  CONFIRM_FRESH_MS,
  FIGURE_IN_TEXT,
  FIGURE_NOT_HIS,
  NOT_READ_BACK,
  statedProblem,
  NOTHING_SENT,
  claimsSent,
  HISTORY_MESSAGES,
  LEFT_AS_WAS,
  MAX_STEPS,
  NOTED,
  NOT_NOTED,
  NO_ANSWER,
  NO_FIGURE,
  NO_RECORD,
  NO_RECORD_CHANGED,
  STALE_YES,
  QUOTE_VIEW,
  answerTo,
  askOnce,
  isQuestion,
  quoteViewPath,
  stillWaiting,
  saysNoted,
  stoppedAfter,
  soundsLikeRefusal,
  ungroundedAmounts,
  type AssistantIncoming,
  type AssistantReply,
} from "@/lib/assistant/contract";
import { PASS_ON, assistantInstructions } from "@/lib/assistant/instructions";
import {
  CANT_CHECK_CALENDAR,
  agreesItsHandled,
  namesWhole,
  recordShows,
  saysHandled,
  stillOpenFor,
} from "@/lib/assistant/handled";
import {
  earlierQuotes,
  phoneCouldMatch,
  phonesFor,
  twinOf,
  type EarlierQuote,
  type Twin,
} from "@/lib/assistant/quote-twin";
import { whenText } from "./tools/when";
import type { ModelItem, ModelPort, ModelToolSpec } from "./model.server";
import {
  AuditError,
  TOOLS,
  UNDO_SPEC,
  allAsShown,
  runHeld,
  sameHeld,
  repeatOf,
  sameQuoteAgain,
  runTool,
  type AnyTool,
  type ToolPorts,
  type ToolTurn,
} from "./registry.server";
import type { AssistantReads } from "./reads.server";
import type { AssistantStore, HeldAction, OpenQuestion, QuoteSend } from "./store.server";
import type { ActWrites, CalendarWrites, CustomerSends } from "./writes.server";

export type BrainDeps = {
  model: ModelPort;
  store: AssistantStore;
  reads: AssistantReads;
  /** Reversible changes that reach no customer. */
  acts: ActWrites;
  /** Changes to a customer's appointment. Used only after his yes. */
  calendar: CalendarWrites;
  /** Texts and quotes to customers. Used only after his yes. */
  sends: CustomerSends;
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

/** After this long a send still marked as started is taken as unfinished, not as going out. */
const STALE_START_MS = 5 * 60 * 1000;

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

  const ports: ToolPorts = {
    now,
    reads,
    acts: deps.acts,
    calendar: deps.calendar,
    sends: deps.sends,
  };
  let noted = false;
  let lookups = 0;
  let asked = false;
  /** What was changed for this message, in the app's own words. */
  const did: string[] = [];
  const held: HeldAction[] = [];
  const neverReasons: string[] = [];
  const seenChanges = new Set<string>();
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
      return {
        conversationId,
        text: did.length ? NO_RECORD_CHANGED : NO_RECORD,
        noted,
        lookups,
        changes: did.length,
        asked: false,
      };
    }
    return { conversationId, text: reply, noted, lookups, changes: did.length, asked };
  };
  /** The model's words, then what was changed, in the app's words. */
  /** What the calendar shows against his saying he dealt with it; said after anything else. */
  let record: string | null = null;
  const withDid = (words: string) => [words, ...did, record].filter(Boolean).join("\n\n");

  /** Quote emails on the record, read once a turn and only when a quote is held. Throws when unreadable. */
  let quoteSends: Promise<QuoteSend[]> | null = null;
  const sentQuotes = () =>
    (quoteSends ??= store.quoteSends(new Date(now - 35 * 24 * 60 * 60 * 1000).toISOString()));
  const planText = (plan: unknown, key: string): string => {
    const v = plan && typeof plan === "object" ? (plan as Record<string, unknown>)[key] : null;
    return typeof v === "string" ? v : "";
  };
  /**
   * The line said in place of a second email of a quote that has gone, or
   * null when this is not one. `since`: only emails after that moment count
   * (a question he is answering was asked before them); otherwise a rebuilt
   * copy is refused for a day after it went, and an "again" he did not ask
   * for in so many words is refused the same way, or whenever his whole
   * message was a bare go-ahead.
   */
  const repeatLine = async (h: HeldAction, since: number | null): Promise<string | null> => {
    const tool = tools.find((t) => t.name === h.tool);
    if (tool?.permission !== "confirm" || !tool.quote) return null;
    const earlier = repeatOf(tool, h.plan, await sentQuotes());
    const age = earlier ? now - Date.parse(earlier.at) : null;
    // A send left "started" for minutes did not finish being recorded: whether it went is not known.
    const state: QuoteSend["outcome"] =
      earlier?.outcome === "started" && (age ?? 0) > STALE_START_MS
        ? "unsure"
        : (earlier?.outcome ?? "sent");
    const line = () =>
      alreadyWent({
        name: planText(h.plan, "name") || earlier?.recipientName || "the customer",
        email: planText(h.plan, "email") || earlier?.recipient || "their address",
        agoMs: age,
        state,
      });
    if (since !== null) return earlier && Date.parse(earlier.at) >= since ? line() : null;
    const recent = age !== null && age <= REPEAT_WINDOW_MS;
    // Asked for again in so many words: only one going out this minute is refused.
    // A quote that went for certain is emailed again by the "again" tool, never rebuilt;
    // one that may not have gone can be built again, and is asked about first.
    if (asksAgain(said)) {
      if (!earlier || state === "started") return earlier ? line() : null;
      return tool.quote === "new" && state === "sent" && recent ? line() : null;
    }
    if (tool.quote === "new") return earlier && (recent || bareGoAhead(said)) ? line() : null;
    return recent || bareGoAhead(said) ? line() : null;
  };
  /** What took the place of a send this message, in the app's words. */
  const repeats: string[] = [];

  /** His quotes in Wave, read once a turn and only when a new quote is held. Throws when unreadable. */
  let wave: ReturnType<AssistantReads["books"]> | null = null;
  /**
   * The recent quote a held new quote is probably a second copy of, or null:
   * one emailed to the same address in the last day, or one for the same total
   * to the same person by name or by number. Looks at the shop's own record of
   * quote emails and at the quotes Wave shows as sent. An email that is this
   * very quote is repeatLine's to judge and is left out here, and so is the
   * quote this one says it replaces. `since`: only quotes emailed from then on
   * count. Throws when either record can't be read: then nothing is sent.
   */
  const twinFor = async (
    h: HeldAction,
    since: number | null,
    /** New quotes already held in this same message: two for one person in one request are twins too. */
    beside: readonly HeldAction[] = [],
  ): Promise<Twin | null> => {
    const tool = tools.find((t) => t.name === h.tool);
    if (tool?.permission !== "confirm" || tool.quote !== "new") return null;
    const plan = (h.plan && typeof h.plan === "object" ? h.plan : {}) as Record<string, unknown>;
    const total = plan["totalCents"];
    const q = { name: planText(plan, "name"), email: planText(plan, "email") };
    if (!q.email || typeof total !== "number") return null;
    const [books, sends] = await Promise.all([(wave ??= reads.books()), sentQuotes()]);
    const own = sends.filter((r) => sameQuoteAgain(plan, r));
    const skip = new Set<string>(own.flatMap((r) => (r.waveId ? [r.waveId] : [])));
    const replaced = planText(plan["replaces"], "id");
    if (replaced) skip.add(replaced);
    const here = beside.flatMap((b): EarlierQuote[] => {
      const bt = tools.find((t) => t.name === b.tool);
      const bp = (b.plan && typeof b.plan === "object" ? b.plan : {}) as Record<string, unknown>;
      const cents = bp["totalCents"];
      if (bt?.permission !== "confirm" || bt.quote !== "new" || typeof cents !== "number")
        return [];
      return [
        {
          id: null,
          number: null,
          names: [planText(bp, "name")],
          email: planText(bp, "email"),
          phone: null,
          totalCents: cents,
          at: now,
          state: "here",
        },
      ];
    });
    const earlier = [
      ...here,
      ...earlierQuotes(
        [...books.quotes, ...books.testQuotes].filter((b) => !skip.has(b.id)),
        sends.filter((r) => !own.includes(r) && !(r.waveId && skip.has(r.waveId))),
        now,
        STALE_START_MS,
      ),
    ];
    const check = { ...q, totalCents: total };
    const twin = twinOf(check, earlier, now, since);
    if (twin || !phoneCouldMatch(check, earlier, now, since)) return twin;
    // Only a phone number could still decide it, so the customers are read now and not before.
    const phones = phonesFor(q, await reads.waveCustomers());
    return twinOf({ ...check, phones }, earlier, now, since);
  };

  // A question waiting for his answer comes before anything else, and the
  // model has no part in it: only his own plain yes runs what was held.
  let open: OpenQuestion | null = null;
  try {
    open = continues ? await store.openQuestion(conversationId, incoming.ownerId) : null;
  } catch (e) {
    console.error(`[assistant] question not read: ${e instanceof Error ? e.message : e}`);
    return finish(NO_ANSWER);
  }
  /**
   * A question still open while a reply that was not an answer is read as a
   * new request. It is closed once that request turns out to be something
   * else; if it is the very same thing again, it stays as it was asked.
   */
  let waiting: OpenQuestion | null = null;
  /** What to reply to the open question, said again in short. */
  const askedAgain = (q: OpenQuestion) => {
    if (q.actions.some((a) => a.twin)) return anywayWaiting(false);
    const first = tools.find((t) => t.name === q.actions[0]?.tool);
    return stillWaiting(
      first?.permission === "confirm" ? first.closing : undefined,
      q.actions.length,
    );
  };
  /** Closes the open question a new request has taken the place of. */
  const letGo = async (): Promise<boolean> => {
    if (!waiting) return true;
    const q = waiting;
    waiting = null;
    try {
      await store.answer(q.id, "dropped", turn);
      return true;
    } catch (e) {
      console.error(`[assistant] answer not recorded: ${e instanceof Error ? e.message : e}`);
      return false;
    }
  };
  if (open) {
    const fresh = now - Date.parse(open.askedAt) <= CONFIRM_FRESH_MS;
    // His own words, read by code: the model has no say in what counts as a yes.
    const verbs = open.actions.map((a) => {
      const tool = tools.find((t) => t.name === a.tool);
      return tool?.permission === "confirm" ? tool.verb : undefined;
    });
    // A question about a quote that looks like a second one for the same
    // person: a bare yes sends nothing, only "send it anyway" in so many words.
    const twinned = open.actions.some((a) => a.twin);
    const bareYes = twinned && answerTo(said, verbs) === "yes";
    const answer = answerTo(said, verbs, twinned);
    // An answer that can't be read either way: he is asked which, in one line.
    // Nothing is built again and the question keeps its own ten minutes.
    if (fresh && answer === "unclear") {
      asked = true;
      return finish(twinned ? anywayWaiting(bareYes) : askedAgain(open));
    }
    const kind = fresh && answer === "yes" ? "yes" : fresh && answer === "no" ? "no" : "dropped";
    if (fresh && kind === "dropped") {
      // Not an answer: a new request. The question is closed below, unless the
      // request turns out to be the same thing over again.
      waiting = open;
    } else {
      try {
        // Written first, and a question takes one answer: a yes can never run twice.
        await store.answer(open.id, kind, turn);
      } catch (e) {
        console.error(`[assistant] answer not recorded: ${e instanceof Error ? e.message : e}`);
        return finish(NO_RECORD);
      }
    }
    if (kind === "no") return finish(LEFT_AS_WAS);
    if (kind === "dropped" && (answer === "yes" || bareYes)) return finish(STALE_YES);
    if (kind === "yes") {
      const lines: string[] = [];
      // One yes is for the whole question: every part is looked at again before any part runs.
      if (open.actions.length > 1 && !(await allAsShown(open.actions, turn, ports, store, tools))) {
        try {
          await store.recordToolCall({
            ...turn,
            tool: "confirm_check",
            permission: "unknown",
            arguments: { held: open.actions.map((a) => a.tool) },
            outcome: "refused",
            result: null,
            error: "Part of what was held had changed since the question.",
            durationMs: 0,
          });
        } catch (e) {
          console.error(`[assistant] ${new AuditError(e).message}`);
          return finish(NO_RECORD);
        }
        return finish(CHANGED_SINCE_ASKED);
      }
      /** Quotes another one went out beside since he was asked: they are not sent, and he is told. */
      const beside: HeldAction[] = [];
      /** Bookings and moves the calendar did not take, as he was shown them. */
      const notBooked: string[] = [];
      try {
        for (const action of open.actions) {
          // Sent since he was asked (from another conversation, say): it does not go twice.
          let gone: string | null;
          let twin: Twin | null = null;
          try {
            gone = await repeatLine(action, Date.parse(open.askedAt));
          } catch (e) {
            console.error(
              `[assistant] sent quotes not read: ${e instanceof Error ? e.message : e}`,
            );
            gone = CANT_CHECK_SENT;
          }
          if (!gone)
            try {
              // And a different quote for what looks like the same person, sent since he was asked.
              twin = await twinFor(action, Date.parse(open.askedAt));
              // The other quote in this same question, which his "send it anyway" covered, has just gone.
              const toldOf = action.twin;
              if (
                twin &&
                toldOf?.state === "here" &&
                twin.email.trim().toLowerCase() === toldOf.email.trim().toLowerCase() &&
                twin.totalCents === toldOf.totalCents
              )
                twin = null;
            } catch (e) {
              console.error(
                `[assistant] recent quotes not read: ${e instanceof Error ? e.message : e}`,
              );
              gone = CANT_CHECK_RECENT;
            }
          if (gone) {
            lines.push(gone);
            continue;
          }
          if (twin) {
            beside.push({ ...action, twin });
            continue;
          }
          const ran = await runHeld(action, turn, ports, store, tools);
          // What has gone is read afresh for the next thing held: it is checked against this one too.
          quoteSends = null;
          wave = null;
          if (ran.ok) did.push(ran.line);
          else {
            lines.push(ran.line);
            const tool = tools.find((t) => t.name === action.tool);
            if (tool?.permission === "confirm" && (tool.verb === "book" || tool.verb === "move"))
              notBooked.push(action.line);
          }
        }
      } catch (e) {
        if (!(e instanceof AuditError)) throw e;
        console.error(`[assistant] ${e.message}`);
        return finish(e.changed || did.length ? NO_RECORD_CHANGED : NO_RECORD);
      }
      if (beside.length) {
        // Rare: another quote went out from somewhere else in the minutes he took to
        // answer. Nothing is sent and nothing is left open; asked for again, it is
        // held as a likely second quote and asked about as one.
        const twins = beside.flatMap((h) => (h.twin ? [h.twin] : []));
        try {
          await store.recordToolCall({
            ...turn,
            tool: "twin_check",
            permission: "unknown",
            arguments: { held: beside.map((h) => h.tool), twins },
            outcome: "refused",
            result: null,
            error: "A quote for what looks like the same person went out since he was asked.",
            durationMs: 0,
          });
        } catch (e) {
          console.error(`[assistant] ${new AuditError(e).message}`);
          return finish(did.length ? NO_RECORD_CHANGED : NO_RECORD);
        }
        lines.push(twinSinceAsked(twins, now));
      }
      if (notBooked.length)
        // A booking that failed is not left at "Not done": if that customer has a
        // request still unconfirmed in the calendar, he is told it is still there.
        try {
          const unconfirmed = await reads.unconfirmed(now);
          const still = unconfirmed.filter((r) => notBooked.some((l) => namesWhole(l, r.name)));
          if (still.length) record = recordShows(still, whenText);
        } catch (e) {
          console.error(`[assistant] calendar not read: ${e instanceof Error ? e.message : e}`);
        }
      return finish(withDid(lines.join("\n")));
    }
    // Anything else is a new instruction and the message is handled as usual.
  }

  // He says he has dealt with it himself. That is checked against the
  // calendar before anything is said back: a request still unconfirmed there
  // is said to be unconfirmed, once, in the app's words. "I booked it" gets
  // that and nothing else; "I called them" changes no record, so the rest of
  // his message is still answered and the record is said after it.
  const claim = saysHandled(said);
  if (claim) {
    let about: Awaited<ReturnType<AssistantReads["unconfirmed"]>> | null = null;
    try {
      const [unconfirmed, history] = await Promise.all([
        reads.unconfirmed(now),
        store.history(conversationId, HISTORY_MESSAGES),
      ]);
      const last = history[history.length - 1];
      const earlier = last?.role === "owner" && last.body === said ? history.slice(0, -1) : history;
      about = stillOpenFor(said, earlier, unconfirmed, now);
    } catch (e) {
      console.error(`[assistant] calendar not read: ${e instanceof Error ? e.message : e}`);
    }
    if (about === null || about.length) {
      lookups++;
      try {
        await store.recordToolCall({
          ...turn,
          tool: "record_check",
          permission: "unknown",
          arguments: { claim },
          outcome: about ? "ok" : "error",
          result: about ? { stillUnconfirmed: about.map((r) => r.id) } : null,
          error: about ? null : "The calendar could not be read.",
          durationMs: 0,
        });
      } catch (e) {
        console.error(`[assistant] ${new AuditError(e).message}`);
        return finish(NO_RECORD);
      }
    }
    if (about === null && claim === "booked") {
      if (!(await letGo())) return finish(NO_RECORD);
      return finish(CANT_CHECK_CALENDAR);
    }
    if (about?.length) {
      record = recordShows(about, whenText);
      if (claim === "booked") {
        // A booking he was being asked about is dropped: he says he made it himself.
        if (!(await letGo())) return finish(NO_RECORD);
        return finish(withDid(""));
      }
    }
  }

  let reply = "";
  /** What he wrote since the last question he was asked: the only place a figure of his own can come from. */
  const ownerSaid: string[] = [said];
  const results: string[] = [];
  /** What lookups returned. A held change's own preview is not in it: it only echoes what it was given. */
  const facts: string[] = [];
  try {
    const history = await store.history(conversationId, HISTORY_MESSAGES);
    for (let i = history.length - 1; i >= 0; i--) {
      const m = history[i];
      if (!m || (m.role === "assistant" && isQuestion(m.body))) break;
      if (m.role === "owner") ownerSaid.push(m.body);
    }
    const items: ModelItem[] = history.map((m) => ({ kind: m.role, text: m.body }));
    const specs: ModelToolSpec[] = [
      ...tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
      UNDO_SPEC,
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
        let echo = false;
        if (call.name === PASS_ON) {
          const what =
            args &&
            typeof args === "object" &&
            typeof (args as { what?: unknown }).what === "string"
              ? (args as { what: string }).what.slice(0, 500)
              : null;
          const began = Date.now();
          output = (await note(what, "assistant"))
            ? { noted: true }
            : {
                noted: false,
                why: "It could not be written down. Tell him to ask again in a minute.",
              };
          try {
            await store.recordToolCall({
              ...turn,
              tool: PASS_ON,
              permission: "act",
              arguments: args,
              outcome: noted ? "ok" : "error",
              result: output,
              error: noted ? null : "Request could not be kept.",
              durationMs: Date.now() - began,
            });
          } catch (e) {
            throw new AuditError(e);
          }
        } else {
          lookups++;
          const candidate = tools.find((t) => t.name === call.name);
          const changing =
            candidate?.permission === "confirm" ||
            (candidate?.permission === "act" && candidate.changes);
          const key = `${call.name}:${JSON.stringify(args)}`;
          if (changing && seenChanges.has(key)) {
            await store.recordToolCall({
              ...turn,
              tool: call.name,
              permission: candidate!.permission,
              arguments: args,
              outcome: "refused",
              result: null,
              error: "Already handled in this message; not repeated.",
              durationMs: 0,
            });
            output = { notRepeated: true };
            items.push({ kind: "call", id: call.id, name: call.name, arguments: call.arguments });
            items.push({ kind: "result", id: call.id, output: text(output) });
            continue;
          }
          if (changing) seenChanges.add(key);
          const done = await runTool(call.name, args, turn, ports, store, tools);
          output = done.forModel;
          did.push(...done.did);
          // A quote that has already gone is not held and not asked about again.
          const gone = done.held ? await repeatLine(done.held, null) : null;
          // A quote that looks like a second one for the same person is held, and asked about as that.
          let twin: Twin | null = null;
          let unread = false;
          if (done.held && !gone)
            try {
              twin = await twinFor(done.held, null, held);
            } catch (e) {
              console.error(
                `[assistant] recent quotes not read: ${e instanceof Error ? e.message : e}`,
              );
              unread = true;
            }
          if (done.held && unread) {
            repeats.push(CANT_CHECK_RECENT);
            output = {
              notChecked: true,
              nothingSent: true,
              rule: "Whether a quote already went to this person could not be checked, so this one was not set up. Do not build it again in this message. The app tells him.",
            };
            try {
              await store.recordToolCall({
                ...turn,
                tool: "twin_check",
                permission: "unknown",
                arguments: { tool: call.name },
                outcome: "refused",
                result: null,
                error: "The recent quotes could not be read, so the quote was not set up.",
                durationMs: 0,
              });
            } catch (e) {
              throw new AuditError(e);
            }
          } else if (done.held && twin) {
            held.push({ ...done.held, twin });
            try {
              await store.recordToolCall({
                ...turn,
                tool: "twin_check",
                permission: "unknown",
                arguments: { tool: call.name, twin },
                outcome: "refused",
                result: null,
                error:
                  "A recent quote looks like the same job for the same person; he is asked before this one goes.",
                durationMs: 0,
              });
            } catch (e) {
              throw new AuditError(e);
            }
          } else if (done.held && gone) {
            repeats.push(gone);
            output = {
              alreadyEmailed: true,
              nothingSent: true,
              rule: "This quote has already been emailed to the customer. Do not build it again. Only if he asked in so many words to send it again, call send_quote_again once; otherwise stop. The app tells him.",
            };
            try {
              await store.recordToolCall({
                ...turn,
                tool: "repeat_check",
                permission: "unknown",
                arguments: { tool: call.name },
                outcome: "refused",
                result: null,
                error: "That quote has already been emailed; a second one was not set up.",
                durationMs: 0,
              });
            } catch (e) {
              throw new AuditError(e);
            }
          } else if (done.held) held.push(done.held);
          echo = done.held !== undefined;
          if (done.never) neverReasons.push(done.never);
        }
        const asText = text(output);
        results.push(asText);
        if (!echo) facts.push(asText);
        items.push({ kind: "call", id: call.id, name: call.name, arguments: call.arguments });
        items.push({ kind: "result", id: call.id, output: asText });
      }
    }
    if (!answered) reply = "";
    // Never "Got it" over a record that says otherwise: the record is the reply.
    if (record && agreesItsHandled(reply)) reply = "";
  } catch (e) {
    await letGo();
    if (e instanceof AuditError) {
      console.error(`[assistant] ${e.message}`);
      return finish(e.changed ? NO_RECORD_CHANGED : did.length ? stoppedAfter(did) : NO_RECORD);
    }
    console.error(`[assistant] turn failed: ${e instanceof Error ? e.message : String(e)}`);
    return finish(did.length ? stoppedAfter(did) : NO_ANSWER);
  }

  // A quote that had already gone, and nothing else to ask him: he is told it
  // went, when, and what to say if he does want it sent a second time.
  if (repeats.length && !held.length) {
    if (!(await letGo())) return finish(did.length ? NO_RECORD_CHANGED : NO_RECORD);
    return finish(withDid([...new Set(repeats)].join("\n\n")));
  }

  // The same thing he is already being asked about, built again: it is not
  // asked twice. The question he has stays open, on the clock it started on,
  // and he is told in one line how to answer it.
  if (waiting && held.length && sameHeld(waiting.actions, held)) {
    asked = true;
    return finish([...did, askedAgain(waiting)].join("\n\n"));
  }
  if (!(await letGo())) return finish(did.length ? NO_RECORD_CHANGED : NO_RECORD);

  // Something was held: he is asked once, for all of it, in the app's words.
  // The model's own wording is not used, so it cannot say a held change is done.
  if (held.length) {
    // Words he gave for a customer carry only figures he said or a lookup returned.
    if (held.some((h) => h.words && ungroundedAmounts(h.words, [...facts, said]).length)) {
      try {
        await store.recordToolCall({
          ...turn,
          tool: "reply_check",
          permission: "unknown",
          arguments: { words: held.map((h) => h.words ?? null) },
          outcome: "refused",
          result: null,
          error: "A message for a customer carried an amount nobody gave.",
          durationMs: 0,
        });
      } catch (e) {
        console.error(`[assistant] ${new AuditError(e).message}`);
        return finish(did.length ? NO_RECORD_CHANGED : NO_RECORD);
      }
      return finish(withDid(FIGURE_IN_TEXT));
    }
    // A quote's figures are his price list's or his own words, and his own are read back as his.
    const figure = held.map((h) => statedProblem(h, ownerSaid)).find((p) => p !== null);
    if (figure) {
      try {
        await store.recordToolCall({
          ...turn,
          tool: "reply_check",
          permission: "unknown",
          arguments: { held: held.map((h) => ({ tool: h.tool, stated: h.stated ?? [] })) },
          outcome: "refused",
          result: null,
          error:
            figure === "not_his"
              ? "A quote carried a figure that is on neither his price list nor in his own words."
              : "A quote carried a figure of his own that the question did not read back.",
          durationMs: 0,
        });
      } catch (e) {
        console.error(`[assistant] ${new AuditError(e).message}`);
        return finish(did.length ? NO_RECORD_CHANGED : NO_RECORD);
      }
      return finish(withDid(figure === "not_his" ? FIGURE_NOT_HIS : NOT_READ_BACK));
    }
    let questionId: string;
    try {
      questionId = await store.ask({ ...turn, actions: held });
    } catch (e) {
      console.error(`[assistant] question not recorded: ${e instanceof Error ? e.message : e}`);
      return finish(did.length ? stoppedAfter(did) : NO_RECORD);
    }
    asked = true;
    const confirming = held.flatMap((h) => {
      const tool = tools.find((t) => t.name === h.tool);
      return tool?.permission === "confirm" ? [tool] : [];
    });
    // A quote can be looked at laid out before he answers. The page is built
    // from this question's own record: nothing exists in Wave until his yes.
    const notes = confirming.some((t) => t.shows === "quote")
      ? [`${QUOTE_VIEW} ${quoteViewPath(questionId)}`]
      : [];
    const twins = held.flatMap((h) => (h.twin ? [h.twin] : []));
    if (twins.length)
      return finish(
        [
          ...did,
          askAnyway(
            twins,
            held.map((h) => h.line),
            confirming.map((t) => t.footer),
            notes,
            now,
          ),
        ].join("\n\n"),
      );
    return finish(
      [
        ...did,
        askOnce(
          held.map((h) => h.line),
          confirming.map((t) => t.footer),
          confirming[0]?.closing,
          notes,
        ),
      ].join("\n\n"),
    );
  }

  // A never tool has no executable path and its reason is the answer, even
  // if the model went on to claim it had done it.
  if (neverReasons.length) return finish(withDid(neverReasons.join("\n\n")));

  // No answer at all (or it kept asking for lookups): what was changed is
  // still said; otherwise it is noted, not dropped.
  if (!reply)
    return finish(
      did.length || record ? withDid("") : (await note(null, "safety_net")) ? NOTED : NOT_NOTED,
    );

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
      return finish(did.length ? NO_RECORD_CHANGED : NO_RECORD);
    }
    return finish(withDid(NO_FIGURE));
  }

  // Nothing is sent in a turn the model answers: a send runs only on his yes,
  // above, and is reported in the app's words. So "I sent it" here is untrue.
  if (claimsSent(reply)) {
    try {
      await store.recordToolCall({
        ...turn,
        tool: "reply_check",
        permission: "unknown",
        arguments: { draft: reply },
        outcome: "refused",
        result: null,
        error: "Said something was sent when nothing was.",
        durationMs: 0,
      });
    } catch (e) {
      console.error(`[assistant] ${new AuditError(e).message}`);
      return finish(did.length ? NO_RECORD_CHANGED : NO_RECORD);
    }
    return finish(withDid(NOTHING_SENT));
  }

  // Never "I can't" and nothing more: if it turned him down without noting it, the code notes it.
  // A never tool's refusal comes with its reason and is the answer: it is not passed on.
  if (!noted && soundsLikeRefusal(reply)) {
    const ok = await note(null, "safety_net");
    return finish(withDid(`${reply}\n\n${ok ? NOTED : NOT_NOTED}`));
  }
  if (noted && !saysNoted(reply)) return finish(withDid(`${reply}\n\n${NOTED}`));
  return finish(withDid(reply));
}
