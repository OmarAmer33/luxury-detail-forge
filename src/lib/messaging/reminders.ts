// Which reminders are due right now. Pure: the caller supplies the
// appointments and the time. Only confirmed jobs are ever reminded.
import { addDays, nyWall } from "@/lib/owner/time";

export type ReminderEvent = {
  id: string;
  appointmentStatus?: string;
  startTime: string;
  deleted?: boolean;
};
export type DueReminder = {
  id: string;
  kind: "reminder_day_before" | "reminder_morning";
  startMs: number;
};

/** Day-before texts go out between these shop-time minutes. */
export const DAY_BEFORE_WINDOW = [10 * 60, 19 * 60] as const;
/** Morning-of texts start at 7:30 and stop 30 minutes before the job. */
export const MORNING_FROM = 7 * 60 + 30;
const MORNING_LEAD_MS = 30 * 60000;

export function remindersDue(events: ReminderEvent[], now: number): DueReminder[] {
  const today = nyWall(now);
  const tomorrow = addDays(today.date, 1);
  const out: DueReminder[] = [];
  for (const e of events) {
    if (e.deleted || e.appointmentStatus !== "confirmed") continue;
    const startMs = Date.parse(e.startTime);
    if (!Number.isFinite(startMs) || startMs <= now) continue;
    const date = nyWall(startMs).date;
    if (
      date === tomorrow &&
      today.minutes >= DAY_BEFORE_WINDOW[0] &&
      today.minutes < DAY_BEFORE_WINDOW[1]
    )
      out.push({ id: e.id, kind: "reminder_day_before", startMs });
    else if (
      date === today.date &&
      today.minutes >= MORNING_FROM &&
      startMs - now >= MORNING_LEAD_MS
    )
      out.push({ id: e.id, kind: "reminder_morning", startMs });
  }
  return out;
}

/** One reminder of each kind per appointment per start time, ever. */
export const reminderKey = (d: DueReminder) =>
  `${d.kind}:${d.id}:${new Date(d.startMs).toISOString()}`;
