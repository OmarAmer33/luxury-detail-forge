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
/** One name per quote state, the same words the Quotes screen uses. */
export const BUCKETS = ["open", "accepted", "quiet", "lapsed"] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_LABELS: Record<Bucket, string> = {
  open: "Open quotes",
  accepted: "Accepted, not invoiced",
  quiet: "Gone quiet — chase",
  lapsed: "Expired",
};
export const isBucket = (value: unknown): value is Bucket =>
  (BUCKETS as readonly unknown[]).includes(value);

export type MoneySources = {
  /** Wave data, or null when it could not be read. */
  wave: { quotes: SentQuote[]; payments: Payment[]; notes?: string[] } | null;
  /** Why Wave could not be read, in his words. Defaults to "not linked". */
  waveReason?: string;
  /** Jobs confirmed into the diary, as counted by the caller. Diary entries carry no price. */
  bookedCount: number | null;
};

export type MoneySummary = {
  /** First day of the window: today and the six days before it, New York. */
  windowStart: string; // YYYY-MM-DD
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

export const WAVE_NOT_LINKED = "Wave isn't linked yet";
/** Booked is a job count, not money, so it gets a quiet subtitle, not a warning. */
export const BOOKED_NOTE = "in the diary";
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
  if (s === "accepted") return quoteHas(q, "invoiced") ? null : "accepted";
  if (s === "expired") return "lapsed";
  if (s === "quiet") return "quiet";
  return "open";
}

/** Quotes in a bucket, biggest first. */
export function bucketQuotes(qs: SentQuote[], bucket: Bucket, now: number): SentQuote[] {
  return qs.filter((q) => bucketOf(q, now) === bucket).sort((a, b) => b.totalCents - a.totalCents);
}

export function moneySummary(src: MoneySources, now: number): MoneySummary {
  const { date, ms, beforeMs } = lastSevenDays(now);
  const inWeek = (t: number | null) => t !== null && t >= ms && t <= now;
  // Booked is a count, not money: a diary entry carries no price, so there is
  // nothing to total. Once the quoting engine is live and an accepted quote
  // becomes a booked job, booked can carry a real value — the price comes with
  // the quote.
  const booked: Figure =
    src.bookedCount === null
      ? { kind: "missing", reason: BOOKED_NOT_LOADED }
      : { kind: "count", count: src.bookedCount, note: BOOKED_NOTE };
  if (!src.wave) {
    const missing: MoneyFigure = { kind: "missing", reason: src.waveReason ?? WAVE_NOT_LINKED };
    return {
      windowStart: date,
      collectedBefore: missing,
      booked,
      quoted: missing,
      accepted: missing,
      collected: missing,
      buckets: BUCKETS.map((bucket) => ({
        bucket,
        figure: missing,
      })),
      notes: [],
    };
  }
  const { quotes, payments } = src.wave;
  // Wave sometimes reports an acceptance without a time. If the quote itself
  // was written inside the window, it was certainly accepted inside it too.
  // Otherwise the acceptance can't be placed, so it is named, not counted.
  const undated = (q: SentQuote) => (q.undated ?? []).includes("accepted");
  const acceptedInWindow = (q: SentQuote) =>
    inWeek(at(q, "accepted")) || (undated(q) && inWeek(quotedAt(q)));
  const unplaced = quotes.filter((q) => undated(q) && !inWeek(quotedAt(q))).length;
  const buckets = BUCKETS.map((bucket) => ({
    bucket,
    figure: fig(bucketQuotes(quotes, bucket, now).map((q) => q.totalCents)),
  }))
    // Money at risk first.
    .sort(
      (a, b) =>
        (b.figure.kind === "ok" ? b.figure.cents : 0) -
        (a.figure.kind === "ok" ? a.figure.cents : 0),
    );
  return {
    windowStart: date,
    collectedBefore: fig(
      payments
        .filter((p) => Date.parse(p.at) >= beforeMs && Date.parse(p.at) < ms)
        .map((p) => p.amountCents),
    ),
    booked,
    // A quote counts once, on the day he wrote it — never on the date printed
    // on it, which he often sets ahead.
    quoted: fig(quotes.filter((q) => inWeek(quotedAt(q))).map((q) => q.totalCents)),
    accepted: fig(quotes.filter(acceptedInWindow).map((q) => q.totalCents)),
    collected: fig(payments.filter((p) => inWeek(Date.parse(p.at))).map((p) => p.amountCents)),
    buckets,
    notes: [
      ...(src.wave.notes ?? []),
      ...(unplaced
        ? [
            `Wave doesn't say when ${unplaced} older accepted ${unplaced === 1 ? "quote was" : "quotes were"} accepted, so ${unplaced === 1 ? "it isn't" : "they aren't"} in “Accepted”, last 7 days.`,
          ]
        : []),
    ],
  };
}
