// A phone call he answered, written down in his own words and kept against a
// person. It lives in the app's own records and goes nowhere else: no contact
// is created or changed in the messages system (a create there cannot be taken
// back, and whether it sets off an automatic message to that person is not
// established), and nothing reaches a customer. So it runs without asking, and
// undo takes it back.
//
// Who it is kept against: somebody on file when the call clearly matches one,
// by phone number, or by their whole name and nobody else's. Otherwise it is
// kept under the name he gave as somebody new. It is never guessed onto a
// person, and a call is never lost for want of a match.
import { z } from "zod";
import { customerKey } from "@/lib/owner/customer";
import { lastTen } from "@/lib/messaging/consent";
import type { ActTool, LookTool } from "../registry.server";
import type { PersonOnFile } from "../reads.server";
import { whenText } from "./when";
import { nameMatches, sameName } from "./who";

const callUndo = z.object({ id: z.string().uuid(), about: z.string().max(200) });

const callArgs = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().max(30).nullable(),
  wanted: z.string().trim().min(1).max(600),
  toldThem: z.string().trim().max(600).nullable(),
});

const digits = (p: string | null) => {
  const d = lastTen(p ?? "");
  return d.length === 10 ? d : null;
};
const pretty = (d: string) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;

export const logCallTool: ActTool<z.infer<typeof callArgs>, z.infer<typeof callUndo>> = {
  name: "log_call",
  description:
    "Write down a phone call he answered: who rang, what they want and what he told them, in his words. Kept inside the app against that person; nobody is contacted. Do it straight away when he tells you about a call.",
  permission: "act",
  changes: true,
  schema: callArgs,
  undoSchema: callUndo,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "Who rang, as he said their name." },
      phone: {
        type: ["string", "null"],
        description: "Their phone number, only if he gave it. Otherwise null.",
      },
      wanted: { type: "string", description: "What they want, in his words." },
      toldThem: {
        type: ["string", "null"],
        description: "What he told them, in his words. Null if he did not say.",
      },
    },
    required: ["name", "phone", "wanted", "toldThem"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const phone = digits(args.phone);
    // Looking for them is best effort: a call is written down even when it can't be done.
    let onFile: PersonOnFile | null = null;
    let looked = true;
    try {
      const byPhone = phone
        ? (await ctx.reads.people(phone)).filter((p) => digits(p.phone) === phone)
        : [];
      if (byPhone.length === 1) onFile = byPhone[0] ?? null;
      else if (byPhone.length === 0) {
        const byName = (await ctx.reads.people(args.name)).filter((p) =>
          sameName(p.name, args.name),
        );
        if (
          byName.length === 1 &&
          (!phone ||
            !digits(byName[0]?.phone ?? null) ||
            digits(byName[0]?.phone ?? null) === phone)
        )
          onFile = byName[0] ?? null;
      }
    } catch {
      looked = false;
    }
    const name = onFile?.name ?? args.name;
    const number = phone ?? digits(onFile?.phone ?? null);
    const body = [
      `Wanted: ${args.wanted}`,
      ...(args.toldThem ? [`You said: ${args.toldThem}`] : []),
      ...(number ? [`Phone: ${pretty(number)}`] : []),
      onFile ? "On file." : "Not on file: kept under the name you gave.",
    ].join("\n");
    const id = await ctx.keep({
      kind: "call",
      customerKey: customerKey({ name, phone: number, email: onFile?.email ?? null }),
      customerName: name,
      body,
      dueAt: null,
    });
    const where = onFile
      ? `${name} is on file, so it's kept with them.`
      : looked
        ? `Nobody on file clearly matches, so it's kept under ${name} as someone new.`
        : `I couldn't check who's on file just now, so it's kept under ${name} as you gave it.`;
    return {
      done: true,
      summary: `Logged the call from ${name}. ${where}`,
      undo: { id, about: name },
    };
  },
  async reverse(undo, ctx) {
    await ctx.setKeptRemoved(undo.id, true);
    return `Removed the call logged from ${undo.about}.`;
  },
};

const callsArgs = z.object({ name: z.string().trim().max(80).nullable() });

/** The calls he has had written down. Looks only. */
export const callsTool: LookTool<z.infer<typeof callsArgs>> = {
  name: "calls_logged",
  description:
    "The phone calls he has told you about and had written down, newest first. Optionally for one named person. Only calls he logged himself: the phone system's own call records are not in here.",
  permission: "act",
  changes: false,
  schema: callsArgs,
  parameters: {
    type: "object",
    properties: {
      name: { type: ["string", "null"], description: "A name to narrow to, or null for all." },
    },
    required: ["name"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const all = await ctx.kept("call");
    const rows = args.name
      ? all.filter((k) => !!k.customerName && nameMatches(args.name ?? "", k.customerName))
      : all;
    return {
      count: rows.length,
      calls: rows.slice(0, 50).map((k) => ({
        from: k.customerName,
        what: k.body,
        logged: whenText(k.createdAt),
      })),
      note: "Only calls he logged with you. Nothing here was heard or recorded by the app.",
    };
  },
};
