import { z } from "zod";
import { validCalendarDate, workingMonday } from "@/lib/owner/calendar";
import { addDays, nyInstant } from "@/lib/owner/time";
import type { OwnerRequest } from "@/lib/owner/types";
import type { LookTool } from "../registry.server";
import { appointmentLine, dayText, whenText } from "./when";

export const MAX_CALENDAR_DAYS = 14;
const date = z.string().refine(validCalendarDate, "a date as YYYY-MM-DD");

const schema = z.object({ from: date, to: date.nullable() });

/** What is on the calendar for one day or a run of days. Reads only. */
export const calendarTool: LookTool<z.infer<typeof schema>> = {
  name: "calendar_for",
  description:
    "What is on the calendar for one day or a range of days (at most 14): jobs already in the calendar, and requests for those days still waiting to be confirmed.",
  permission: "act",
  changes: false,
  schema,
  parameters: {
    type: "object",
    properties: {
      from: { type: "string", description: "First day, YYYY-MM-DD, shop time." },
      to: {
        type: ["string", "null"],
        description: "Last day, YYYY-MM-DD, or null for the one day.",
      },
    },
    required: ["from", "to"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const from = args.from;
    const to = args.to ?? from;
    if (to < from) throw new Error("The last day is before the first day.");
    if (addDays(from, MAX_CALENDAR_DAYS - 1) < to)
      throw new Error(`At most ${MAX_CALENDAR_DAYS} days at a time.`);
    const start = nyInstant(from, 0);
    const end = nyInstant(addDays(to, 1), 0);
    const jobs = new Map<string, OwnerRequest>();
    const requests = new Map<string, OwnerRequest>();
    for (let monday = workingMonday(from); monday <= to; monday = addDays(monday, 7)) {
      const week = await ctx.reads.week(monday, ctx.now);
      for (const j of week.jobs) jobs.set(j.id, j);
      for (const r of week.requests) requests.set(r.id, r);
    }
    const byStart = (a: OwnerRequest, b: OwnerRequest) => a.startTime.localeCompare(b.startTime);
    // A job counts on every day it runs, so a three-day job shows on all three.
    const booked = [...jobs.values()]
      .filter((j) => Date.parse(j.startTime) < end && Date.parse(j.endTime) > start)
      .sort(byStart);
    const waiting = [...requests.values()]
      .filter((r) => Date.parse(r.startTime) >= start && Date.parse(r.startTime) < end)
      .sort(byStart);
    // Time he blocked out himself. A failed read is said, never shown as "none".
    const blocked = await ctx.reads
      .blocks(start, end)
      .then((b) =>
        b
          .sort((x, y) => x.startTime.localeCompare(y.startTime))
          .map((x) => ({
            what: x.title,
            starts: whenText(x.startTime),
            ends: whenText(x.endTime),
          })),
      )
      .catch(() => null);
    return {
      from: dayText(from),
      to: dayText(to),
      blockedOut: blocked ?? "Blocked-out time could not be read just now.",
      inTheCalendar: booked.map(appointmentLine),
      inTheCalendarCount: booked.length,
      waitingToBeConfirmed: waiting.map(appointmentLine),
      waitingToBeConfirmedCount: waiting.length,
      note: "An ends time is only real for jobs in the calendar. A request's length is a placeholder until it is confirmed.",
    };
  },
};
