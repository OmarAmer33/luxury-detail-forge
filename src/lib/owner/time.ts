// Owner-app time helpers (shop timezone). Browser-safe, standalone on purpose:
// the owner app must not import the public booking modules.
export const OWNER_TZ = "America/New_York";

/** Offset of New York from UTC at an instant, in minutes (e.g. -300). */
export function nyOffsetMinutes(instantMs: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: OWNER_TZ,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(new Date(instantMs))
      .map((x) => [x.type, x.value]),
  ) as Record<string, string>;
  const wall = Date.UTC(
    Number(p["year"]),
    Number(p["month"]) - 1,
    Number(p["day"]),
    Number(p["hour"]),
    Number(p["minute"]),
  );
  return Math.round((wall - Math.floor(instantMs / 60000) * 60000) / 60000);
}

/** New York wall date (YYYY-MM-DD) and minutes since midnight for an instant. */
export function nyWall(instantMs: number): { date: string; minutes: number } {
  const shifted = new Date(instantMs + nyOffsetMinutes(instantMs) * 60000);
  return {
    date: shifted.toISOString().slice(0, 10),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** Instant (ms) for a New York wall date + minutes since midnight. */
export function nyInstant(date: string, minutes: number): number {
  const [y, m, d] = date.split("-").map(Number);
  const wall = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 0, minutes);
  let off = nyOffsetMinutes(wall);
  off = nyOffsetMinutes(wall - off * 60000);
  return wall - off * 60000;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + n)).toISOString().slice(0, 10);
}

/** 0 = Sunday. */
export function weekday(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

/** Closing time (minutes) for a date: Mon–Fri 4:30 PM, Sat 1:00 PM, Sun closed (null). */
export function closingMinutes(date: string): number | null {
  const wd = weekday(date);
  if (wd === 0) return null;
  return wd === 6 ? 13 * 60 : 16 * 60 + 30;
}

/** Start times the owner can reschedule to: half hours from 9:30 to last start. */
export function slotsFor(date: string): number[] {
  const close = closingMinutes(date);
  if (close === null) return [];
  const last = weekday(date) === 6 ? 11 * 60 + 30 : 14 * 60 + 30;
  const out: number[] = [];
  for (let t = 9 * 60 + 30; t <= last; t += 30) out.push(t);
  return out;
}

export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "10:42 AM" in shop time. */
export function timeOfDay(ms: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: OWNER_TZ,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
}

/** One compact ago format everywhere: 20m ago, 1h ago, 2d ago. */
export function formatAgo(iso: string, now: number): string {
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60000));
  if (min < 2) return "just now";
  if (min < 60) return `${min}m ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Compact elapsed duration: 20m, 1h 35m, 2d. */
export function formatDuration(minutes: number): string {
  const min = Math.max(0, Math.floor(minutes));
  if (min < 60) return `${min}m`;
  const hours = Math.floor(min / 60);
  if (hours < 24) {
    const remainder = min % 60;
    return `${hours}h${remainder ? ` ${remainder}m` : ""}`;
  }
  return `${Math.floor(hours / 24)}d`;
}
