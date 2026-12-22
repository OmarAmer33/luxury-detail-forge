import { z } from "zod";
import { MISSED_HEADING, WAITING_HEADINGS, isMissed } from "@/lib/owner/waiting";
import type { LookTool } from "../registry.server";
import { appointmentLine, whenText } from "./when";

const schema = z.object({});

/** Upcoming appointments nobody has confirmed yet. Reads only. */
export const unconfirmedTool: LookTool<z.infer<typeof schema>> = {
  name: "unconfirmed_upcoming",
  description:
    "Appointments that are still to come and have not been confirmed yet, soonest first. Also says how many unconfirmed ones have had their time go by.",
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
      // The Waiting screen's own line (isMissed), so this never calls a request
      // missed while the screen still counts it under "Confirm a booking".
      timeJustPassedStillToConfirm: all.filter(
        (r) => Date.parse(r.startTime) < ctx.now && !isMissed(r, ctx.now),
      ).length,
      missedCloseTheseOut: all.filter((r) => isMissed(r, ctx.now)).length,
      note: `The time asked for is a request, not a booking. upcoming and timeJustPassedStillToConfirm together are "${WAITING_HEADINGS.confirm}" on the Waiting screen. missedCloseTheseOut is requests whose time went by more than two days ago: they are listed under "${MISSED_HEADING}" on Waiting and are not in the waiting count.`,
    };
  },
};
