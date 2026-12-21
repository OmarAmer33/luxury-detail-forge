// The assistant's boundary and its fixed rules. Pure: no server code, no
// network, safe in the browser and in tests.
//
// The brain (src/server/assistant/brain.server.ts) knows nothing about how a
// message arrived. An adapter turns whatever its channel receives into an
// AssistantIncoming, calls assistantTurn, and delivers the AssistantReply. The
// chat page is one adapter; a messaging channel later is another, and nothing
// in the brain changes for it.

/** A message from the owner, with every trace of its channel removed. */
export type AssistantIncoming = {
  /** The owner's user id. The adapter has already proved who this is. */
  ownerId: string;
  /** A short name for how it arrived, kept on the conversation row ("app_chat"). */
  channel: string;
  /** The conversation it continues, or null to start one. */
  conversationId: string | null;
  /** His words, exactly as he gave them. */
  text: string;
};

/** What the brain hands back. Plain text only: each channel dresses it itself. */
export type AssistantReply = {
  conversationId: string;
  text: string;
  /** True when something he asked was written down as a request to pass on. */
  noted: boolean;
  /** How many lookups were made for this message. */
  lookups: number;
  /** How many things were changed for this message. */
  changes: number;
  /** True when the reply is a question waiting for his yes. Nothing is changed until he gives it. */
  asked: boolean;
};

/**
 * What a channel has to supply. `receive` authenticates and maps; returning
 * null means "not an owner, say nothing". `deliver` sends the reply back the
 * channel's own way. Neither may be imported by the brain.
 */
export type AssistantAdapter<Raw, Delivered> = {
  channel: string;
  receive(raw: Raw): Promise<AssistantIncoming | null>;
  deliver(reply: AssistantReply, raw: Raw): Promise<Delivered>;
};

/**
 * Every tool is exactly one of these. The axis is whether it can be taken
 * back, not how much it matters.
 * - act: reversible, reaches no customer, moves no money. Runs with no prompt.
 *   A look-up is an act that changes nothing; one that changes something
 *   carries its own reversal.
 * - confirm: may reach a customer, or involves an amount. He is asked once
 *   per message, never once per change.
 * - never: refused, with the reason.
 */
export const PERMISSIONS = ["act", "confirm", "never"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** A question left unanswered this long is no longer open: a later "yes" confirms nothing. */
export const CONFIRM_FRESH_MS = 10 * 60 * 1000;
/** The name of the built-in "take back what you last did" tool. */
export const UNDO = "undo_last";

export const MAX_MESSAGE_LENGTH = 2000;
/** How many times the model may come back for more lookups on one message. */
export const MAX_STEPS = 6;
/** How much of the conversation is replayed to the model. */
export const HISTORY_MESSAGES = 20;

// Fixed sentences. The owner reads these word for word. Each says what
// happened, why, and what gets it moving again: a flat "it failed" hides the
// one thing he needs.
export const NOTED = "I've written that down and passed it on, so it won't get lost.";
export const NOT_NOTED =
  "I couldn't get that written down just now, so it hasn't been passed on. Give it to me again in a minute so it isn't lost.";
export const NO_FIGURE =
  "I started to give you a number I hadn't read from your records, so I've held it back. Ask me again and I'll look it up properly.";
export const NO_RECORD =
  "I couldn't save my own record of that, and I don't act without one, so I stopped. Nothing was changed. Try me again in a minute.";
export const NO_ANSWER =
  "I lost the connection part-way through that one. Nothing was changed. Try me again in a minute.";

export const NO_RECORD_CHANGED =
  "I couldn't save my own record of that, so I stopped part-way. Something may already have changed. Check it on the screen before you rely on it.";
export const STALE_YES =
  "That question's more than ten minutes old, so I've let it go and done nothing. Tell me again what you want and I'll ask fresh.";
export const LEFT_AS_WAS = "Fine, left it alone. Nothing was changed.";
export const NOTHING_TO_UNDO = "There's nothing of mine left to undo in this conversation.";
/**
 * Said under every question about an appointment. Proven on this account: a
 * booking or a move sets off the appointments system's own message to the
 * customer within seconds, and nothing the app sends with the change stops it.
 * A removal is not established either way, so it says "may".
 */
export const CUSTOMER_MESSAGED =
  "The customer will be messaged automatically. The appointments system sends its own message within seconds of a booking or a move, and may do the same when one is removed. I can't switch that off from here.";

/** What he is told when part of a message was done and the rest did not finish. */
export const stoppedAfter = (done: readonly string[]): string =>
  `I got part-way and then it stopped. Done before that: ${done.join(" ")} Say undo and I'll take that back.`;

/** How every question the app asks him ends. Also marks where one question stops and the next request starts. */
export const ASK_MARK = "Say the word and";
/** How questions ended before 20 Dec 2026. Still recognised, so an older conversation keeps its boundary. */
const EARLIER_ASK_MARKS = ["Say yes to"] as const;
/** True for a message that is one of the app's own questions to him. */
export const isQuestion = (body: string): boolean =>
  body.includes(ASK_MARK) || EARLIER_ASK_MARKS.some((m) => body.includes(m));

/**
 * One question for everything held in one message. The lines are the app's,
 * not the model's. `closing` finishes "Say the word and …" for a single thing;
 * `notes` are lines of the app's own shown under what is held.
 */
export function askOnce(
  lines: readonly string[],
  footers: readonly string[] = [CUSTOMER_MESSAGED],
  closing = "it's done",
  notes: readonly string[] = [],
): string {
  const under = [...notes, ...new Set(footers)].join("\n\n");
  if (lines.length === 1) return `${lines[0]}\n\n${under}\n\n${ASK_MARK} ${closing}.`;
  return `That's ${lines.length} things:\n${lines.map((l) => `- ${l}`).join("\n")}\n\n${under}\n\n${ASK_MARK} all ${lines.length} go ahead.`;
}

/** Shown under a question about a quote: where he can look at it laid out before he answers. */
export const QUOTE_VIEW = "See it laid out before you answer:";
/** The page in his own app that shows a quote he has been asked about. Read-only. */
export const quoteViewPath = (questionId: string): string => `/app/quote/${questionId}`;
/** Finds that page's address in a reply, so a screen can make it a link. */
export const QUOTE_VIEW_PATH =
  /\/app\/quote\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Said under a question about texts. The shop pays for each one. */
export const TEXTS_CHARGED = "Each text is charged, and once it's gone I can't pull it back.";
/** Said under a question about a quote. */
export const QUOTE_GOES =
  "Wave emails the quote to the customer. Once it's gone I can't pull it back from here.";
/** What undo says about a send. */
export const SENT_STAYS_SENT =
  "What was sent can't be unsent. If it was wrong, the customer needs to hear that from you.";
/** One yes was for several things and one of them no longer reads as he was shown. */
export const CHANGED_SINCE_ASKED =
  "Something changed between my asking and your yes, so I did none of it. Ask me again and I'll show you how it stands now.";
/** Replaces a reply that says something was sent when nothing was. */
export const NOTHING_SENT =
  "Nothing's been sent. I only send after you say yes to a question that shows exactly who gets what.";
/** A text he worded carried a figure that came from neither him nor the records. */
export const FIGURE_IN_TEXT =
  "That text had a dollar figure in it that you didn't give me and I didn't read from your records, so I haven't put it forward. Nothing was sent. Give me the figure and I'll ask again.";
/** Said on a quote line whose price is his own and not his price list's. */
export const OWN_FIGURE = "your figure, not from your price list";
/** Said on a quote's discount line. A discount is only ever one he asked for. */
export const OWN_DISCOUNT = "the discount you asked for";
/** Said under a question about a quote that was already sent. */
export const AGAIN_SAME = "Wave emails the same quote again. Nothing on it changes.";
/** Said under a question about texting a quote's link. */
export const LINK_IS_A_COPY =
  "This is a copy for their phone of the quote they were already emailed. It doesn't change the quote or count as sending it again in Wave.";
/** Said under a question about a quote that takes the place of an earlier one. */
export const OLD_ONE_STAYS =
  "Wave can't void a quote, so the earlier one stays in your books exactly as it was sent. Here it's marked as replaced and I won't chase it.";
/** A quote carried a price or a discount that is on neither his price list nor in his own words. */
export const FIGURE_NOT_HIS =
  "That quote had a price or a discount on it that isn't on your price list and that you didn't give me, so I haven't put it forward. Nothing was sent. Tell me the figure and I'll ask again.";
/** A figure of his own was on the quote but the question did not say so. */
export const NOT_READ_BACK =
  "I couldn't show you where every figure on that quote came from, so I haven't put it forward. Nothing was sent. Ask me again.";
/** The most messages one yes can send. */
export const MAX_SENDS_PER_YES = 10;

/** How many charged parts a text is: 160 characters, or 153 each once it runs over; fewer with unusual characters. */
export function textParts(body: string): number {
  // eslint-disable-next-line no-control-regex -- the plain text-message alphabet
  const plainOnly = /^[\x0a\x0d\x20-\x7e£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¡ÄÖÑÜ§¿äöñüà€]*$/.test(body);
  const [one, each] = plainOnly ? [160, 153] : [70, 67];
  return body.length <= one ? 1 : Math.ceil(body.length / each);
}

/** A reply in which the assistant says, in the first person, that it sent something. */
export function claimsSent(reply: string): boolean {
  return /\bI(?:'ve| have)?\s+(?:just\s+|now\s+|already\s+)?(?:sent|texted|emailed|messaged)\b/i.test(
    reply.replace(/[’‘]/g, "'"),
  );
}

const plain = (said: string) =>
  said
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[.,!\s]+$/g, "")
    .replace(/\s+/g, " ");
/** A plain yes and nothing else. "Yes but only Maria" is not a yes: it is a new instruction. */
export function isYes(said: string): boolean {
  return /^(yes|yep|yeah|yup|ok|okay|sure|go ahead|do it|do that|do them|confirm|confirmed|go for it)(,? (please|thanks|thank you|go ahead|do it|all of them|all|both|do all|do both))?$/.test(
    plain(said),
  );
}
export function isNo(said: string): boolean {
  return /^(no|nope|nah|don't|do not|stop|cancel that|leave it|leave them|never mind|nevermind|not now)(,? (thanks|thank you|leave it|don't))?$/.test(
    plain(said),
  );
}

const cents = (raw: string): number => Math.round(Number(raw.replace(/[$,\s]/g, "")) * 100);
const AMOUNT = /\$\s?\d[\d,]*(?:\.\d{1,2})?/g;

/** Every dollar amount written in a piece of text, in cents. */
export function amountsIn(text: string): number[] {
  return (text.match(AMOUNT) ?? []).map(cents).filter((n) => Number.isFinite(n));
}

/**
 * Dollar amounts in a reply that no lookup made for this message returned.
 * The instructions forbid them; this is the check that does not rely on the
 * instructions being followed. A sum the model worked out itself fails too.
 */
export function ungroundedAmounts(reply: string, toolResults: readonly string[]): string[] {
  const known = new Set(toolResults.flatMap(amountsIn));
  return (reply.match(AMOUNT) ?? []).filter((raw) => !known.has(cents(raw)));
}

/**
 * One figure a held quote takes from his own words and not from his price
 * list: a price on a line, or money off. `readBack` is the exact line of the
 * question that says so.
 */
export type Stated = {
  what: "price" | "discount";
  cents: number | null;
  percent: number | null;
  readBack: string;
};

const SAID = /\$?\s?\d[\d,]*(?:\.\d{1,2})?(\s*(?:%|percent\b|per cent\b))?/gi;
const number = (raw: string) => Number(raw.replace(/[^\d.]/g, ""));
/** Every plain number in his words that is not a percentage, in cents. "1200", "$1,200" and "1,200.50" all count. */
export function saidAmounts(text: string): number[] {
  return [...text.matchAll(SAID)]
    .filter((m) => !m[1])
    .map((m) => Math.round(number(m[0]) * 100))
    .filter((n) => Number.isFinite(n) && n > 0);
}
/** Every percentage in his words: "10%", "10 percent". */
export function saidPercents(text: string): number[] {
  return [...text.matchAll(SAID)]
    .filter((m) => m[1])
    .map((m) => number(m[0]))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/**
 * The check that does not rely on a tool or the model behaving. Before he is
 * asked about a quote:
 * - every line that is not straight from his price list, and any discount,
 *   must be declared as his own figure ("not_read_back" otherwise);
 * - each declared figure must be read back to him on a line of the question
 *   that says where it came from ("not_read_back");
 * - each declared figure must be in his own words, in what he wrote since the
 *   last question he was asked ("not_his"). Nothing is carried from an
 *   earlier quote, and the model cannot supply one.
 */
export function statedProblem(
  held: { line: string; plan: unknown; stated?: readonly Stated[] },
  ownerSaid: readonly string[],
): "not_his" | "not_read_back" | null {
  const stated = held.stated ?? [];
  const plan = (held.plan && typeof held.plan === "object" ? held.plan : {}) as {
    lines?: unknown;
    discount?: unknown;
  };
  const lines = Array.isArray(plan.lines) ? (plan.lines as Record<string, unknown>[]) : [];
  for (const l of lines) {
    if (!l || typeof l !== "object" || !("source" in l)) continue;
    if (l["source"] === "catalog") continue;
    const cents = Number(l["unitCents"]);
    if (!stated.some((s) => s.what === "price" && s.cents === cents)) return "not_read_back";
  }
  if (plan.discount && !stated.some((s) => s.what === "discount")) return "not_read_back";
  const shown = held.line.split("\n");
  for (const s of stated) {
    const marker = s.what === "price" ? OWN_FIGURE : OWN_DISCOUNT;
    const figureShown =
      s.cents !== null
        ? amountsIn(s.readBack).includes(s.cents)
        : s.percent !== null && saidPercents(s.readBack).includes(s.percent);
    if (!shown.includes(s.readBack) || !s.readBack.includes(marker) || !figureShown)
      return "not_read_back";
  }
  for (const s of stated) {
    const his =
      s.cents !== null
        ? ownerSaid.some((t) => saidAmounts(t).includes(s.cents as number))
        : s.percent !== null &&
          ownerSaid.some((t) => saidPercents(t).includes(s.percent as number));
    if (!his) return "not_his";
  }
  return null;
}

/** A reply that turns him down. If nothing was noted, the code notes it. */
export function soundsLikeRefusal(reply: string): boolean {
  return /\b(i\s+(can't|cannot|can not|am not able to|won't be able to)|i'm (not able|unable) to|i am unable to|not something i can|unable to (do|help))\b/i.test(
    reply.replace(/[’‘]/g, "'"),
  );
}

export function saysNoted(reply: string): boolean {
  return /\b(noted|passed (it|that|this|your question)? ?on|written (it|that) down)\b/i.test(reply);
}
