// Whether the scheduled check is alive, said plainly. Pure.
import { timeOfDay } from "./time";

/** The check is meant to run this often. */
export const RUN_EVERY_MIN = 15;
/** Later than this and a run was missed. */
export const RUN_LATE_AFTER_MIN = 40;

export type WatchStatus = {
  /** False on every preview and until texting is switched on: nothing is checked or shown. */
  on: boolean;
  lastRunAt: string | null;
  /** Texts to him that did not send in the last 24 hours. */
  failed: { about: string; at: string }[];
};

/** One line for Today, or null when the check is running and nothing failed. */
export function watchLine(s: WatchStatus | undefined, now: number): string | null {
  if (!s?.on) return null;
  if (!s.lastRunAt)
    return "The app is set to text you about things you haven't seen, but its check has never run. Nothing will be sent until it does.";
  const last = Date.parse(s.lastRunAt);
  if (now - last > RUN_LATE_AFTER_MIN * 60_000)
    return `The app stopped checking for things you haven't seen at ${timeOfDay(last)}. It won't text you until that's fixed, so look through Today yourself.`;
  const f = s.failed[0];
  if (f)
    return `A text to you about ${f.about} didn't send at ${timeOfDay(Date.parse(f.at))}. Check Today yourself.`;
  return null;
}

/** Gap between two runs, when one or more were missed. */
export function missedGapMinutes(previousStartMs: number | null, now: number): number | null {
  if (previousStartMs === null) return null;
  const min = Math.round((now - previousStartMs) / 60_000);
  return min > RUN_LATE_AFTER_MIN ? min : null;
}
