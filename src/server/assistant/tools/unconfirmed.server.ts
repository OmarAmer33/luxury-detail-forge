import { z } from "zod";
import type { LookTool } from "../registry.server";
import { appointmentLine, whenText } from "./when";

const schema = z.object({});

/** Upcoming appointments nobody has confirmed yet. Reads only. */
export const unconfirmedTool: LookTool<z.infer<typeof schema>> = {
  name: "unconfirmed_upcoming",
  description:
    "Appointments that are still to come and have not been confirmed yet, soonest first. Also says how many unconfirmed ones have already gone by.",
  permission: "act",
  changes: false,
  schema,
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(_args, ctx) {
    const all = await ctx.reads.unconfirmed(ctx.now);
    const upcoming = all
      .filter((r) => Date.parse(r.startTime) >= ctx.now)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    return {
      upcoming: upcoming.map((r) => ({
        ...appointmentLine(r),
        askedOn: r.createdAt ? whenText(r.createdAt) : null,
        timeAlreadyTaken: (r.clashesWith?.length ?? 0) > 0,
      })),
      upcomingCount: upcoming.length,
      // Not hidden: these still need a new time, and Requests lists them.
      missedCount: all.length - upcoming.length,
      note: "The time asked for is a request, not a booking. missedCount is requests whose time has gone by without an answer; they are listed on the Requests screen.",
    };
  },
};
