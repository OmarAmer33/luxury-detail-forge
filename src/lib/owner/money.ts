// Pure money summary for the Money screen. Never invents a number: a figure
// whose source is missing says what is missing instead of showing $0.
import { addDays, nyInstant, nyWall } from "./time";
import { quoteHas, quoteState, type SentQuote } from "./quotes";

/** A figure that can carry money, or says why it can't be shown. A bucket's
 *  figure is always one of these — never a plain count. */
export type MoneyFigure =
  | { kind: "ok"; cents: number; count: number }
  | { kind: "missing"; reason: string; count?: number };

/** A figure is a real total with its count, a plain count that is not money,
 *  or it says why it can't be shown. */
export type Figure = MoneyFigure | { kind: "count"; count: number; note: string };

export type Payment = { id: string; amountCents: number; at: string };
/**
 * Work states only: someone holding a price is a fact about a customer.
 * Whether an estimate was turned into an invoice, or ran out, is paperwork;
 * this app never totals those as money, because it cannot know what was paid.
 * One name per state, the same words the Quotes screen uses.
 */
export const BUCKETS = ["open", "quiet"] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_LABELS: Record<Bucket, string> = {
  open: "Open quotes",
  quiet: "Gone quiet — chase",
};
export const isBucket = (value: unknown): value is Bucket =>
  (BUCKETS as readonly unknown[]).includes(value);

export type MoneySources = {
  /** Wave data, or null when it could not be read. */
  wave: { quotes: SentQuote[]; payments: Payment[]; notes?: string[] } | null;
  /** Why Wave could not be read, in his words, from the read itself. */
  waveReason?: string;
  /** Jobs confirmed into the diary, as counted by the caller. Diary entries carry no price. */
  bookedCount: number | null;
  /** When the shop started using this app (ISO), or null if it hasn't yet.
   *  Nothing from before that day is ever counted. */
  startedAt: string | null;
};

export type MoneySummary = {
  /** First day of the window: today and the six days before it, New York. */
  windowStart: string; // YYYY-MM-DD
  /** The day the shop started using this app, New York. Null: not started. */
  startedOn: string | null;
  /** True while the app is under seven days old: the window opens on the
   *  start day, not seven days back. */
  sinceStart: boolean;
  /** Collected in the seven days before the window, for comparison only. */
  collectedBefore: Figure;
  booked: Figure;
  quoted: Figure;
  accepted: Figure;
  collected: Figure;
  buckets: { bucket: Bucket; figure: MoneyFigure }[];
  /** Plain sentences about what the books cannot tell us. Shown, never hidden. */
  notes: string[];
};

/** Used only when a caller gives no reason: it claims nothing about why. */
export const WAVE_NOT_READ = "Couldn't read Wave just now";
/** Booked is a job count, not money, so it gets a quiet subtitle, not a warning. */
export const BOOKED_NOTE = "in the diary";
/** Shown in place of every dated figure until the shop starts using the app. */
export const NOT_STARTED = "Starts counting the day you start using this app";
/** The go-live line. Everything on Money is counted from this day on. */
export const SINCE_START = "Since you started using this app";
export const BEFORE_START_NOTE =
  "Nothing from before you started using this app is counted here. Your older quotes are still on the Quotes tab and in Wave. This app can't tell which of them were paid, so it doesn't put a dollar figure on them.";
export const BOOKED_NOT_LOADED = "Job count isn't loaded yet";

/**
 * The money window: today and the six days before it, from midnight New York.
 * A calendar week would read $0 every Monday; this never resets, so a zero
 * means nothing came in, not that the week just started.
 */
export function lastSevenDays(now: number): { date: string; ms: number; beforeMs: number } {
  const today = nyWall(now).date;
  const date = addDays(today, -6);
  return { date, ms: nyInstant(date, 0), beforeMs: nyInstant(addDays(today, -13), 0) };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const fig = (cents: number[]): MoneyFigure => ({
  kind: "ok",
  cents: sum(cents),
  count: cents.length,
});
const at = (q: SentQuote, t: string) => {
  const e = q.events.find((x) => x.type === t);
  return e ? Date.parse(e.at) : null;
};

/** When the quote was made: written if known, otherwise first sent. */
export const quotedAt = (q: SentQuote) => at(q, "written") ?? at(q, "sent");

export function bucketOf(q: SentQuote, now: number): Bucket | null {
  const s = quoteState(q, now);
  // Accepted and expired are bookkeeping states, not work: never totalled.
  if (s === "accepted" || s === "expired" || quoteHas(q, "invoiced")) return null;
  if (s === "quiet") return "quiet";
  return "open";
}

/** Quotes in a bucket, biggest first. */
export function bucketQuotes(qs: SentQuote[], bucket: Bucket, now: number): SentQuote[] {
  return qs.filter((q) => bucketOf(q, now) === bucket).sort((a, b) => b.totalCents - a.totalCents);
}

export function moneySummary(src: MoneySources, now: number): MoneySummary {
  const week = lastSevenDays(now);
  const started = src.startedAt ? Date.parse(src.startedAt) : NaN;
  const startedOn = Number.isFinite(started) ? nyWall(started).date : null;
  // The line: midnight New York on the day he started. Nothing earlier counts.
  const startMs = startedOn ? nyInstant(startedOn, 0) : null;
  const sinceStart = startMs !== null && startMs > week.ms;
  const ms = sinceStart ? startMs : week.ms;
  const date = sinceStart && startedOn ? startedOn : week.date;
  const inWeek = (t: number | null) => t !== null && t >= ms && t <= now;
  // Booked is a count, not money: a diary entry carries no price, so there is
  // nothing to total.
  const booked: Figure =
    src.bookedCount === null
      ? { kind: "missing", reason: BOOKED_NOT_LOADED }
      : { kind: "count", count: src.bookedCount, note: BOOKED_NOTE };
  const head = { windowStart: date, startedOn, sinceStart, booked };
  if (!src.wave) {
    const missing: MoneyFigure = { kind: "missing", reason: src.waveReason ?? WAVE_NOT_READ };
    return {
      ...head,
      collectedBefore: missing,
      quoted: missing,
      accepted: missing,
      collected: missing,
      buckets: BUCKETS.map((bucket) => ({ bucket, figure: missing })),
      notes: [],
    };
  }
  const { quotes, payments } = src.wave;
  const buckets = BUCKETS.map((bucket) => ({
    bucket,
    figure: fig(bucketQuotes(quotes, bucket, now).map((q) => q.totalCents)),
  }));
  const notes = [BEFORE_START_NOTE, ...(src.wave.notes ?? [])];
  if (startMs === null) {
    // Not started: there is no window to count in, so no dated figure exists.
    const waiting: MoneyFigure = { kind: "missing", reason: NOT_STARTED };
    return {
      ...head,
      collectedBefore: waiting,
      quoted: waiting,
      accepted: waiting,
      collected: waiting,
      buckets,
      notes,
    };
  }
  // Wave sometimes reports an acceptance without a time. If the quote itself
  // was written inside the window, it was certainly accepted inside it too.
  // Otherwise it can't be placed and isn't counted.
  const undated = (q: SentQuote) => (q.undated ?? []).includes("accepted");
  const acceptedInWindow = (q: SentQuote) =>
    inWeek(at(q, "accepted")) || (undated(q) && inWeek(quotedAt(q)));
  return {
    ...head,
    // The comparison only exists once all seven earlier days are after the line.
    collectedBefore:
      week.beforeMs >= startMs
        ? fig(
            payments
              .filter((p) => Date.parse(p.at) >= week.beforeMs && Date.parse(p.at) < week.ms)
              .map((p) => p.amountCents),
          )
        : { kind: "missing", reason: "Before you started using this app" },
    // A quote counts once, on the day he wrote it — never on the date printed
    // on it, which he often sets ahead.
    quoted: fig(quotes.filter((q) => inWeek(quotedAt(q))).map((q) => q.totalCents)),
    accepted: fig(quotes.filter(acceptedInWindow).map((q) => q.totalCents)),
    collected: fig(payments.filter((p) => inWeek(Date.parse(p.at))).map((p) => p.amountCents)),
    buckets,
    notes,
  };
}
