import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  calendarAxis,
  calendarDay,
  calendarHeading,
  calendarOpenAt,
  calendarMissingItems,
  jumpToNowLabel,
  requestsForDay,
  segmentDisplayEnd,
  segmentsForDay,
  workingDays,
  workingMonday,
} from "../src/lib/owner/calendar";
import { nyInstant } from "../src/lib/owner/time";
import { makeDemoCalendar } from "../src/lib/owner/demo-fixtures";
import { listCalendar } from "../src/server/owner/calendar.server";
import type { Crm, CrmEvent } from "../src/server/owner/crm.server";
import type { OwnerRequest } from "../src/lib/owner/types";

test("week always includes Sunday and This week on Sunday keeps today reachable", () => {
  expect(workingDays("2026-12-06")).toEqual([
    "2026-11-30",
    "2026-12-01",
    "2026-12-02",
    "2026-12-03",
    "2026-12-04",
    "2026-12-05",
    "2026-12-06",
  ]);
  expect(workingMonday("2027-01-01")).toBe("2026-12-28");
  expect(calendarDay("2026-12-06")).toBe("2026-12-06");
  expect(workingDays("2026-12-06")).toContain("2026-12-06");
});

test("no appointment shown on Today can be impossible to display in Calendar", () => {
  const sunday = job("sunday-job", "2026-12-06", 17 * 60 + 14, 18 * 60 + 14);
  const request = { ...job("sunday-request", "2026-12-06", 20 * 60 + 31, 21 * 60 + 1) };
  expect(
    calendarMissingItems({ jobs: [sunday], requests: [request] }, workingDays("2026-12-06")),
  ).toEqual({ jobs: [], requests: [] });
  expect(segmentsForDay([sunday], "2026-12-06")).toHaveLength(1);
  const late = job("late-sunday", "2026-12-06", 22 * 60, 25 * 60);
  const [segment] = segmentsForDay([late], "2026-12-06");
  expect(segmentDisplayEnd("2026-12-06", segment!)).toBe(1440);
  expect(calendarAxis([late], ["2026-12-06"]).end).toBe(1440);
});

test("full day is seven times the one-hour job; fixture week has an empty day and long+short", () => {
  const { jobs } = makeDemoCalendar(Date.parse("2026-12-09T15:00:00Z"));
  const full = segmentsForDay(jobs, "2026-12-07")[0]!;
  const mixed = segmentsForDay(jobs, "2026-12-09");
  expect(full.end - full.start).toBe(420);
  expect(mixed.map((s) => s.end - s.start)).toEqual([300, 60]);
  expect((full.end - full.start) / (mixed[1]!.end - mixed[1]!.start)).toBe(7);
  expect(segmentsForDay(jobs, "2026-12-08")).toEqual([]);
  expect(calendarAxis(jobs, workingDays("2026-12-09"))).toEqual({ start: 570, end: 990 });
});

test("missed and future requests remain on requested dates without occupying the job axis", () => {
  const { jobs, requests } = makeDemoCalendar(Date.parse("2026-12-09T15:00:00Z"));
  expect(requestsForDay(requests, "2026-12-07").map((r) => r.id)).toEqual(["cal-asked-1"]);
  expect(requestsForDay(requests, "2026-12-12").map((r) => r.id)).toEqual(["cal-asked-3"]);
  expect(segmentsForDay(jobs, "2026-12-07")).toHaveLength(1);
});

function job(id: string, date: string, start: number, end: number): OwnerRequest {
  return {
    id,
    name: id,
    service: "Test",
    vehicle: null,
    phone: null,
    createdAt: null,
    startTime: new Date(nyInstant(date, start)).toISOString(),
    endTime: new Date(nyInstant(date, end)).toISOString(),
  };
}

test("multi-day jobs split correctly in New York including DST and exact-midnight end", () => {
  const long = job("long", "2026-03-07", 600, 2 * 1440 + 780);
  expect(segmentsForDay([long], "2026-03-09").map((s) => [s.start, s.end])).toEqual([[0, 780]]);
  expect(segmentsForDay([job("midnight", "2026-12-07", 600, 1440)], "2026-12-08")).toEqual([]);
});

test("overlaps are side-by-side, adjacent jobs are not competing lanes", () => {
  const rs = [
    job("a", "2026-12-07", 570, 690),
    job("b", "2026-12-07", 600, 660),
    job("c", "2026-12-07", 690, 750),
  ];
  expect(segmentsForDay(rs, "2026-12-07").map((s) => [s.job.id, s.lane, s.lanes])).toEqual([
    ["a", 0, 2],
    ["b", 1, 2],
    ["c", 0, 1],
  ]);
});

test("calendar read includes carry-in confirmed jobs, missed requests and Sunday; excludes cancelled/deleted", async () => {
  const base = job("carry", "2026-12-05", 600, 3 * 1440 + 780);
  const events: CrmEvent[] = [
    { ...base, appointmentStatus: "confirmed" },
    { ...job("asked", "2026-12-07", 600, 630), appointmentStatus: "new" },
    { ...job("cancelled", "2026-12-07", 600, 660), appointmentStatus: "cancelled" },
    { ...job("deleted", "2026-12-07", 600, 660), appointmentStatus: "confirmed", deleted: true },
    { ...job("sunday", "2026-12-13", 600, 660), appointmentStatus: "new" },
    { ...job("last-week", "2026-12-05", 600, 630), appointmentStatus: "new" },
  ];
  let range: number[] = [];
  const crm = {
    listEvents: async (a: number, b: number) => {
      range = [a, b];
      return events;
    },
    vehicleFieldId: async () => null,
    getContact: async () => null,
  } as unknown as Crm;
  const result = await listCalendar(crm, "2026-12-09", Date.parse("2026-12-09T15:00:00Z"));
  expect(result.jobs.map((r) => r.id)).toEqual(["carry"]);
  expect(result.requests.map((r) => r.id)).toEqual(["asked", "sunday"]);
  expect(range).toEqual([nyInstant("2026-12-04", 0), nyInstant("2026-12-14", 0)]);
});

test("Money's job count reads only confirmed jobs, asks only for its own window, and reads no customer", async () => {
  const { listBookedStarts } = await import("../src/server/owner/requests.server");
  const events: CrmEvent[] = [
    { ...job("done", "2026-12-07", 600, 660), appointmentStatus: "showed" },
    { ...job("booked", "2026-12-08", 600, 660), appointmentStatus: "confirmed" },
    { ...job("asked", "2026-12-08", 600, 630), appointmentStatus: "new" },
    { ...job("cancelled", "2026-12-08", 600, 660), appointmentStatus: "cancelled" },
    { ...job("deleted", "2026-12-08", 600, 660), appointmentStatus: "confirmed", deleted: true },
  ];
  let range: number[] = [];
  const crm = {
    listEvents: async (a: number, b: number) => {
      range = [a, b];
      return events;
    },
    // Reading a contact for a number would be a customer read nobody asked for.
    getContact: async () => {
      throw new Error("no contact should be read");
    },
    vehicleFieldId: async () => {
      throw new Error("no field should be read");
    },
  } as unknown as Crm;
  const from = Date.parse("2026-12-03T05:00:00Z");
  const to = Date.parse("2026-12-09T17:00:00Z");
  const found = await listBookedStarts(crm, from, to);
  expect(found.map((j) => j.id)).toEqual(["done", "booked"]);
  expect(range).toEqual([from, to]);
});

test("the jump-back button exists only when it would move him", () => {
  // Monday 21 Dec 2026 is today; that week runs to Sunday 27 Dec.
  const today = "2026-12-21";
  expect(jumpToNowLabel(today, "day", today)).toBeNull();
  expect(jumpToNowLabel("2026-12-22", "day", today)).toBe("Today");
  expect(jumpToNowLabel("2026-12-14", "day", today)).toBe("Today");
  for (const sameWeek of [today, "2026-12-24", "2026-12-27"])
    expect(jumpToNowLabel(sameWeek, "week", today)).toBeNull();
  expect(jumpToNowLabel("2026-12-20", "week", today)).toBe("This week");
  expect(jumpToNowLabel("2026-12-28", "week", today)).toBe("This week");
});

test("the calendar offers Day before Week and never draws the jump button unconditionally", () => {
  const src = readFileSync(
    new URL("../src/components/owner/CalendarView.tsx", import.meta.url),
    "utf8",
  );
  const day = src.indexOf('onClick={() => change(selectedDay, "day")}');
  const week = src.indexOf('onClick={() => change(date, "week")}');
  expect(day).toBeGreaterThan(0);
  expect(week).toBeGreaterThan(day);
  expect(src).toContain("{jump && (");
  expect(src).not.toContain('? "This week" : "Today"');
});

test("the date line is short enough to lead: year only when it is not this year, month once inside one month", () => {
  const today = "2026-12-21";
  expect(calendarHeading("2026-12-21", "day", today)).toBe("Mon, Dec 21");
  expect(calendarHeading("2027-01-04", "day", today)).toBe("Mon, Jan 4, 2027");
  expect(calendarHeading("2026-12-23", "week", today)).toBe("Dec 21 – 27");
  expect(calendarHeading("2026-11-30", "week", today)).toBe("Nov 30 – Dec 6");
  expect(calendarHeading("2026-12-30", "week", today)).toBe("Dec 28 – Jan 3, 2027");
});

test("nothing above the grid says a thing twice, and the day names stay in sight", () => {
  const src = readFileSync(
    new URL("../src/components/owner/CalendarView.tsx", import.meta.url),
    "utf8",
  );
  // The page title and the switch already say Calendar; the strip already says when it loaded.
  expect(src).not.toMatch(/<h1[^>]*>\s*Calendar/);
  expect(src).not.toContain("Updated ${");
  // Pulling down refreshes; there is no button for it and nothing greyed out.
  expect(src).toContain("<PullToRefresh");
  expect(src).not.toMatch(/>\s*Refresh\s*</);
  expect(src).not.toContain("disabled:opacity");
  // The hours are their own scroller, so the page stays at its top; the day names sit
  // outside it, directly above, and so stay put while the hours move.
  const names = src.indexOf("data-calendar-days");
  const box = src.indexOf("data-calendar-hours");
  expect(names).toBeGreaterThan(0);
  expect(box).toBeGreaterThan(names);
  expect(src.slice(box, box + 600)).toContain("overflow-y-auto");
  expect(src.slice(box, box + 600)).toContain("overscroll-contain");
  // Opening at the current time moves the hours, never the page.
  expect(src).toContain("box.scrollTop =");
  expect(src).not.toMatch(/scroller\.scrollTop\s*=|page\.scrollTop\s*=/);
  // A drag inside the hours while they are scrolled down is not a pull to refresh.
  expect(src.slice(box - 200, box + 200)).toContain("data-inner-scroll");
  expect(
    readFileSync(new URL("../src/components/owner/PullToRefresh.tsx", import.meta.url), "utf8"),
  ).toContain('closest("[data-inner-scroll]")');
  // Day view speaks about the day.
  expect(src).toContain("No confirmed jobs on this day.");
  expect(src).not.toContain("jobs in this week");
  // What the blocks mean sits above the grid only until he says he has it.
  expect(src).toContain("{!keySeen && (");
});

test("on today the hours open an hour before now; early in the day they open at the top; after closing they hold at the last hour", () => {
  const axis = { start: 570, end: 990 };
  expect(calendarOpenAt(15 * 60, axis)).toBe(14 * 60);
  expect(calendarOpenAt(9 * 60 + 45, axis)).toBeNull();
  expect(calendarOpenAt(10 * 60 + 30, axis)).toBeNull();
  expect(calendarOpenAt(10 * 60 + 31, axis)).toBe(9 * 60 + 31);
  expect(calendarOpenAt(19 * 60, axis)).toBe(990 - 60);
  expect(calendarOpenAt(7 * 60, axis)).toBeNull();
});

test("arrows step a day in Day and a week in Week, the unbooked row is not called Ask, and now is marked", () => {
  const src = readFileSync(
    new URL("../src/components/owner/CalendarView.tsx", import.meta.url),
    "utf8",
  );
  expect(src).toContain('const step = selectedMode === "day" ? 1 : 7;');
  expect(src).toContain("aria-label={`Previous ${unit}`}");
  expect(src).toContain("aria-label={`Next ${unit}`}");
  expect(src).not.toMatch(/addDays\(date, -?7\)/);
  expect(src).not.toMatch(/>\s*Ask\s*</);
  expect(src).toContain("booked");
  expect(src).toContain("data-calendar-now");
});
