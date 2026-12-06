// Pure money summary for the Money screen. Never invents a number: a figure
// whose source is missing says what is missing instead of showing $0.
import { addDays, nyInstant, nyWall, weekday } from "./time";
import { quoteState, type SentQuote } from "./quotes";

/** A figure that can carry money, or says why it can't be shown. A bucket's
 *  figure is always one of these — never a plain count. */
export type MoneyFigure =
  | { kind: "ok"; cents: number; count: number }
  | { kind: "missing"; reason: string; count?: number };

/** A figure is a real total with its count, a plain count that is not money,
 *  or it says why it can't be shown. */
export type Figure = MoneyFigure | { kind: "count"; count: number; note: string };

export type Payment = { id: string; amountCents: number; at: string };
export type Bucket = "open" | "accepted" | "lapsed";
export const BUCKET_LABELS: Record<Bucket, string> = {
  open: "Open quotes",
  accepted: "Accepted, not invoiced",
  lapsed: "Lapsed",
};

export type MoneySources = {
  /** Wave data, or null when Wave is not linked. */
  wave: { quotes: SentQuote[]; payments: Payment[] } | null;
  /** Jobs confirmed into the diary this week. Diary entries carry no price. */
  bookedCount: number | null;
};

export type MoneySummary = {
  weekStart: string; // YYYY-MM-DD, Monday, New York
  booked: Figure;
  quoted: Figure;
  accepted: Figure;
  collected: Figure;
  buckets: { bucket: Bucket; figure: MoneyFigure }[];
};

export const WAVE_NOT_LINKED = "Wave isn't linked yet";
/** Booked is a job count, not money, so it gets a quiet subtitle, not a warning. */
export const BOOKED_NOTE = "in the diary";
export const BOOKED_NOT_LOADED = "Job count isn't loaded yet";

/** Monday 00:00 New York time of the week containing `now`, as an instant. */
export function weekStartMs(now: number): { date: string; ms: number } {
  const today = nyWall(now).date;
  const back = (weekday(today) + 6) % 7; // weekday(): 0 = Sunday
  const date = addDays(today, -back);
  return { date, ms: nyInstant(date, 0) };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const fig = (cents: number[]): MoneyFigure => ({ kind: "ok", cents: sum(cents), count: cents.length });
const at = (q: SentQuote, t: string) => {
  const e = q.events.find((x) => x.type === t);
  return e ? Date.parse(e.at) : null;
};

export function bucketOf(q: SentQuote, now: number): Bucket | null {
  const s = quoteState(q, now);
  if (s === "accepted") return q.events.some((e) => e.type === "invoiced") ? null : "accepted";
  if (s === "expired") return "lapsed";
  return "open";
}

/** Quotes in a bucket, biggest first. */
export function bucketQuotes(qs: SentQuote[], bucket: Bucket, now: number): SentQuote[] {
  return qs.filter((q) => bucketOf(q, now) === bucket).sort((a, b) => b.totalCents - a.totalCents);
}

export function moneySummary(src: MoneySources, now: number): MoneySummary {
  const { date, ms } = weekStartMs(now);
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
    const missing: MoneyFigure = { kind: "missing", reason: WAVE_NOT_LINKED };
    return {
      weekStart: date,
      booked,
      quoted: missing,
      accepted: missing,
      collected: missing,
      buckets: (["open", "accepted", "lapsed"] as const).map((bucket) => ({
        bucket,
        figure: missing,
      })),
    };
  }
  const { quotes, payments } = src.wave;
  const buckets = (["open", "accepted", "lapsed"] as const)
    .map((bucket) => ({
      bucket,
      figure: fig(bucketQuotes(quotes, bucket, now).map((q) => q.totalCents)),
    }))
    // Money at risk first.
    .sort((a, b) => (b.figure.kind === "ok" ? b.figure.cents : 0) - (a.figure.kind === "ok" ? a.figure.cents : 0));
  return {
    weekStart: date,
    booked,
    quoted: fig(quotes.filter((q) => inWeek(at(q, "sent"))).map((q) => q.totalCents)),
    accepted: fig(quotes.filter((q) => inWeek(at(q, "accepted"))).map((q) => q.totalCents)),
    collected: fig(payments.filter((p) => inWeek(Date.parse(p.at))).map((p) => p.amountCents)),
    buckets,
  };
}
