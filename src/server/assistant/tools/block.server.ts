import { z } from "zod";
import { validCalendarDate } from "@/lib/owner/calendar";
import { nyInstant } from "@/lib/owner/time";
import type { ActTool } from "../registry.server";
import { whenText } from "./when";
import { clockMinutes } from "./who";

const time = z.string().refine((t) => clockMinutes(t) !== null, "a time as HH:MM, 24-hour");
const args = z.object({
  date: z.string().refine(validCalendarDate, "a date as YYYY-MM-DD"),
  from: time,
  to: time,
  why: z.string().trim().min(1).max(80),
});
const undo = z.object({
  id: z.string().min(1).max(100),
  startIso: z.string().datetime(),
  endIso: z.string().datetime(),
  about: z.string().max(200),
});

/** Blocks out time in the calendar. No customer is attached, so nobody can be messaged about it. */
export const blockTool: ActTool<z.infer<typeof args>, z.infer<typeof undo>> = {
  name: "block_time",
  description:
    "Block out time on one day so nothing new is booked into it. No customer is attached and nobody is told.",
  permission: "act",
  changes: true,
  schema: args,
  undoSchema: undo,
  parameters: {
    type: "object",
    properties: {
      date: { type: "string", description: "The day, YYYY-MM-DD, shop time." },
      from: { type: "string", description: "Start, HH:MM in 24-hour shop time." },
      to: { type: "string", description: "End, HH:MM in 24-hour shop time." },
      why: { type: "string", description: "A few words on what it is for, in his words." },
    },
    required: ["date", "from", "to", "why"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const start = nyInstant(input.date, clockMinutes(input.from) ?? 0);
    const end = nyInstant(input.date, clockMinutes(input.to) ?? 0);
    if (end <= start)
      return {
        done: false,
        result: { blocked: false, why: "The end is not after the start. Nothing was blocked." },
      };
    const startIso = new Date(start).toISOString();
    const endIso = new Date(end).toISOString();
    // Said, not stopped: he may well mean to block over a job that is already there.
    const inTheWay = await ctx.reads
      .appointments(start - 86_400_000, end)
      .then(
        (all) =>
          all.filter((a) => Date.parse(a.startTime) < end && Date.parse(a.endTime) > start).length,
      )
      .catch(() => null);
    const id = await ctx.acts.blockTime(startIso, endIso, input.why);
    const about = `${whenText(startIso)} to ${whenText(endIso)} (${input.why})`;
    const overlap =
      inTheWay === null
        ? " Whether anything was already in that time could not be checked."
        : inTheWay > 0
          ? ` ${inTheWay} ${inTheWay === 1 ? "appointment is" : "appointments are"} already in that time and ${inTheWay === 1 ? "has" : "have"} not been touched.`
          : "";
    return {
      done: true,
      summary: `Blocked out ${about}.${overlap}`,
      undo: { id, startIso, endIso, about: about.slice(0, 200) },
    };
  },
  async reverse(how, ctx) {
    await ctx.acts.unblock(how.id, how.startIso, how.endIso);
    return `Unblocked ${how.about}.`;
  },
};
