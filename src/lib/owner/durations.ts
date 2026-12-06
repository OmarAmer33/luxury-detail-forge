// How long a confirmed job takes, and the real end time it gives the appointment.
import { addDays, closingMinutes, nyInstant, nyWall } from "./time";

export type DurationChoice =
  | { kind: "hours"; hours: number }
  | { kind: "fullDay" }
  | { kind: "twoDays" };

export const DURATION_CHIPS: { label: string; choice: DurationChoice }[] = [
  { label: "1h", choice: { kind: "hours", hours: 1 } },
  { label: "2h", choice: { kind: "hours", hours: 2 } },
  { label: "4h", choice: { kind: "hours", hours: 4 } },
  { label: "Full day", choice: { kind: "fullDay" } },
  { label: "2 days", choice: { kind: "twoDays" } },
];

/** Next open day (skips Sunday). */
function nextOpenDay(date: string): string {
  let d = addDays(date, 1);
  while (closingMinutes(d) === null) d = addDays(d, 1);
  return d;
}

/**
 * End instant for a job starting at `startMs`.
 * - hours: start + N hours
 * - fullDay: closing time on the start day (at least 1 hour after start)
 * - twoDays: closing time on the next open day
 */
export function endTimeFor(startMs: number, choice: DurationChoice): number {
  if (choice.kind === "hours") return startMs + Math.round(choice.hours * 60) * 60000;
  const { date } = nyWall(startMs);
  if (choice.kind === "fullDay") {
    const close = closingMinutes(date);
    const end = close === null ? startMs : nyInstant(date, close);
    return Math.max(end, startMs + 3_600_000);
  }
  const next = nextOpenDay(date);
  return nyInstant(next, closingMinutes(next) ?? 16 * 60 + 30);
}

/** Parses the Custom field ("3", "2.5") into a valid hour count, or null. */
export function parseCustomHours(v: string): number | null {
  const n = Number(v.trim());
  if (!Number.isFinite(n) || n <= 0 || n > 72) return null;
  return Math.round(n * 2) / 2 || null;
}
