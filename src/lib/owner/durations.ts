// How long a confirmed job takes, and the real end time it gives the appointment.
import { addDays, closingMinutes, nyInstant, nyWall } from "./time";
import { LARGE_VEHICLE_EXTRA_MINUTES, findService } from "@/lib/services";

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

/**
 * What he told us this service usually takes, said above the length chips when
 * he confirms. A reminder only: nothing is picked for him, because the real
 * length is his call each time. Null when the service isn't one of the listed ones.
 */
export function usualLength(service: string): string | null {
  const s = findService(service);
  if (!s) return null;
  if (s.minutes)
    return `${s.name} usually takes ${s.length}. Huge SUV: add ${LARGE_VEHICLE_EXTRA_MINUTES / 60} hour.`;
  if (s.kind === "quote")
    return s.length === "2 days or more"
      ? `${s.name} takes 2 days or more. Agree the days with the customer before confirming.`
      : `${s.name} has no fixed length. Pick what this job needs.`;
  return null;
}
