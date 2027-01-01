// When he says he has dealt with something himself. Pure.
//
// On 1 Jan 2027 a booking for a real customer failed, he wrote "I've booked
// this and put it on my calendar", and the assistant answered "Got it". The
// calendar still had the request unconfirmed, at its 30-minute placeholder.
// A failure said once had become a belief that it was handled. So his words
// are read here, by code, and answered from the calendar: never agreed with
// on his say-so, never argued with either. The record is stated and left.

/** What he says he did. "called" changes nothing in the calendar, so the rest of his message still gets its answer. */
export type HandledClaim = "booked" | "called";

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[’‘']/g, "")
    .replace(/[^a-z0-9?]+/g, " ")
    .trim();
const wordsOf = (s: string): string[] => norm(s).replace(/\?/g, " ").split(/\s+/).filter(Boolean);

const NOT = /\b(not|havent|hasnt|didnt|dont|doesnt|never|cant|couldnt|wont|isnt|wasnt|yet)\b/;
const ASKING =
  /^(is|are|was|were|did|do|does|has|have|can|could|will|would|should|when|what|who|which|where|how|why|please|book|move|cancel|confirm|call|text|send)\b/;
const ME = "(?:i|ive|i have|id|i had|we|weve|we have|already|just)";
const BOOKED_VERB =
  "(?:booked|scheduled|confirmed|handled|sorted|fixed|put|added|taken care of|took care of|dealt with|did|done)";
const CALLED_VERB =
  "(?:called|rang|phoned|spoke to|spoke with|talked to|talked with|texted|messaged|told|let)";
const STATE =
  "(?:done|handled|sorted|booked|confirmed|taken care of|all set|on my calendar|on the calendar|in my calendar|in the calendar)";
const THING = "(?:it|this|that|them|him|her|he|she|they|this one|that one|everything|all)";

const ISAID_BOOKED = new RegExp(`\\b${ME}\\b(?: \\w+){0,2}? ?\\b${BOOKED_VERB}\\b`);
const ISAID_CALLED = new RegExp(`\\b${ME}\\b(?: \\w+){0,2}? ?\\b${CALLED_VERB}\\b`);
const IT_IS = new RegExp(
  `^(?:(?:${THING}|[a-z]+)(?:s| is| are| was| has been| have been)? )?(?:all |already |now )*${STATE}( now| already| then)?$`,
);
const IT_IS_INSIDE = new RegExp(
  `\\b${THING}(?:s|re| is| are| has been| have been) (?:all |already |now )*${STATE}\\b`,
);

/**
 * He is telling, not asking, that he has done it himself: "I booked it",
 * "I've put it on my calendar", "it's done", "handled", "I called them".
 * A question, a request or a "not yet" is none of these.
 */
export function saysHandled(said: string): HandledClaim | null {
  const s = norm(said);
  if (!s || s.includes("?") || NOT.test(s) || ASKING.test(s)) return null;
  if (ISAID_BOOKED.test(s) || IT_IS.test(s) || IT_IS_INSIDE.test(s)) return "booked";
  if (ISAID_CALLED.test(s)) return "called";
  return null;
}

const PRONOUN = new Set([
  "it",
  "this",
  "that",
  "them",
  "him",
  "her",
  "he",
  "she",
  "they",
  "everything",
  "all",
  "already",
  "and",
  "now",
  "myself",
  "on",
  "in",
  "to",
  "with",
  "of",
  "care",
]);
const VERB_AT = new RegExp(`\\b(?:${BOOKED_VERB}|${CALLED_VERB})\\b`);

/**
 * He named nobody: what he did it to is "it", "this", "them", or nothing at
 * all. Only then is the person taken from what was just being talked about.
 * "I booked Mike" names somebody, and is never tied to anyone else.
 */
export function pointsBack(said: string): boolean {
  const s = norm(said).replace(/\?/g, "");
  if (IT_IS.test(s))
    return new RegExp(`^(?:${THING}(?:s|re)?\\b|all |already |now |${STATE}$)`).test(s);
  const m = VERB_AT.exec(s);
  if (!m) return false;
  const next = s
    .slice(m.index + m[0].length)
    .trim()
    .split(" ")[0];
  return !next || PRONOUN.has(next);
}

export type OpenRequest = {
  id: string;
  name: string;
  service: string;
  startTime: string;
  endTime: string;
};

const has = (hay: string[], needle: string[]): boolean =>
  needle.length > 0 && hay.some((_, i) => needle.every((w, j) => hay[i + j] === w));

/** The name is in the text: its first two words together, or the whole of a one-word name. */
export function namesWhole(text: string, name: string): boolean {
  return has(wordsOf(text), wordsOf(name).slice(0, 2));
}

/** After this long, what was being talked about is no longer "this". */
export const POINTS_BACK_MS = 24 * 60 * 60 * 1000;

/**
 * The requests still unconfirmed in the calendar that his words are about.
 * Named in his message: by the name's first two words, or by a first name
 * that only one of them has. Not named ("I've booked this"): the ones named
 * in the newest earlier message, his or the app's, that names any, within a
 * day. Nobody found is an empty list: then nothing is said about the record.
 */
export function stillOpenFor<R extends OpenRequest>(
  said: string,
  earlier: readonly { body: string; at: string }[],
  unconfirmed: readonly R[],
  now: number,
): R[] {
  const mine = wordsOf(said);
  const whole = unconfirmed.filter((r) => namesWhole(said, r.name));
  if (whole.length) return whole;
  const first = (r: R) => wordsOf(r.name)[0] ?? "";
  const byFirst = unconfirmed.filter((r) => first(r).length >= 3 && mine.includes(first(r)));
  if (byFirst.length === 1) return byFirst;
  if (byFirst.length > 1 || !pointsBack(said)) return [];
  for (let i = earlier.length - 1; i >= 0; i--) {
    const m = earlier[i];
    if (!m) continue;
    const age = now - Date.parse(m.at);
    if (Number.isFinite(age) && age > POINTS_BACK_MS) break;
    const named = unconfirmed.filter((r) => namesWhole(m.body, r.name));
    if (named.length) return named;
  }
  return [];
}

/** "30 minutes", "1 hour", "3.5 hours": the length the calendar holds, as it is. */
export function lengthWords(startIso: string, endIso: string): string | null {
  const min = Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000);
  if (!Number.isFinite(min) || min <= 0) return null;
  if (min < 60) return `${min} minutes`;
  const hours = Math.round((min / 60) * 100) / 100;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

/** Nobody has been sent a confirmation for a request that is still unconfirmed: said in those words. */
export const NOT_TOLD = "The customer has not been sent a confirmation.";
export const NOT_TOLD_MANY = "None of these customers has been sent a confirmation.";
export const STAYS_ON_WAITING = "It stays on Waiting until it's confirmed there or closed.";
export const STAY_ON_WAITING = "They stay on Waiting until each is confirmed there or closed.";
/** The calendar could not be read, so his words can be neither agreed with nor checked. */
export const CANT_CHECK_CALENDAR =
  "I couldn't read the calendar just now, so I can't tell you whether it shows as booked. Ask me again in a minute.";

/**
 * What the calendar shows, said once and left with him. No "but", no advice
 * on what he should have done, no cause: only what is there, that the
 * customer has not been sent a confirmation, and where it will keep showing.
 */
export function recordShows(open: readonly OpenRequest[], when: (iso: string) => string): string {
  const one = (r: OpenRequest) =>
    [r.service, when(r.startTime), lengthWords(r.startTime, r.endTime)].filter(Boolean).join(", ");
  const only = open.length === 1 ? open[0] : undefined;
  if (only)
    return `The calendar still has ${only.name} unconfirmed: ${one(only)}. ${NOT_TOLD} ${STAYS_ON_WAITING}`;
  return [
    "The calendar still has these unconfirmed:",
    ...open.map((r) => `${r.name}: ${one(r)}`),
    `${NOT_TOLD_MANY} ${STAY_ON_WAITING}`,
  ].join("\n");
}

/** A reply that takes his word for it. Never said when the calendar shows otherwise. */
export function agreesItsHandled(reply: string): boolean {
  return /^\s*(got it|noted|ok(ay)?|great|perfect|sounds good|understood|all set|good|nice|thanks)\b/i.test(
    reply.replace(/[’‘]/g, "'"),
  );
}
