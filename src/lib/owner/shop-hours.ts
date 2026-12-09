// Shop hours for deciding when the app may text the owner. Mon–Fri 9:30–4:30,
// Sat 9:30–1:00, Sunday closed. Pure; shop time is New York.
import { addDays, closingMinutes, nyInstant, nyWall } from "./time";

export const SHOP_OPENS = 9 * 60 + 30;

export function isShopOpen(now: number): boolean {
  const w = nyWall(now);
  const close = closingMinutes(w.date);
  return close !== null && w.minutes >= SHOP_OPENS && w.minutes < close;
}

/** Minutes of shop time between two instants: nights, Sundays and Saturday afternoons don't count. */
export function shopMinutesBetween(fromMs: number, toMs: number): number {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return 0;
  const last = nyWall(toMs).date;
  let total = 0;
  let date = nyWall(fromMs).date;
  for (let i = 0; i < 400 && date <= last; i++, date = addDays(date, 1)) {
    const close = closingMinutes(date);
    if (close === null) continue;
    const a = Math.max(nyInstant(date, SHOP_OPENS), fromMs);
    const b = Math.min(nyInstant(date, close), toMs);
    if (b > a) total += (b - a) / 60000;
  }
  return Math.floor(total);
}

/** The next date after this one that the shop is open. */
export function nextShopDay(date: string): string {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(date, i);
    if (closingMinutes(d) !== null) return d;
  }
  return addDays(date, 1);
}
