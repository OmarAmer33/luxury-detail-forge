// What he is told when the calendar does not take a confirm, a move or a new
// booking. One rule: never state a cause the app cannot show. Either the
// calendar's own answer is quoted, or he is told it refused without saying
// why. "That time may be taken" was a guess, and on 1 Jan 2027 it was wrong.

export type CalendarAct = "confirm" | "move" | "book" | "decline";

export type CalendarFailure =
  /** The calendar answered no. `said` is its own sentence, when it gave one. */
  | { kind: "refused"; said: string | null }
  /** The login is not allowed to change appointments. */
  | { kind: "no_access" }
  /** No answer, or a fault at the calendar's end: it is not known whether the change landed. */
  | { kind: "no_answer" }
  /** The calendar took the write, and now shows something other than what was chosen. */
  | { kind: "differs" }
  /** The calendar took the write, and it could not be read back. */
  | { kind: "unchecked" }
  /** Anything else. Nothing is known about why. */
  | { kind: "unknown" };

/** The calendar's own sentence out of its answer, or null when it gave none that can be shown. */
export function calendarSaid(body: string): string | null {
  let said: unknown;
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    said = Array.isArray(parsed.message) ? parsed.message.join("; ") : parsed.message;
  } catch {
    return null;
  }
  if (typeof said !== "string") return null;
  const clean = said.replace(/\s+/g, " ").trim();
  return clean && clean.length <= 240 ? clean : null;
}

/** From the status and body the calendar returned. */
export function refusalFrom(status: number, body: string): CalendarFailure {
  if (status === 401 || status === 403) return { kind: "no_access" };
  if (status >= 500) return { kind: "no_answer" };
  return { kind: "refused", said: calendarSaid(body) };
}

const STILL: Record<CalendarAct, string> = {
  confirm:
    "It is still unconfirmed and the customer has not been told. You can try another length, or call them.",
  move: "It has not moved and the customer has not been told a new time. You can try another time or length, or call them.",
  book: "Nothing was booked and the customer has not been told. You can try another time or length.",
  decline: "It is still on your list.",
};

export const LOOK_FIRST = "Look at the calendar before trying again.";

/** The whole sentence he reads. */
export function failureLine(act: CalendarAct, f: CalendarFailure): string {
  switch (f.kind) {
    case "refused":
      return f.said
        ? `The calendar refused this. It answered: "${f.said}" ${STILL[act]}`
        : `The calendar refused this and did not say why. ${STILL[act]}`;
    case "no_access":
      return "This login doesn't have access to change appointments, so nothing was changed.";
    case "no_answer":
      return `The calendar did not give a proper answer, so it is not known whether this went through. ${LOOK_FIRST}`;
    case "differs":
      return `The calendar took the change but now shows something different from what you chose, and the customer may have been sent that. ${LOOK_FIRST}`;
    case "unchecked":
      return `The calendar took the change but it could not be read back to check it. ${LOOK_FIRST}`;
    case "unknown":
      return `That did not go through, and the app does not know why. ${LOOK_FIRST}`;
  }
}

/** A failure the screen can show word for word. */
export class CalendarActFailed extends Error {
  constructor(line: string) {
    super(line);
    this.name = "CalendarActFailed";
  }
}

/** Turns a `{ ok: false, failure }` answer into a thrown failure carrying its sentence. */
export function orFail<T extends { ok: boolean }>(result: T): T {
  const failure = (result as { failure?: unknown }).failure;
  if (!result.ok && typeof failure === "string") throw new CalendarActFailed(failure);
  return result;
}

/** What a sheet shows for a failed action. */
export function shownFailure(act: CalendarAct, e: unknown): string {
  return e instanceof CalendarActFailed ? e.message : failureLine(act, { kind: "unknown" });
}
