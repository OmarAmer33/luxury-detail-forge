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

/** Every tool is exactly one of these. Only "read" runs in this build. */
export const PERMISSIONS = ["read", "confirm", "never"] as const;
export type Permission = (typeof PERMISSIONS)[number];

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
