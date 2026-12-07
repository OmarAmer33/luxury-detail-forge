import { addDays, nyInstant } from "@/lib/owner/time";
import { workingMonday } from "@/lib/owner/calendar";
import { enrich, isUnconfirmed } from "./requests.server";
import type { Crm } from "./crm.server";

/** Bounded week read; include carry-in jobs and leave missed requests in their requested week. */
export async function listCalendar(crm: Crm, date: string, now = Date.now()) {
  const monday = workingMonday(date);
  const start = nyInstant(monday, 0),
    end = nyInstant(addDays(monday, 7), 0);
  // Real durations can span up to 72 hours. Fetch carry-in starts too.
  const events = await crm.listEvents(nyInstant(addDays(monday, -3), 0), end);
  const needs = events.filter(
    (e) => isUnconfirmed(e) && Date.parse(e.startTime) >= start && Date.parse(e.startTime) < end,
  );
  const booked = events.filter(
    (e) =>
      !e.deleted &&
      ["confirmed", "showed"].includes(e.appointmentStatus ?? "") &&
      Date.parse(e.startTime) < end &&
      Date.parse(e.endTime) > start,
  );
  const [requests, jobs] = await Promise.all([enrich(crm, needs), enrich(crm, booked)]);
  return { requests, jobs, fetchedAt: now };
}
