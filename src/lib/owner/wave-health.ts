// Whether this app can still read Wave, worked out from the one stored record.
// Silence counts as a problem: a record nobody has refreshed is "stale", never "ok".
export type WaveHealthRow = {
  checkedAt: string;
  lastOkAt: string | null;
  failingSince: string | null;
  failsInARow: number;
  stage: string | null;
  status: number | null;
};
export type WaveHealthState = "ok" | "failing" | "stale" | "unchecked";
/** Longer than this without a check and the record no longer proves anything. */
export const WAVE_STALE_MS = 3 * 3_600_000;

export function waveHealthState(row: WaveHealthRow | null, now: number): WaveHealthState {
  if (!row) return "unchecked";
  if (row.failsInARow > 0) return "failing";
  const checked = Date.parse(row.checkedAt);
  if (!Number.isFinite(checked) || now - checked > WAVE_STALE_MS) return "stale";
  return "ok";
}

/** "Thu 10 Dec, 3:10 pm" in the shop's own time. */
export function shopTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** One plain sentence for the owner about how long Wave has been unreadable. */
export function waveSinceLine(h: { failingSince: string | null; lastOkAt: string | null }): string {
  if (h.lastOkAt) return `The last good read was ${shopTime(h.lastOkAt)}.`;
  if (h.failingSince) return `It has not been read once since ${shopTime(h.failingSince)}.`;
  return "";
}
