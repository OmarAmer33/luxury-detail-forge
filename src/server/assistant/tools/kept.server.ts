// Things the assistant keeps for him inside the app: a note about a customer,
// a reminder, a reply written but not sent. They live in the app's own
// records and go nowhere else, so nothing here can reach a customer.
import { z } from "zod";
import { validCalendarDate } from "@/lib/owner/calendar";
import { customerKey } from "@/lib/owner/customer";
import { cleanReply } from "@/lib/owner/inbox";
import { nyInstant } from "@/lib/owner/time";
import type { ActTool, LookTool } from "../registry.server";
import { whenText } from "./when";
import { clockMinutes, nameMatches, pickOne } from "./who";

const keptUndo = z.object({ id: z.string().uuid(), about: z.string().max(200) });
type KeptUndo = z.infer<typeof keptUndo>;

const noteArgs = z.object({
  name: z.string().trim().min(2).max(80),
  note: z.string().trim().min(1).max(1000),
});

export const noteTool: ActTool<z.infer<typeof noteArgs>, KeptUndo> = {
  name: "add_customer_note",
  description:
    "Keep a note about a named customer, in his own words. It stays inside the app and the customer never sees it.",
  permission: "act",
  changes: true,
  schema: noteArgs,
  undoSchema: keptUndo,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The customer's name as he said it." },
      note: { type: "string", description: "The note, in his words." },
    },
    required: ["name", "note"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const pick = pickOne(args.name, await ctx.reads.people(args.name), (p) => p.name);
    if ("none" in pick)
      return {
        done: false,
        result: { saved: false, why: "Nobody on file by that name. Nothing was saved." },
      };
    if ("many" in pick)
      return {
        done: false,
        result: {
          saved: false,
          moreThanOne: pick.many.map((p) => ({ customer: p.name, phone: p.phone })),
          why: "More than one person matches. Nothing was saved. Ask him which.",
        },
      };
    const who = pick.one;
    const id = await ctx.keep({
      kind: "note",
      customerKey: customerKey({ name: who.name, phone: who.phone }),
      customerName: who.name,
      body: args.note,
      dueAt: null,
    });
    return {
      done: true,
      summary: `Saved a note about ${who.name}.`,
      undo: { id, about: who.name },
    };
  },
  async reverse(undo, ctx) {
    await ctx.setKeptRemoved(undo.id, true);
    return `Removed the note about ${undo.about}.`;
  },
};

const date = z.string().refine(validCalendarDate, "a date as YYYY-MM-DD");
const reminderArgs = z.object({
  what: z.string().trim().min(1).max(500),
  date,
  time: z.string().refine((t) => clockMinutes(t) !== null, "a time as HH:MM, 24-hour"),
});

export const reminderTool: ActTool<z.infer<typeof reminderArgs>, KeptUndo> = {
  name: "set_reminder",
  description:
    "Keep a reminder for him that shows at the top of this screen once its time comes. It is not sent anywhere.",
  permission: "act",
  changes: true,
  schema: reminderArgs,
  undoSchema: keptUndo,
  parameters: {
    type: "object",
    properties: {
      what: { type: "string", description: "What to remind him of, in his words." },
      date: { type: "string", description: "The day, YYYY-MM-DD, shop time." },
      time: {
        type: "string",
        description:
          "The time, HH:MM in 24-hour shop time. Use 09:30 if he gave a day and no time.",
      },
    },
    required: ["what", "date", "time"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const due = nyInstant(args.date, clockMinutes(args.time) ?? 0);
    if (due <= ctx.now)
      return {
        done: false,
        result: { saved: false, why: "That time has already gone by. Nothing was saved." },
      };
    const dueAt = new Date(due).toISOString();
    const id = await ctx.keep({
      kind: "reminder",
      customerKey: null,
      customerName: null,
      body: args.what,
      dueAt,
    });
    const when = whenText(dueAt);
    return {
      done: true,
      summary: `Reminder kept for ${when}: ${args.what}. It shows on this screen from then; it is not sent to you.`,
      undo: { id, about: `${when}: ${args.what}`.slice(0, 200) },
    };
  },
  async reverse(undo, ctx) {
    await ctx.setKeptRemoved(undo.id, true);
    return `Removed the reminder for ${undo.about}.`;
  },
};

const draftArgs = z.object({
  name: z.string().trim().min(2).max(80),
  text: z.string().trim().min(1).max(1000),
});

export const draftTool: ActTool<z.infer<typeof draftArgs>, KeptUndo> = {
  name: "draft_reply",
  description:
    "Keep the wording of a reply to a named customer without sending it. Nothing is sent; he sends it himself from the Inbox.",
  permission: "act",
  changes: true,
  schema: draftArgs,
  undoSchema: keptUndo,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The customer's name as he said it." },
      text: { type: "string", description: "The reply, word for word as it should read." },
    },
    required: ["name", "text"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const text = cleanReply(args.text);
    if (!text)
      return {
        done: false,
        result: { saved: false, why: "The reply is empty or too long. Nothing was saved." },
      };
    const pick = pickOne(args.name, await ctx.reads.conversations(ctx.now), (c) => c.name);
    if ("none" in pick)
      return {
        done: false,
        result: {
          saved: false,
          why: "No conversation with anyone by that name. Nothing was saved.",
        },
      };
    if ("many" in pick)
      return {
        done: false,
        result: {
          saved: false,
          moreThanOne: pick.many.map((c) => ({ customer: c.name, phone: c.phone })),
          why: "More than one person matches. Nothing was saved. Ask him which.",
        },
      };
    const who = pick.one;
    const id = await ctx.keep({
      kind: "draft",
      customerKey: customerKey({ name: who.name, phone: who.phone }),
      customerName: who.name,
      body: text,
      dueAt: null,
    });
    return {
      done: true,
      summary: `Kept a draft reply to ${who.name}. It has not been sent. To send it, open their conversation in the Inbox and send it yourself.`,
      undo: { id, about: who.name },
    };
  },
  async reverse(undo, ctx) {
    await ctx.setKeptRemoved(undo.id, true);
    return `Discarded the draft reply to ${undo.about}.`;
  },
};

const keptArgs = z.object({
  kind: z.enum(["notes", "reminders", "drafts"]),
  name: z.string().trim().max(80).nullable(),
});

/** What is being kept for him. Looks only. */
export const keptTool: LookTool<z.infer<typeof keptArgs>> = {
  name: "kept_for_me",
  description:
    "What is being kept for him in the app: notes about customers, reminders, or reply drafts not yet sent. Optionally for one named customer.",
  permission: "act",
  changes: false,
  schema: keptArgs,
  parameters: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["notes", "reminders", "drafts"] },
      name: {
        type: ["string", "null"],
        description: "A customer's name to narrow to, or null for all.",
      },
    },
    required: ["kind", "name"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const kind = args.kind === "notes" ? "note" : args.kind === "reminders" ? "reminder" : "draft";
    const all = await ctx.kept(kind);
    const rows = args.name
      ? all.filter((k) => !!k.customerName && nameMatches(args.name ?? "", k.customerName))
      : all;
    return {
      kind: args.kind,
      count: rows.length,
      items: rows.slice(0, 50).map((k) => ({
        about: k.customerName,
        text: k.body,
        ...(k.dueAt ? { dueAt: whenText(k.dueAt), due: Date.parse(k.dueAt) <= ctx.now } : {}),
        kept: whenText(k.createdAt),
      })),
      note: "A draft here has not been sent to anyone.",
    };
  },
};
