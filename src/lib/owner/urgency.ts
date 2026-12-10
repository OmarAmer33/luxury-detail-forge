// How urgent an unconfirmed request is, from its requested slot vs. now (New York).
import type { OwnerRequest } from "./types";
import { nyWall } from "./time";

export type SlotState = "past" | "soon" | "later";
const HOUR = 3_600_000;

/** past: the slot time has arrived or gone by. soon: within the next 24 hours. */
export function slotState(startIso: string, now: number): SlotState {
  const start = Date.parse(startIso);
  if (start <= now) return "past";
  if (start - now <= 24 * HOUR) return "soon";
  return "later";
}

// What he can still act on comes first: a time that has gone by can only be
// moved, so it never sits above a customer who is about to arrive.
const RANK: Record<SlotState, number> = { soon: 0, later: 1, past: 2 };

/** Soonest first for times still ahead; then the ones that have gone by, most recent first. */
export function sortByUrgency<T extends Pick<OwnerRequest, "startTime">>(
  rs: T[],
  now: number,
): T[] {
  return [...rs].sort((a, b) => {
    const sa = slotState(a.startTime, now);
    const sb = slotState(b.startTime, now);
    if (sa !== sb) return RANK[sa] - RANK[sb];
    const ta = Date.parse(a.startTime);
    const tb = Date.parse(b.startTime);
    return sa === "past" ? tb - ta : ta - tb;
  });
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** "in 3 hours", "in 90 minutes" -> "in 1 hour 30 minutes" style kept short, "yesterday", "in 6 days". */
export function relativeSlot(startIso: string, now: number): string {
  const start = Date.parse(startIso);
  const diffMin = Math.round((start - now) / 60000);
  if (diffMin === 0) return "now";
  const future = diffMin > 0;
  const absMin = Math.abs(diffMin);
  const days = dayDiff(nyWall(now).date, nyWall(start).date);
  let words: string;
  if (absMin < 60) words = plural(absMin, "minute");
  else if (Math.abs(days) === 0 || absMin < 12 * 60) {
    const h = Math.floor(absMin / 60);
    const m = absMin % 60;
    words =
      m >= 30 && h < 3
        ? `${plural(h, "hour")} ${m} minutes`
        : plural(Math.round(absMin / 60), "hour");
  } else if (days === 1) return "tomorrow";
  else if (days === -1) return "yesterday";
  else words = plural(Math.abs(days), "day");
  return future ? `in ${words}` : `${words} ago`;
}

export type JobState = "done" | "now" | "next";

/** A confirmed job today: finished, in progress, or still to come. */
export function jobState(job: Pick<OwnerRequest, "startTime" | "endTime">, now: number): JobState {
  const s = Date.parse(job.startTime);
  const e = Date.parse(job.endTime);
  if (e <= now) return "done";
  if (s <= now) return "now";
  return "next";
}
