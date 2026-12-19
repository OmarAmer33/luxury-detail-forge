import { z } from "zod";
import { standingOf, waitingLabel, waitingMinutes } from "@/lib/owner/inbox";
import type { LookTool } from "../registry.server";
import { whenText } from "./when";
import { pickOne } from "./who";

const none = z.object({});
const LIMIT_NOTE =
  "Only the most recent conversations are checked, the same ones the Inbox shows. Text messages only: calls are not in here.";

/** Customers still waiting on a person to reply, longest wait first. Looks only. */
export const waitingTool: LookTool<z.infer<typeof none>> = {
  name: "waiting_on_reply",
  description:
    "Customers who wrote, or asked for a time through the website, and have not had a reply from a person yet. Longest wait first.",
  permission: "act",
  changes: false,
  schema: none,
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(_args, ctx) {
    const all = await ctx.reads.conversations(ctx.now);
    const waiting = all
      .map((c) => ({ c, min: waitingMinutes(c, ctx.now) }))
      .filter((x): x is { c: (typeof all)[number]; min: number } => x.min !== null)
      .sort((a, b) => b.min - a.min);
    return {
      waiting: waiting.map(({ c, min }) => {
        const s = standingOf(c);
        return {
          customer: c.name,
          phone: c.phone,
          since: whenText(s.askedAt ?? c.lastAt),
          waited: waitingLabel(min),
          theyDid:
            s.ask === "requested" ? "asked for a time through the website" : "wrote a message",
          theirLastMessage: c.lastDirection === "inbound" ? c.preview : null,
          anAutomaticNoticeWentOut: s.notice,
        };
      }),
      waitingCount: waiting.length,
      note: `An automatic notice is not a reply. ${LIMIT_NOTE}`,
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
