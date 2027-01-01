// The assistant's boundary and its fixed rules. Pure: no server code, no
// network, safe in the browser and in tests.
//
// The brain (src/server/assistant/brain.server.ts) knows nothing about how a
// message arrived. An adapter turns whatever its channel receives into an
// AssistantIncoming, calls assistantTurn, and delivers the AssistantReply. The
// chat page is one adapter; a messaging channel later is another, and nothing
// in the brain changes for it.

import type { Twin } from "./quote-twin";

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

/**
 * How every question the app asks him ends: it names the answer. Also marks
 * where one question stops and the next request starts.
 */
export const ASK_MARK = "Reply yes and";
/**
 * How questions ended before: "Say yes to" until 20 Dec 2026, "Say the word
 * and" until 1 Jan 2027, when the owner read it as a riddle and went looking
 * for the word. Still recognised, so an older conversation keeps its boundary.
 */
const EARLIER_ASK_MARKS = ["Say yes to", "Say the word and"] as const;
/** What he says to send a quote that looks like a second one for the same person. A bare yes is not it. */
export const ANYWAY_WORDS = "send it anyway";
/** How the question about a likely second quote ends. Marks a question the same way ASK_MARK does. */
const ANYWAY_MARK = `say "${ANYWAY_WORDS}"`;
/** True for a message that is one of the app's own questions to him. */
export const isQuestion = (body: string): boolean =>
  body.includes(ASK_MARK) ||
  body.includes(ANYWAY_MARK) ||
  EARLIER_ASK_MARKS.some((m) => body.includes(m));

/** The last line of a question: what to reply to go ahead, and what to reply to drop it. */
export const answerLine = (closing = "it's done", count = 1): string =>
  `${ASK_MARK} ${count === 1 ? closing : `all ${count} go ahead`}. Reply no and nothing happens.`;

/**
 * Said when his reply to a question was neither a yes nor a no and asked for
 * nothing new. Short on purpose: what he was asked stays above, still open on
 * its own clock, and is never built and asked a second time.
 */
export const stillWaiting = (closing?: string, count = 1): string =>
  `I couldn't tell if that was a yes or a no, so nothing's been done. What I asked above is still waiting. ${answerLine(closing, count)}`;

/**
 * One question for everything held in one message. The lines are the app's,
 * not the model's. `closing` finishes "Reply yes and …" for a single thing;
 * `notes` are lines of the app's own shown under what is held.
 */
export function askOnce(
  lines: readonly string[],
  footers: readonly string[] = [CUSTOMER_MESSAGED],
  closing = "it's done",
  notes: readonly string[] = [],
): string {
  const under = [...notes, ...new Set(footers)].join("\n\n");
  const last = answerLine(closing, lines.length);
  if (lines.length === 1) return `${lines[0]}\n\n${under}\n\n${last}`;
  return `That's ${lines.length} things:\n${lines.map((l) => `- ${l}`).join("\n")}\n\n${under}\n\n${last}`;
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
  "The quote is emailed to the customer. Once it's gone I can't pull it back from here.";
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
export const AGAIN_SAME = "The same quote is emailed again. Nothing on it changes.";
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

// His answer to a question the app asked. Case and punctuation are ignored;
// a thumb counts. The whole reply has to be an answer: "yes but only Maria"
// and "send it to Sam instead" are new instructions, not a yes.
const plain = (said: string) =>
  said
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/👍|👌|✅/gu, " yes ")
    .replace(/👎|❌|✋|🛑/gu, " no ")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const YES =
  "yes|yep|yeah|yup|yea|yah|ya|y|yes sir|yessir|ok|okay|okey|k|kk|sure|sure thing|of course|absolutely|definitely|for sure|" +
  "go|go ahead|go on|go for it|good to go|do it|do that|do them|do both|do all|please do|proceed|" +
  "confirm|confirmed|confirm it|i confirm|approve|approved|approve it|affirmative|" +
  "send|send it|send that|send this|send them|send it out|send it off|send it over|send it now|send away|send it away|" +
  "send it to (?:them|her|him)|fire|fire away|fire it|fire it away|fire it off|fire it over|ship it|shoot it over|" +
  "let it rip|let's go|lets go|let's do it|lets do it";
const NO =
  "no|nope|nah|naw|n|no way|negative|don't|dont|do not|don't do it|dont do it|" +
  "(?:don't|dont|do not) send(?: it| that| them)?|stop|stop it|cancel|cancel it|cancel that|cancel them|" +
  "wait|wait up|hold|hold on|hold up|hold it|hold off|hang on|not yet|not now|leave it|leave them|leave that|" +
  "never mind|nevermind|nvm|forget it|forget that|scrap it|scrap that|drop it|drop that|drop them|bin it|kill it|" +
  "skip it|scratch that|abort";
const TAIL =
  "please|pls|plz|thanks|thank you|thx|now|then|man|bro|boss|sir|mate|all|all of them|both|them all|do all|do both";
/** A reaction, not an answer: it gets a short "yes or no?" and never a send. */
const REACTION =
  "good|great|cool|nice|fine|right|correct|alright|all right|aight|bet|perfect|sounds good|looks good|looks right|looks great|" +
  "all good|that works|works for me|that's good|thats good|that's right|thats right|that's fine|thats fine|hmm|hm|um|uh|maybe|idk";
const whole = (words: string) =>
  new RegExp(`^(?:${words})(?: (?:and )?(?:${words}))*(?: (?:${TAIL}))*$`);
const YES_ONLY = whole(YES);
const NO_ONLY = whole(NO);
const ANSWERISH = whole(`${YES}|${NO}|${REACTION}`);

/** A plain go-ahead and nothing else. "Yes but only Maria" is not a yes: it is a new instruction. */
export function isYes(said: string): boolean {
  return YES_ONLY.test(plain(said));
}
/** A plain no and nothing else. "Cancel Maria" is not a no: it is a new instruction. */
export function isNo(said: string): boolean {
  return NO_ONLY.test(plain(said));
}

/** What a held thing does, so its own verb can be a yes to it: "book it" to a booking, never to a quote. */
export type HeldVerb = "email" | "text" | "book" | "move" | "remove";
const VERB: Record<HeldVerb, string> = {
  email: "email|email it|email it over|email them|email her|email him|mail it",
  text: "text|text it|text them|text her|text him|message them",
  book: "book|book it|book it in|book them|book them in|book her in|book him in",
  move: "move|move it|move them|move her|move him",
  remove: "remove it|remove them|take it off|take them off|take it off the calendar",
};
const VERB_ONLY = Object.fromEntries(
  Object.entries(VERB).map(([k, words]) => [k, whole(`${YES}|${words}`)]),
) as Record<HeldVerb, RegExp>;
/** With a removal held, these could mean "go ahead and cancel it" or "drop the question". */
const EITHER_WAY = whole(
  "cancel|cancel it|cancel that|cancel them|drop it|drop that|drop them|scrap it|kill it|bin it",
);

/**
 * How his reply answers a question that is open:
 * - "yes": a plain go-ahead, or the held thing's own verb when everything held is that one kind;
 * - "no": a plain no;
 * - "unclear": an answer of some kind that cannot be read either way (a reaction, a yes and a
 *   no together, "cancel it" about a cancellation). He is asked which, and nothing is rebuilt;
 * - "other": not an answer at all, so it is read as a new request.
 */
export function answerTo(
  said: string,
  held: readonly (HeldVerb | undefined)[] = [],
  /**
   * The question was about a quote that looks like a second one for the same
   * person. Then only saysAnyway is a yes; a bare yes is "unclear": he has
   * just been told one went, and a bare yes to that is agreement, not an
   * instruction to send another.
   */
  anywayOnly = false,
): "yes" | "no" | "unclear" | "other" {
  const p = plain(said);
  if (anywayOnly) {
    if (saysAnyway(said)) return "yes";
    const usual = answerTo(said, held);
    return usual === "yes" ? "unclear" : usual;
  }
  if (held.includes("remove") && EITHER_WAY.test(p)) return "unclear";
  if (YES_ONLY.test(p)) return "yes";
  if (NO_ONLY.test(p)) return "no";
  const verb = held[0];
  if (verb && held.every((v) => v === verb) && VERB_ONLY[verb].test(p)) return "yes";
  if (ANSWERISH.test(p)) return "unclear";
  return "other";
}

const ANYWAY_TAIL = "anyway|anyways|anyhow|regardless|all the same";
const ANYWAY_PART = `(?:${YES}|email|email it|email them|email her|email him|mail it) (?:${ANYWAY_TAIL})`;
const DIFFERENT_PART =
  "(?:(?:no|nope|nah|yes|yeah|yep) )?" +
  "(?:(?:it's|its|it is|that's|thats|that is|this is|they're|theyre|they are|these are|those are|she's|shes|she is|he's|hes|he is) )?" +
  "(?:(?:a|an|for a|for an|for|two|2) )?" +
  "(?:different (?:customer|customers|person|people|one|job|car|vehicle|guy|lady|woman|man)|" +
  "someone else|somebody else|another (?:customer|person|one|job|car|vehicle)|" +
  "not the same(?: (?:customer|person|people|one|job|car|vehicle|guy|lady))?|" +
  "separate (?:customer|customers|people|job|quote|car|vehicle)|second (?:car|vehicle|job))";
const ANYWAY_ONLY = whole(`${ANYWAY_PART}|${DIFFERENT_PART}|${YES}`);
/**
 * True only when his whole reply says, in so many words, to send a quote he
 * has just been told looks like a second one: "send it anyway", "go ahead
 * anyway", "it's a different customer", "no, that's someone else, send it".
 * A bare "yes" or "send" is never that, and neither is "don't send it
 * anyway", "same person" or anything with more in it.
 */
export function saysAnyway(said: string): boolean {
  const p = plain(said);
  // A question is a question: "a different customer?" sends nothing.
  if (said.trim().endsWith("?")) return false;
  return ANYWAY_ONLY.test(p) && !YES_ONLY.test(p);
}

const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/**
 * What already exists, said before he is asked about a quote that looks like
 * a second one: the amount, the name it is under, the address, how long ago,
 * its number, and why this one was not sent.
 */
export function twinFact(t: Twin, now: number): string {
  const what = `A quote${t.totalCents === null ? "" : ` for ${dollars(t.totalCents)}`}`;
  const to = `${t.name} at ${t.email}`;
  const ago = agoWords(now - Date.parse(t.at));
  const number = t.number ? ` (quote ${t.number})` : "";
  const head =
    t.state === "here"
      ? `${what} to ${to} is in this same request.`
      : t.state === "started"
        ? `${what} to ${to} is going out right now${number}.`
        : t.state === "unsure"
          ? `${what} to ${to} may already have gone ${ago}${number}: no clear answer came back at the time.`
          : `${what} went to ${to} ${ago}${number}.`;
  const why =
    t.why === "address"
      ? "This one is for the same email address"
      : t.why === "phone"
        ? "This one is for the same amount and the same phone number"
        : "This one is for the same amount and the name looks like the same person";
  return `${head} ${why}, so I have not sent it.`;
}
/** The last line of that question: nothing is needed if it is the same person, and the words that send it if not. */
export const anywayLine = (twins: readonly Twin[]): string =>
  `${
    twins.every((t) => t.why === "address")
      ? `If this is the same job, nothing more is needed. If they do need this quote as well, ${ANYWAY_MARK}.`
      : `If this is the same person, nothing more is needed. If it is a different customer, ${ANYWAY_MARK}.`
  } Reply no and nothing happens.`;
/**
 * The question about a quote that looks like a second one for the same
 * person: what already went, then the quote that has not been sent, then what
 * to say. It never ends "Reply yes": a yes here sends nothing.
 */
export function askAnyway(
  twins: readonly Twin[],
  lines: readonly string[],
  footers: readonly string[],
  notes: readonly string[],
  now: number,
): string {
  const facts = [...new Set(twins.map((t) => twinFact(t, now)))];
  const under = [...notes, ...new Set(footers)];
  return [
    ...facts,
    lines.length === 1
      ? `The one I have not sent:\n${lines[0]}`
      : `Not sent:\n${lines.map((l) => `- ${l}`).join("\n")}`,
    ...under,
    anywayLine(twins),
  ].join("\n\n");
}
/**
 * Said when his reply to that question was a bare yes, or could not be read.
 * Nothing is sent and the question stays open on its own ten minutes.
 */
export const anywayWaiting = (bareYes: boolean): string =>
  bareYes
    ? `Nothing was sent. I took that as it being the same person, so nothing more is needed. If it is a different customer and this quote should go too, ${ANYWAY_MARK}.`
    : `I couldn't tell what you wanted there, so nothing's been sent. The quote above is still waiting: ${ANYWAY_MARK} to send it, or reply no to drop it.`;
/**
 * Said in place of a send when a quote for what looks like the same person
 * went out in the minutes between his being asked and his yes.
 */
export const twinSinceAsked = (twins: readonly Twin[], now: number): string =>
  `${[...new Set(twins.map((t) => twinFact(t, now)))].join(" ")} ${
    twins.every((t) => t.why === "address")
      ? "If this is the same job, nothing more is needed. If they do need this quote as well, ask me for it again."
      : "If this is the same person, nothing more is needed. If it is a different customer, ask me for the quote again."
  }`;
/** Said when the recent quotes could not be read: without them nothing is sent. */
export const CANT_CHECK_RECENT =
  "I couldn't check whether a quote has already gone to this person today, so nothing was sent. Ask again in a minute.";

/** What he is told to say when he really does want a quote emailed a second time. */
export const AGAIN_WORDS = "send it again";
const AGAIN_ASK =
  /\b(?:again|re ?send|once more|one more time|another copy|a second time|second copy)\b/;
const AGAIN_NOT = /\b(?:don't|dont|do not|not|never|no)\b/;
/**
 * True only when he asked, in so many words, for something to go again:
 * "send it again", "send it once more", the one-word form of "send again". A bare
 * "send" or "yes" is never that, and neither is "don't send it again".
 */
export function asksAgain(said: string): boolean {
  const p = plain(said);
  return AGAIN_ASK.test(p) && !AGAIN_NOT.test(p);
}
/**
 * A go-ahead with nothing else in it ("send", "yes", "ok", a thumb, "looks
 * good"). With no question open it asks for nothing by itself, so it can
 * never be what sends a quote that has already gone.
 */
export function bareGoAhead(said: string): boolean {
  return answerTo(said, ["email"]) !== "other";
}
/** "just now", "4 minutes ago", "2 hours ago", "3 days ago". */
export function agoWords(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} ${min === 1 ? "minute" : "minutes"} ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.floor(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}
/** How long after a quote went a rebuilt copy of it, or an unasked "again", is refused outright. */
export const REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;
/**
 * Said in place of a second send. One quote is one email: after it has gone,
 * a further "send" or "yes" sends nothing (the owner types the word again
 * when he thinks nothing happened, 1 Jan 2027). Only AGAIN_WORDS, or the same
 * in his own words, starts a second one, and that is asked about first.
 */
export function alreadyWent(q: {
  name: string;
  email: string;
  /** How long ago, in milliseconds, when the app's own record says. */
  agoMs: number | null;
  state: "sent" | "started" | "unsure";
}): string {
  const to = `${q.name} at ${q.email}`;
  const when = q.agoMs === null ? "" : `, ${agoWords(q.agoMs)}`;
  if (q.state === "started")
    return `That quote to ${to} is going out right now. Nothing was sent twice.`;
  if (q.state === "unsure")
    return `That quote to ${to} may already have gone${when}: no clear answer came back at the time. Nothing was sent again. Check with them first; to send it again anyway, say "${AGAIN_WORDS}".`;
  return `That quote already went to ${to}${when}. Nothing was sent again. To send it again, say "${AGAIN_WORDS}".`;
}
/** Said when the record of what went could not be read: without it nothing is sent. */
export const CANT_CHECK_SENT =
  "I couldn't check whether that quote has already gone, so nothing was sent. Ask again in a minute.";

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
