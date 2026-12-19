import { z } from "zod";
import type { ActTool } from "../registry.server";
import { pickOne } from "./who";

const args = z.object({ name: z.string().trim().min(2).max(80) });
const undo = z.object({
  jobId: z.string().uuid(),
  previous: z.enum(["booked", "in_bay", "drying", "ready"]),
  about: z.string().max(200),
});

/** Marks a named customer's open job finished in the app's own records. Sends nothing. */
export const finishJobTool: ActTool<z.infer<typeof args>, z.infer<typeof undo>> = {
  name: "mark_job_finished",
  description:
    "Mark a named customer's open job as finished in the app. Only the job's status changes: no text goes to the customer and no money is recorded.",
  permission: "act",
  changes: true,
  schema: args,
  undoSchema: undo,
  parameters: {
    type: "object",
    properties: { name: { type: "string", description: "The customer's name as he said it." } },
    required: ["name"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const open = (await ctx.reads.jobs()).filter((j) => j.status !== "done");
    const pick = pickOne(input.name, open, (j) => j.name);
    if ("none" in pick)
      return {
        done: false,
        result: {
          changed: false,
          why: "No open job for anyone by that name. Nothing was changed.",
        },
      };
    if ("many" in pick)
      return {
        done: false,
        result: {
          changed: false,
          moreThanOne: pick.many.map((j) => ({
            customer: j.name,
            car: j.vehicle,
            service: j.service,
            status: j.status,
          })),
          why: "More than one open job matches. Nothing was changed. Ask him which.",
        },
      };
    const job = pick.one;
    const previous = undo.shape.previous.parse(await ctx.acts.finishJob(job.id));
    const about = [job.name, job.vehicle, job.service].filter(Boolean).join(", ");
    return {
      done: true,
      summary: `Marked the job finished: ${about}. No text went to the customer.`,
      undo: { jobId: job.id, previous, about: about.slice(0, 200) },
    };
  },
  async reverse(how, ctx) {
    await ctx.acts.reopenJob(how.jobId, how.previous);
    return `Reopened the job: ${how.about}.`;
  },
};
