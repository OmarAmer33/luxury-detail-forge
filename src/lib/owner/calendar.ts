import type { OwnerRequest } from "./types";
import { addDays, closingMinutes, nyInstant, nyWall, weekday } from "./time";

export type CalendarMode = "week" | "day";
export const CALENDAR_MODE_KEY = "owner-calendar-mode";
export function workingMonday(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7));
}
export function workingDays(date: string): string[] {
  const monday = workingMonday(date);
  // Sunday is normally closed, but real appointments can still exist then.
  // Always show it so Today and Calendar can never disagree about a job.
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}
export function validCalendarDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) &&
    new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
  );
}
export function calendarDay(date: string): string {
  return date;
}

/** Anything returned here would be visible on Today but impossible to find in Calendar. */
export function calendarMissingItems(
  items: { jobs: OwnerRequest[]; requests: OwnerRequest[] },
  days: string[],
): { jobs: OwnerRequest[]; requests: OwnerRequest[] } {
  return {
    jobs: items.jobs.filter((job) => !days.some((day) => segmentsForDay([job], day).length > 0)),
    requests: items.requests.filter(
      (request) => !days.some((day) => requestsForDay([request], day).length > 0),
    ),
  };
}
export type JobSegment = {
  job: OwnerRequest;
  start: number;
  end: number;
  lane: number;
  lanes: number;
};
/** Split multi-day jobs at each local midnight; do not turn pending slots into occupancy. */
export function segmentsForDay(jobs: OwnerRequest[], date: string): JobSegment[] {
  const start = nyInstant(date, 0),
    end = nyInstant(addDays(date, 1), 0);
  const segments: JobSegment[] = jobs
    .flatMap((job) => {
      const a = Math.max(start, Date.parse(job.startTime)),
        b = Math.min(end, Date.parse(job.endTime));
      if (!(a < b)) return [];
      return [
        {
          job,
          start: a === start ? 0 : nyWall(a).minutes,
          end: b === end ? 1440 : nyWall(b).minutes,
          lane: 0,
          lanes: 1,
        },
      ];
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  // Assign lanes within each connected overlap group (not fictional shop bays).
  let group: JobSegment[] = [],
    ends: number[] = [],
    groupEnd = -1;
  const finish = () => {
    for (const s of group) s.lanes = ends.length;
  };
  for (const s of segments) {
    if (s.start >= groupEnd) {
      finish();
      group = [];
      ends = [];
    }
    let lane = ends.findIndex((end) => end <= s.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = s.end;
    s.lane = lane;
    group.push(s);
    groupEnd = Math.max(...ends);
  }
  finish();
  return segments;
}
export function requestsForDay(requests: OwnerRequest[], date: string): OwnerRequest[] {
  return requests
    .filter((r) => nyWall(Date.parse(r.startTime)).date === date)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
}
/** Where a segment ends visually. After-hours work may run to midnight, even on Sunday. */
export function segmentDisplayEnd(date: string, segment: JobSegment): number {
  const close = closingMinutes(date) ?? 1440;
  if (segment.end !== 1440) return segment.end;
  return segment.start < close ? close : 1440;
}

/** Common axis preserves proportions across days, including out-of-hours work. */
export function calendarAxis(jobs: OwnerRequest[], days: string[]): { start: number; end: number } {
  const bounds = days.flatMap((d) =>
    segmentsForDay(jobs, d).map((s) => {
      return { start: s.start === 0 ? 570 : s.start, end: segmentDisplayEnd(d, s) };
    }),
  );
  return {
    start: Math.min(570, ...bounds.map((s) => s.start)),
    end: Math.max(990, ...bounds.map((s) => s.end)),
  };
}

/**
 * The jump-back button's words, or null when he is already there: on Day when
 * the day shown is today, on Week when the week shown holds today. A button
 * that would not move him is never drawn.
 */
export function jumpToNowLabel(date: string, mode: CalendarMode, today: string): string | null {
  if (mode === "day") return date === today ? null : "Today";
  return workingMonday(date) === workingMonday(today) ? null : "This week";
}

/**
 * Which minute to put at the top of the hours when the calendar opens on today:
 * an hour before now, so he sees what he is in the middle of and what is next.
 * Null while the day has barely started: the top of the page is already where he is.
 * After closing it holds at the last hour rather than running off the grid.
 */
export function calendarOpenAt(
  nowMinutes: number,
  axis: { start: number; end: number },
): number | null {
  if (nowMinutes <= axis.start + 60) return null;
  return Math.min(nowMinutes, axis.end) - 60;
}

/** Device flag: he has read what solid and dashed blocks mean. A view preference, never data. */
export const CALENDAR_KEY_SEEN = "owner-calendar-key-seen-v1";

const part = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );

/**
 * The one line that names what the calendar is showing, short enough for display type
 * beside two arrows at 390: the year only when it is not this year, the month once
 * when a week sits inside one.
 */
export function calendarHeading(date: string, mode: CalendarMode, today: string): string {
  if (mode === "day") {
    const year = date.slice(0, 4) === today.slice(0, 4) ? "" : `, ${date.slice(0, 4)}`;
    return `${part(date, { weekday: "short", month: "short", day: "numeric" })}${year}`;
  }
  const monday = workingMonday(date),
    sunday = addDays(monday, 6);
  const year = sunday.slice(0, 4) === today.slice(0, 4) ? "" : `, ${sunday.slice(0, 4)}`;
  const end =
    monday.slice(0, 7) === sunday.slice(0, 7)
      ? part(sunday, { day: "numeric" })
      : part(sunday, { month: "short", day: "numeric" });
  return `${part(monday, { month: "short", day: "numeric" })} – ${end}${year}`;
}
