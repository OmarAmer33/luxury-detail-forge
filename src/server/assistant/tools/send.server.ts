// Sending to a customer: a text, or a quote. Both are "confirm": they reach a
// customer, the shop pays for each text, a quote carries an amount, and
// neither can be taken back. Each tool has a preview that only looks, and an
// execute the registry runs after his yes and at no other time.
//
// Who may be texted, and nothing wider than this:
// - about their own open quote: a customer with a quote that is still open may
//   be sent the app's fixed check-in about that quote, and no other wording.
//   Recorded as "open_quote".
// - anything else: only a number whose latest website booking ticked the box
//   to be texted. Recorded as "website_booking".
// Nobody else is texted, and the question names who was left out and why.
import { z } from "zod";
import {
  MAX_SENDS_PER_YES,
  QUOTE_GOES,
  SENT_STAYS_SENT,
  TEXTS_CHARGED,
  textParts,
} from "@/lib/assistant/contract";
import { cleanReply } from "@/lib/owner/inbox";
import { heldBy, holdLine } from "@/lib/owner/holds";
import { hasTextConsent, lastTen } from "@/lib/messaging/consent";
import {
  SIZE_LABELS,
  buildDraftLines,
  chaseList,
  chaseMessage,
  formatCents,
  isFinished,
  quoteState,
  sendBlockers,
  splitServices,
  totals,
  type QuoteLine,
  type SentQuote,
} from "@/lib/owner/quotes";
import type { ServiceHold } from "@/lib/owner/holds";
import type { ConfirmTool } from "../registry.server";
import { pickOne } from "./who";

/** One full stop at the end: a reason that already ends its sentence gets no second one. */
export const stop = (why: string) => (/[.!?]\s*$/.test(why) ? why.trimEnd() : `${why.trimEnd()}.`);

const name = z.string().trim().min(2).max(80);
const ends = (phone: string) => `ends ${lastTen(phone).slice(-4)}`;
const and = (items: readonly string[]) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** A quote the customer has and has not answered: not accepted, not expired, not invoiced. */
export const isOpenQuote = (q: SentQuote, now: number): boolean =>
  !isFinished(q, now) && quoteState(q, now) !== "accepted";

const textArgs = z.object({
  about: z.enum(["their_quote", "something_else"]),
  names: z.array(name).min(1).max(MAX_SENDS_PER_YES).nullable(),
  text: z.string().trim().min(1).max(600).nullable(),
});
export type TextBasis = "open_quote" | "website_booking";
type TextPlan = {
  messages: { name: string; contactId: string; phone: string; body: string; basis: TextBasis }[];
  /** Not sent, with the number or "" and the reason. */
  left: { name: string; phone: string; body: string; why: string; held: boolean }[];
};

export const sendMessageTool: ConfirmTool<z.infer<typeof textArgs>, TextPlan> = {
  name: "send_message",
  description:
    "Text one or more named customers. about their_quote sends the app's own check-in about that customer's open quote (names null means every quote that has gone quiet). about something_else sends his own words, given in text. He is asked once before anything goes.",
  permission: "confirm",
  footer: TEXTS_CHARGED,
  noUndo: SENT_STAYS_SENT,
  schema: textArgs,
  parameters: {
    type: "object",
    properties: {
      about: {
        type: "string",
        enum: ["their_quote", "something_else"],
        description:
          "their_quote: a check-in about the quote that customer already has. something_else: any other message.",
      },
      names: {
        type: ["array", "null"],
        items: { type: "string" },
        description:
          "The customers, by name as he said them. Null only with their_quote, to mean every quote that has gone quiet.",
      },
      text: {
        type: ["string", "null"],
        description:
          "For something_else: the message word for word as he wants it sent. Null for their_quote, which uses the app's own wording.",
      },
    },
    required: ["about", "names", "text"],
    additionalProperties: false,
  },
  async preview(args, ctx) {
    const check = await ctx.reads.sendCheck();
    if (!check.textsOn)
      throw new Error("Texting from here is switched off, so nothing would be sent.");
    const plan: TextPlan = { messages: [], left: [] };
    const leave = (who: string, why: string, phone = "", body = "", held = false) =>
      plan.left.push({ name: who, phone, body, why, held });
    const place = (m: TextPlan["messages"][number]) => {
      if (check.phoneClear(m.phone)) plan.messages.push(m);
      else leave(m.name, "held back, their number isn't on the test list", m.phone, m.body, true);
    };

    if (args.about === "their_quote") {
      if (args.text)
        throw new Error("A check-in about a quote uses the app's own wording. Leave text out.");
      const open = (await ctx.reads.books()).quotes.filter((q) => isOpenQuote(q, ctx.now));
      const targets: SentQuote[] = [];
      if (!args.names) targets.push(...chaseList(open, ctx.now));
      else
        for (const said of args.names) {
          const pick = pickOne(said, open, (q) => q.customer);
          if ("many" in pick)
            throw new Error(
              `More than one open quote matches ${said}: ${pick.many.map((q) => `${q.customer}, quote ${q.number}`).join("; ")}. Ask him which.`,
            );
          if ("none" in pick) leave(said, "no open quote on file for them");
          else targets.push(pick.one);
        }
      if (targets.length > MAX_SENDS_PER_YES)
        throw new Error(
          `That is ${targets.length} quotes. At most ${MAX_SENDS_PER_YES} texts go at once. Ask him which ones.`,
        );
      for (const q of targets) {
        const body = chaseMessage(q);
        const key = lastTen(q.phone);
        if (key.length !== 10) {
          leave(q.customer, "no phone number on their quote", "", body);
          continue;
        }
        // The text goes to a contact on file, so one with that same number has to exist.
        const contact = (await ctx.reads.people(q.customer)).find((p) => lastTen(p.phone) === key);
        if (!contact?.phone) {
          leave(
            q.customer,
            "nobody in your messages has the number on their quote",
            q.phone ?? "",
            body,
          );
          continue;
        }
        place({
          name: q.customer,
          contactId: contact.contactId,
          phone: contact.phone,
          body,
          basis: "open_quote",
        });
      }
    } else {
      const body = cleanReply(args.text ?? "");
      if (!body) throw new Error("There is no message to send. Ask him what it should say.");
      if (!args.names) throw new Error("Ask him who it goes to.");
      const consent = await ctx.reads.consent();
      for (const said of args.names) {
        const pick = pickOne(said, await ctx.reads.people(said), (p) => p.name);
        if ("many" in pick)
          throw new Error(
            `More than one person on file matches ${said}: ${pick.many.map((p) => [p.name, p.phone].filter(Boolean).join(" ")).join("; ")}. Ask him which.`,
          );
        if ("none" in pick) {
          leave(said, "nobody on file by that name");
          continue;
        }
        const who = pick.one;
        if (!who.phone || lastTen(who.phone).length !== 10) {
          leave(who.name, "no phone number on file", "", body);
          continue;
        }
        if (!hasTextConsent(who.phone, consent)) {
          leave(who.name, "no permission to text on file", who.phone, body);
          continue;
        }
        place({
          name: who.name,
          contactId: who.contactId,
          phone: who.phone,
          body,
          basis: "website_booking",
        });
      }
    }

    const notSending = plan.left.map((l) => `Not sending to ${l.name}: ${stop(l.why)}`);
    if (plan.messages.length === 0)
      throw new Error(`Nothing would be sent. ${notSending.join(" ") || "Nobody matched."}`);
    const n = plan.messages.length;
    const parts = plan.messages.reduce((sum, m) => sum + textParts(m.body), 0);
    const line = [
      `Send ${n} ${n === 1 ? "text" : "texts"}, by text message:`,
      ...plan.messages.map((m) => `${m.name}, ${ends(m.phone)}: "${m.body}"`),
      ...notSending,
      parts === n
        ? `That is ${n} charged ${n === 1 ? "text" : "texts"}.`
        : `These run long, so they are charged as ${parts} parts.`,
    ].join("\n");
    return {
      line,
      plan,
      ...(args.about === "something_else" ? { words: args.text ?? "" } : {}),
    };
  },
  async execute(plan, ctx) {
    const sent: string[] = [];
    const not: string[] = [];
    let unsure = false;
    for (const l of plan.left) {
      await ctx.sends.skipped({
        kind: "text",
        channel: "sms",
        name: l.name,
        recipient: l.phone,
        body: l.body,
        outcome: l.held ? "held" : "skipped",
        why: l.why,
      });
      not.push(`Not sent to ${l.name}: ${stop(l.why)}`);
    }
    for (const m of plan.messages) {
      const end = await ctx.sends.text(m);
      if (end.state === "sent") sent.push(m.name);
      else not.push(`Not sent to ${m.name}: ${stop(end.why)}`);
      if (end.state === "unsure") unsure = true;
    }
    return {
      line: [sent.length ? `Sent a text to ${and(sent)}.` : "No text was sent.", ...not].join("\n"),
      // "Unsure" counts: something may have reached a customer.
      changed: sent.length > 0 || unsure,
    };
  },
};

const quoteArgs = z.object({
  name,
  email: z.string().trim().email().max(200).nullable(),
  service: z.string().trim().min(1).max(200),
  size: z.enum(["car", "suv", "xl"]),
});
type QuotePlan = {
  name: string;
  email: string;
  newToWave: boolean;
  lines: QuoteLine[];
  holds: ServiceHold[];
  totalCents: number;
  summary: string;
};

export const sendQuoteTool: ConfirmTool<z.infer<typeof quoteArgs>, QuotePlan> = {
  name: "send_quote",
  description:
    "Write a quote from his own price list and have Wave email it to a named customer. Needs the service and the vehicle size he said. Refuses when a service has no price on his list. He is asked once before anything goes.",
  permission: "confirm",
  footer: QUOTE_GOES,
  noUndo: SENT_STAYS_SENT,
  schema: quoteArgs,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The customer's name as he said it." },
      email: {
        type: ["string", "null"],
        description:
          "Their email address, only if he gave it. Otherwise null: it is read from Wave.",
      },
      service: {
        type: "string",
        description: 'The service, or several joined with " + ". Use the names price_for knows.',
      },
      size: {
        type: "string",
        enum: ["car", "suv", "xl"],
        description:
          "The size he said: car, suv, or xl (large SUV or truck). Ask him if he did not say. Never guess it.",
      },
    },
    required: ["name", "email", "service", "size"],
    additionalProperties: false,
  },
  async preview(args, ctx) {
    const check = await ctx.reads.sendCheck();
    if (!check.quotesOn)
      throw new Error("Sending quotes from here is switched off, so nothing would be sent.");
    const [map, holds, list, customers] = await Promise.all([
      ctx.reads.priceMap(),
      ctx.reads.holds(),
      ctx.reads.priceList(),
      ctx.reads.waveCustomers(),
    ]);
    const known = [...new Set(map.map((r) => r.service))];
    // Only the spelling is matched to his list here; the price is the engine's.
    const service = splitServices(args.service)
      .map((part) => known.find((k) => k.toLowerCase() === part.toLowerCase()) ?? part)
      .join(" + ");
    const hold = heldBy(service, holds);
    if (hold) throw new Error(`${holdLine(hold)} Nothing was sent.`);
    const lines = buildDraftLines(service, args.size, map, list);
    const unpriced = lines.filter((l) => l.unitCents === null || !l.productId);
    if (unpriced.length)
      throw new Error(
        `There is no price on your list for ${and(unpriced.map((l) => l.name))}. Nothing was sent. It can be quoted once it is on your price list in Wave.`,
      );
    const pick = pickOne(args.name, customers, (c) => c.name);
    if ("many" in pick)
      throw new Error(
        `More than one customer in Wave matches: ${pick.many.map((c) => [c.name, c.email].filter(Boolean).join(" ")).join("; ")}. Ask him which.`,
      );
    const onFile = "one" in pick ? pick.one : null;
    const email = (args.email ?? onFile?.email ?? "").trim();
    if (!email)
      throw new Error(
        onFile
          ? `${onFile.name} has no email address in Wave. Ask him for it.`
          : "Nobody by that name is in Wave, and no email address was given. Ask him for their email address.",
      );
    const blockers = sendBlockers(lines, email, holds);
    if (blockers.length) throw new Error(`${blockers[0]} Nothing was sent.`);
    if (!check.emailClear(email))
      throw new Error(
        "That address isn't on the test list, so the quote would be held back. Nothing was sent.",
      );
    const who = onFile?.name ?? args.name;
    // A customer under another address is a different record: this one is added.
    const newToWave = !customers.some((c) => c.email?.toLowerCase() === email.toLowerCase());
    const t = totals(lines);
    const body = [
      ...lines.map((l) => `${l.name}: ${formatCents((l.unitCents ?? 0) * l.quantity)}`),
      `State tax: ${formatCents(t.tax)}`,
      `Total: ${formatCents(t.total)}`,
    ];
    return {
      line: [
        `Send this quote to ${who} at ${email}, by email (${SIZE_LABELS[args.size]}):`,
        ...body,
        "No deposit is asked for.",
        ...(newToWave ? [`${who} is added to Wave as a customer.`] : []),
      ].join("\n"),
      plan: {
        name: who,
        email,
        newToWave,
        lines,
        holds,
        totalCents: t.total,
        summary: body.join("\n"),
      },
    };
  },
  async execute(plan, ctx) {
    const end = await ctx.sends.quote(plan);
    if (end.state === "sent")
      return `Sent ${plan.name} the quote${end.number ? ` (${end.number})` : ""} for ${formatCents(plan.totalCents)}, to ${plan.email}.`;
    return {
      line: `The quote was not sent to ${plan.name}: ${stop(end.why)}`,
      changed: end.state === "unsure",
    };
  },
};
