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

// Fixed sentences. The owner reads these word for word.
export const NOTED = "I've noted that and passed it on.";
export const NOT_NOTED =
  "I couldn't write that down just now. Ask me again in a minute so it isn't lost.";
export const NO_FIGURE =
  "I don't have that figure from the records, so I won't give one. Ask me to look it up again.";
export const NO_RECORD =
  "I couldn't keep my record of that just now, so I've stopped. Nothing was changed. Ask again in a minute.";
export const NO_ANSWER =
  "That didn't go through just now. Nothing was changed. Ask again in a minute.";

export const NO_RECORD_CHANGED =
  "I couldn't keep my record of that, so I've stopped. Something may have been changed before it stopped. Check it on the screen before you rely on it.";
export const STALE_YES =
  "That question is closed, so nothing was done. Ask again for the change you want.";
export const LEFT_AS_WAS = "Left as it was. Nothing was changed.";
export const NOTHING_TO_UNDO = "Nothing I did in this conversation is left to undo.";
/**
 * Said under every question about an appointment. Proven on this account: a
 * booking or a move sets off the appointments system's own message to the
 * customer within seconds, and nothing the app sends with the change stops it.
 * A removal is not established either way, so it says "may".
 */
export const CUSTOMER_MESSAGED =
  "The customer will be messaged automatically. The appointments system sends its own message within seconds of a booking or a move, and may do the same when one is removed. That can't be switched off from here.";

/** What he is told when part of a message was done and the rest did not finish. */
export const stoppedAfter = (done: readonly string[]): string =>
  `That didn't finish. Before it stopped: ${done.join(" ")} Say undo to take that back.`;

/** One question for everything held in one message. The lines are the app's, not the model's. */
export function askOnce(lines: readonly string[]): string {
  if (lines.length === 1) return `${lines[0]}\n\n${CUSTOMER_MESSAGED}\n\nSay yes to go ahead.`;
  return `That is ${lines.length} changes:\n${lines.map((l) => `- ${l}`).join("\n")}\n\n${CUSTOMER_MESSAGED}\n\nSay yes to do all ${lines.length}.`;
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

/** A reply that turns him down. If nothing was noted, the code notes it. */
export function soundsLikeRefusal(reply: string): boolean {
  return /\b(i\s+(can't|cannot|can not|am not able to|won't be able to)|i'm (not able|unable) to|i am unable to|not something i can|unable to (do|help))\b/i.test(
    reply.replace(/[’‘]/g, "'"),
  );
}

export function saysNoted(reply: string): boolean {
  return /\b(noted|passed (it|that|this|your question)? ?on|written (it|that) down)\b/i.test(reply);
}
