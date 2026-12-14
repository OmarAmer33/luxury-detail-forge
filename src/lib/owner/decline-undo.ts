// Declining is the one thing on the request cards that can't be taken back: it
// removes the appointment and may text the customer. So nothing happens for a
// few seconds after he taps, and Undo in that time means nothing happened at all.
import { calledAs } from "./names";

export const DECLINE_UNDO_MS = 8000;
export type DeclineHow = "called" | "text";

/** What is about to happen, said while it can still be stopped. */
export function pendingDeclineLine(name: string, how: DeclineHow, secondsLeft: number): string {
  const s = Math.max(0, Math.ceil(secondsLeft));
  const within = s <= 0 ? "now" : `in ${s} ${s === 1 ? "second" : "seconds"}`;
  return how === "text"
    ? `Texting ${calledAs(name)} and removing the request ${within}. Nothing has been sent yet.`
    : `Removing ${name}'s request ${within}. No customer message is sent.`;
}

/** The label on Undo says what it stops. */
export function undoLabel(how: DeclineHow): string {
  return how === "text" ? "Undo — don't text, keep the request" : "Undo — keep the request";
}

export type DeclineStop = "undone" | "left" | "failed" | "text_failed" | "text_held";

/** What to tell him when a decline did not go through. Null: nothing to say. */
export function declineStopLine(name: string, how: DeclineHow, why: DeclineStop): string | null {
  const first = calledAs(name);
  if (why === "undone") return null;
  if (why === "left")
    return `${name}'s request was not declined: the app was put away before it went through. ${how === "text" ? "No text was sent. " : ""}It is back in the list.`;
  if (why === "text_held")
    return `No text went to ${first}: the test list held it back, so nothing was removed. Call ${first} instead.`;
  if (why === "text_failed")
    return `The text to ${first} didn't send, so nothing was removed. Call ${first} instead.`;
  return `Couldn't decline ${name}'s request, so it is still here. ${how === "text" ? `Check Sent to customers before trying again, in case the text to ${first} went.` : "Try again."}`;
}

/** A decline that came back saying the text failed removed nothing. */
export function declineOutcome(result: unknown): "done" | "text_failed" | "text_held" {
  const r = result as { ok?: boolean; text?: { reason?: string } | null } | null | undefined;
  if (r?.ok !== false) return "done";
  // Held back by the test list is a choice the app made, not a text that failed.
  return r.text?.reason === "held_back" ? "text_held" : "text_failed";
}
