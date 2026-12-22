import { z } from "zod";
import { unansweredSince, waitingLabel } from "@/lib/owner/inbox";
import { WAITING_HEADINGS } from "@/lib/owner/waiting";
import type { LookTool } from "../registry.server";
import { whenText } from "./when";
import { pickOne } from "./who";

const none = z.object({});
const LIMIT_NOTE =
  "Only the most recent conversations are checked, the same ones Waiting shows. Text messages only: calls are not in here.";

/**
 * The "Reply" group on Waiting: customers who wrote and no person has answered,
 * longest wait first. Looks only. The same rule as the screen (unansweredSince),
 * so a website booking request is never listed here as well as under bookings.
 */
export const waitingTool: LookTool<z.infer<typeof none>> = {
  name: "waiting_on_reply",
  description:
    "Customers who wrote a message and have not had a reply from a person yet: the Reply group on the Waiting screen. Longest wait first. Someone who only asked for a time through the website is a booking request and is not here.",
  permission: "act",
  changes: false,
  schema: none,
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(_args, ctx) {
    const all = await ctx.reads.conversations(ctx.now);
    const waiting = all
      .map((c) => ({ c, since: unansweredSince(c) }))
      .filter((x): x is { c: (typeof all)[number]; since: string } => x.since !== null)
      .map((x) => ({ ...x, min: Math.max(0, Math.floor((ctx.now - Date.parse(x.since)) / 60000)) }))
      .sort((a, b) => b.min - a.min);
    return {
      group: WAITING_HEADINGS.reply,
      waiting: waiting.map(({ c, since, min }) => ({
        customer: c.name,
        phone: c.phone,
        since: whenText(since),
        waited: waitingLabel(min),
        theirLastMessage: c.lastDirection === "inbound" ? c.preview : null,
        anAutomaticNoticeWentOut: c.standing?.notice ?? false,
      })),
      waitingCount: waiting.length,
      note: `An automatic notice is not a reply. Booking requests from the website are not in here: they are under bookings. ${LIMIT_NOTE}`,
    };
  },
};

const replied = z.object({ name: z.string().trim().min(2).max(80) });

/** Whether one named person has written back, and when. Looks only. */
export const repliedTool: LookTool<z.infer<typeof replied>> = {
  name: "has_replied",
  description:
    "Whether a named customer has written back, when they last wrote, what they said, and when the shop last wrote to them.",
  permission: "act",
  changes: false,
  schema: replied,
  parameters: {
    type: "object",
    properties: { name: { type: "string", description: "The customer's name as he said it." } },
    required: ["name"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const all = await ctx.reads.conversations(ctx.now);
    const pick = pickOne(args.name, all, (c) => c.name);
    if ("none" in pick)
      return {
        found: false,
        note: `Nobody by that name in the conversations checked. ${LIMIT_NOTE}`,
      };
    if ("many" in pick)
      return {
        found: false,
        moreThanOne: pick.many.map((c) => ({ customer: c.name, phone: c.phone })),
        note: "More than one person matches. Ask him which.",
      };
    const c = pick.one;
    const thread = await ctx.reads.thread(c.id);
    const theirs = thread.filter((m) => m.direction === "inbound");
    const ours = thread.filter((m) => m.direction === "outbound");
    const lastTheirs = theirs[theirs.length - 1] ?? null;
    const lastOurs = ours[ours.length - 1] ?? null;
    const lastPerson = [...ours].reverse().find((m) => !m.automatic) ?? null;
    return {
      found: true,
      customer: c.name,
      phone: c.phone,
      theyLastWrote: lastTheirs ? whenText(lastTheirs.at) : null,
      whatTheySaid: lastTheirs ? lastTheirs.body.slice(0, 400) : null,
      shopLastWrote: lastOurs ? whenText(lastOurs.at) : null,
      shopLastMessageWasAutomatic: lastOurs ? !!lastOurs.automatic : null,
      aPersonLastWrote: lastPerson ? whenText(lastPerson.at) : null,
      repliedSinceAPersonWrote:
        lastTheirs && lastPerson ? lastTheirs.at > lastPerson.at : lastTheirs ? true : false,
      note: "Only the last 50 text messages with them are read. Calls are not in here.",
    };
  },
};
