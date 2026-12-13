// The go-live line: the start of the day the shop started using this app.
// Pure and browser-safe. Every reader of owner_app_started_at() passes what it
// read through here (tests/owner-go-live.test.ts), so jobs, Money, Quotes,
// Today and the scheduled run all draw the same line.
import { nyInstant, nyWall } from "./time";

/**
 * The database keeps the instant of the first first-run tap by a real owner.
 * The line is midnight, shop time, on that day: an appointment earlier the same
 * day is his to open, and nothing from the day before ever is. Worked out from
 * the shop's wall clock, so it is right across daylight saving and when the tap
 * falls on a different UTC date. Applying it twice changes nothing.
 */
export function goLiveLineMs(firstTap: string | number | null | undefined): number | null {
  if (firstTap === null || firstTap === undefined || firstTap === "") return null;
  const at = typeof firstTap === "number" ? firstTap : Date.parse(firstTap);
  if (!Number.isFinite(at)) return null;
  return nyInstant(nyWall(at).date, 0);
}

/** The same line as an ISO string, for readers that pass it on as text. */
export function goLiveLine(firstTap: string | null | undefined): string | null {
  const ms = goLiveLineMs(firstTap);
  return ms === null ? null : new Date(ms).toISOString();
}
