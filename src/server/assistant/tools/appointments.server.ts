// Changes to a customer's appointment. All three are "confirm": the
// appointments system sends the customer its own automatic message within
// seconds of an appointment being made or changed. That was seen on this
// account, and the toNotify switch was tested and does not stop it. Whether
// a removal does the same is not established. Each tool has a preview that only looks, and an execute
// the registry runs after his yes and at no other time.
import { z } from "zod";
import { CUSTOMER_MESSAGED } from "@/lib/assistant/contract";
import { validCalendarDate } from "@/lib/owner/calendar";
import { nyInstant, nyWall } from "@/lib/owner/time";
import type { ConfirmTool, LookContext } from "../registry.server";
import type { Appointment } from "../reads.server";
import { whenText } from "./when";
import { clockMinutes, pickOne } from "./who";

const DAY = 86_400_000;
const date = z.string().refine(validCalendarDate, "a date as YYYY-MM-DD");
const time = z.string().refine((t) => clockMinutes(t) !== null, "a time as HH:MM, 24-hour");
const name = z.string().trim().min(2).max(80);
const list = (rows: { name: string; startTime: string }[]) =>
  rows.map((r) => `${r.name}, ${whenText(r.startTime)}`).join("; ");

/** The one appointment still to come that he means, or an error that says why not. */
async function theAppointment(
  who: string,
  onDate: string | null,
  ctx: LookContext,
): Promise<Appointment> {
  const all = (await ctx.reads.appointments(ctx.now - DAY, ctx.now + 180 * DAY)).filter(
    (a) =>
      Date.parse(a.endTime) >= ctx.now &&
      (!onDate || nyWall(Date.parse(a.startTime)).date === onDate),
  );
  const pick = pickOne(who, all, (a) => a.name);
  if ("none" in pick)
    throw new Error(
      `No appointment still to come for anyone by that name${onDate ? " on that day" : ""}.`,
    );
  if ("many" in pick)
    throw new Error(`More than one appointment matches: ${list(pick.many)}. Ask him which.`);
  return pick.one;
}

async function overlapping(
  start: number,
  end: number,
  except: string | null,
  ctx: LookContext,
): Promise<string> {
  const others = (await ctx.reads.appointments(start - 3 * DAY, end)).filter(
    (a) =>
      a.id !== except &&
      a.status !== "new" &&
      Date.parse(a.startTime) < end &&
      Date.parse(a.endTime) > start,
  );
  return others.length ? ` That overlaps what is already in the calendar: ${list(others)}.` : "";
}

const bookArgs = z.object({
  name,
  service: z.string().trim().min(2).max(120),
  date,
  time,
  hours: z.number().min(0.5).max(72),
});
type BookPlan = { contactId: string; startIso: string; endIso: string; title: string; who: string };

export const bookTool: ConfirmTool<z.infer<typeof bookArgs>, BookPlan> = {
  name: "book_appointment",
  description:
    "Book a named customer who is already on file into the calendar, with the service, the day, the start time and how many hours the job takes.",
  permission: "confirm",
  footer: CUSTOMER_MESSAGED,
  closing: "it's booked",
  verb: "book",
  schema: bookArgs,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The customer's name as he said it." },
      service: { type: "string", description: "The service, in his words." },
      date: { type: "string", description: "The day, YYYY-MM-DD, shop time." },
      time: { type: "string", description: "Start, HH:MM in 24-hour shop time." },
      hours: {
        type: "number",
        description: "How long the job takes, in hours. Ask him if he did not say.",
      },
    },
    required: ["name", "service", "date", "time", "hours"],
    additionalProperties: false,
  },
  async preview(args, ctx) {
    const pick = pickOne(args.name, await ctx.reads.people(args.name), (p) => p.name);
    if ("none" in pick) throw new Error("Nobody on file by that name, so there is nobody to book.");
    if ("many" in pick)
      throw new Error(
        `More than one person on file matches: ${pick.many.map((p) => [p.name, p.phone].filter(Boolean).join(" ")).join("; ")}. Ask him which.`,
      );
    const start = nyInstant(args.date, clockMinutes(args.time) ?? 0);
    if (start <= ctx.now) throw new Error("That time has already gone by.");
    const end = start + Math.round(args.hours * 60) * 60_000;
    const startIso = new Date(start).toISOString();
    const endIso = new Date(end).toISOString();
    const who = pick.one.name;
    return {
      line: `Book ${who} for ${args.service}, ${whenText(startIso)} to ${whenText(endIso)}.${await overlapping(start, end, null, ctx)}`,
      plan: { contactId: pick.one.contactId, startIso, endIso, title: args.service, who },
    };
  },
  async execute(plan, ctx) {
    await ctx.calendar.book(plan);
    return `Booked ${plan.who}: ${plan.title}, ${whenText(plan.startIso)} to ${whenText(plan.endIso)}.`;
  },
};

const moveArgs = z.object({ name, currentDate: date.nullable(), toDate: date, toTime: time });
type MovePlan = {
  id: string;
  startIso: string;
  endIso: string;
  status: string;
  who: string;
  what: string;
};

export const moveTool: ConfirmTool<z.infer<typeof moveArgs>, MovePlan> = {
  name: "move_appointment",
  description:
    "Move a named customer's appointment that is still to come to another day and start time. It keeps its length and whether it is confirmed.",
  permission: "confirm",
  footer: CUSTOMER_MESSAGED,
  closing: "it's moved",
  verb: "move",
  schema: moveArgs,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The customer's name as he said it." },
      currentDate: {
        type: ["string", "null"],
        description: "The day it is on now, YYYY-MM-DD, if he said; else null.",
      },
      toDate: { type: "string", description: "The new day, YYYY-MM-DD, shop time." },
      toTime: { type: "string", description: "The new start, HH:MM in 24-hour shop time." },
    },
    required: ["name", "currentDate", "toDate", "toTime"],
    additionalProperties: false,
  },
  async preview(args, ctx) {
    const a = await theAppointment(args.name, args.currentDate, ctx);
    const start = nyInstant(args.toDate, clockMinutes(args.toTime) ?? 0);
    if (start <= ctx.now) throw new Error("That time has already gone by.");
    const end = start + (Date.parse(a.endTime) - Date.parse(a.startTime));
    const startIso = new Date(start).toISOString();
    if (startIso === a.startTime) throw new Error("It is already at that time.");
    return {
      line: `Move ${a.name}'s ${a.service} from ${whenText(a.startTime)} to ${whenText(startIso)}.${a.status === "new" ? " It stays unconfirmed." : ""}${await overlapping(start, end, a.id, ctx)}`,
      plan: {
        id: a.id,
        startIso,
        endIso: new Date(end).toISOString(),
        status: a.status,
        who: a.name,
        what: a.service,
      },
    };
  },
  async execute(plan, ctx) {
    await ctx.calendar.move(plan.id, plan.startIso, plan.endIso, plan.status);
    return `Moved ${plan.who}'s ${plan.what} to ${whenText(plan.startIso)}.`;
  },
};

const cancelArgs = z.object({ name, date: date.nullable() });
type CancelPlan = { id: string; who: string; what: string; was: string };

export const cancelTool: ConfirmTool<z.infer<typeof cancelArgs>, CancelPlan> = {
  name: "cancel_appointment",
  description:
    "Cancel a named customer's appointment that is still to come. It is removed from the calendar so its time is free again.",
  permission: "confirm",
  footer: CUSTOMER_MESSAGED,
  closing: "it comes off the calendar",
  verb: "remove",
  schema: cancelArgs,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The customer's name as he said it." },
      date: {
        type: ["string", "null"],
        description: "The day it is on, YYYY-MM-DD, if he said; else null.",
      },
    },
    required: ["name", "date"],
    additionalProperties: false,
  },
  async preview(args, ctx) {
    const a = await theAppointment(args.name, args.date, ctx);
    return {
      line: `Cancel ${a.name}'s ${a.service} on ${whenText(a.startTime)}. It is removed from the calendar and that is not taken back from here.`,
      plan: { id: a.id, who: a.name, what: a.service, was: a.startTime },
    };
  },
  async execute(plan, ctx) {
    await ctx.calendar.cancel(plan.id);
    return `Cancelled ${plan.who}'s ${plan.what} on ${whenText(plan.was)}. The time is free again.`;
  },
};
