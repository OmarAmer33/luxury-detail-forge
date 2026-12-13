// Days the shop is closed on top of Sundays. Browser-safe and neutral. The
// list itself lives in the closed_dates table so it can be changed without a
// code change; this file only decides whether a date is on it.

export type ClosedDate = {
  /** YYYY-MM-DD. */
  date: string;
  /** Closed on this month and day every year. */
  everyYear: boolean;
  reason: string;
};

/**
 * Used only when the list cannot be read, so a failed read can never put
 * Christmas Day or New Year's Day back on offer. The table is the real list.
 */
export const CLOSED_FLOOR: ClosedDate[] = [
  { date: "2026-12-25", everyYear: true, reason: "Christmas Day" },
  { date: "2027-01-01", everyYear: true, reason: "New Year's Day" },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function closedOn(date: string, list: readonly ClosedDate[]): ClosedDate | null {
  if (!DATE_RE.test(date)) return null;
  return (
    list.find((c) => (c.everyYear ? c.date.slice(5) === date.slice(5) : c.date === date)) ?? null
  );
}

export function isClosedDate(date: string, list: readonly ClosedDate[]): boolean {
  return closedOn(date, list) !== null;
}

/** Rows as stored -> the list, dropping anything that isn't a real date. */
export function toClosedDates(
  rows: { closed_on: string; every_year: boolean; reason: string | null }[],
): ClosedDate[] {
  return rows
    .filter((r) => DATE_RE.test(r.closed_on))
    .map((r) => ({ date: r.closed_on, everyYear: r.every_year, reason: r.reason ?? "" }))
    .sort((a, b) => a.date.slice(5).localeCompare(b.date.slice(5)) || a.date.localeCompare(b.date));
}
