import type { OwnerRequest } from "./types";
import { addDays, closingMinutes, nyInstant, nyWall, weekday } from "./time";

export type CalendarMode = "week" | "day";
export const CALENDAR_MODE_KEY = "owner-calendar-mode";
export function workingMonday(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7));
}
export function workingDays(date: string): string[] {
  const monday = workingMonday(date);
  return Array.from({ length: 6 }, (_, i) => addDays(monday, i));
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
  return weekday(date) === 0 ? addDays(date, -1) : date;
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
/** Common axis preserves proportions across days, including out-of-hours work. */
export function calendarAxis(jobs: OwnerRequest[], days: string[]): { start: number; end: number } {
  const bounds = days.flatMap((d) =>
    segmentsForDay(jobs, d).map((s) => {
      // Overnight/full-day spans occupy the working portion, not closed hours.
      const close = closingMinutes(d) ?? 990;
      return { start: s.start === 0 ? 570 : s.start, end: s.end === 1440 ? close : s.end };
    }),
  );
  return {
    start: Math.min(570, ...bounds.map((s) => s.start)),
    end: Math.max(990, ...bounds.map((s) => s.end)),
  };
}
