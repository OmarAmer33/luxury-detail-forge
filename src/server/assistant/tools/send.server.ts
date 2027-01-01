// Sending to a customer: a text, or a quote. Both are "confirm": they reach a
// customer, the shop pays for each text, a quote carries an amount, and
// neither can be taken back. Each tool has a preview that only looks, and an
// execute the registry runs after his yes and at no other time.
//
// Who may be texted, and nothing wider than this:
// - about their own open quote: a customer with a quote that is still open may
//   be sent one of the app's two fixed texts about that quote, and no other
//   wording: the check-in, or the link to that same quote once it has been
//   emailed. Recorded as "open_quote".
// - anything else: only a number whose latest website booking ticked the box
//   to be texted. Recorded as "website_booking".
// Nobody else is texted, and the question names who was left out and why.
// The owner's decision of 20 Dec 2026 governs: an open quote permits a text
// about that quote and nothing else; every other text needs the tick-box.
//
// A link by text is a copy of a quote the customer was already emailed. It is
// not the sending of the quote: Wave only counts its own email as that, and the
// text says the quote was emailed.
//
// A quote the customer has already received is never edited or deleted to
// change it: a new one goes out that says it replaces the earlier one, and the
// earlier one stays in Wave as it was sent (replace_quote).
//
// A quote can carry several lines. Each line's price is his price list's, or a
// figure he stated himself, read back to him as his. A discount is only ever
// one he asked for. Nothing here invents, rounds or carries over a figure.
import { waveLink } from "@/lib/owner/wave-link";
import { z } from "zod";
import {
  AGAIN_SAME,
  LINK_IS_A_COPY,
  MAX_SENDS_PER_YES,
  OLD_ONE_STAYS,
  OWN_DISCOUNT,
  OWN_FIGURE,
  QUOTE_GOES,
  SENT_STAYS_SENT,
  TEXTS_CHARGED,
  textParts,
  type Stated,
} from "@/lib/assistant/contract";
import { cleanReply } from "@/lib/owner/inbox";
import { heldBy, holdLine } from "@/lib/owner/holds";
import { hasTextConsent, lastTen } from "@/lib/messaging/consent";
import {
  SIZE_LABELS,
  STATE_TAX_ID,
  chaseList,
  chaseMessage,
  discountProblem,
  formatCents,
  usableCatalog,
  isFinished,
  quoteHas,
  quoteLinkMessage,
  quoteState,
  replacesNote,
  sendBlockers,
  statedCents,
  totals,
  type CatalogProduct,
  type MapRow,
  type QuoteDiscount,
  type QuoteLine,
  type QuoteReplaces,
  type SentQuote,
  type VehicleSize,
} from "@/lib/owner/quotes";
import type { ServiceHold } from "@/lib/owner/holds";
import type { PersonOnFile } from "../reads.server";
import type { ConfirmTool, LookContext } from "../registry.server";
import { nameMatches, pickOne, sameName } from "./who";

/** One full stop at the end: a reason that already ends its sentence gets no second one. */
export const stop = (why: string) => (/[.!?]\s*$/.test(why) ? why.trimEnd() : `${why.trimEnd()}.`);

const name = z.string().trim().min(2).max(80);
const ends = (phone: string) => `ends ${lastTen(phone).slice(-4)}`;
const and = (items: readonly string[]) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/**
 * A quote the customer has and has not answered: not accepted, not expired,
 * not invoiced, not replaced by a later one, and not one that was only saved
 * in Wave and never sent to anybody.
 */
export const isOpenQuote = (q: SentQuote, now: number): boolean => {
  const state = quoteState(q, now);
  return !isFinished(q, now) && state !== "accepted" && state !== "saved";
};

/**
 * The one contact a check-in about this quote may go to, or why there is none.
 * The number on the quote wins when it has one. Otherwise the customer is
 * looked up in the messages by email address first and then by whole name,
 * and a number is used only when exactly one person matches. Two matches, no
 * match or no number means they are left out and named. Nothing is written to
 * their record in Wave, and nobody is guessed at.
 */
async function contactFor(
  q: SentQuote,
  reads: LookContext["reads"],
): Promise<{ contact: PersonOnFile & { phone: string } } | { skip: string }> {
  const usable = (p: PersonOnFile): p is PersonOnFile & { phone: string } =>
    lastTen(p.phone).length === 10;
  const key = lastTen(q.phone);
  if (key.length === 10) {
    // The text goes to a contact on file, so one with that same number has to exist.
    const hit = (await reads.people(q.customer)).find((p) => lastTen(p.phone) === key);
    return hit && usable(hit)
      ? { contact: hit }
      : { skip: "nobody in your messages has the number on their quote" };
  }
  const email = q.email.trim().toLowerCase();
  if (email) {
    const byEmail = (await reads.people(email)).filter(
      (p) => p.email?.trim().toLowerCase() === email,
    );
    if (byEmail.length > 1)
      return { skip: "more than one person in your messages has their email address" };
    const only = byEmail[0];
    if (only)
      return usable(only)
        ? { contact: only }
        : { skip: "the person in your messages with their email address has no phone number" };
  }
  const byName = (await reads.people(q.customer)).filter((p) => sameName(p.name, q.customer));
  if (byName.length > 1) return { skip: "more than one person in your messages has that name" };
  const named = byName[0];
  if (named)
    return usable(named)
      ? { contact: named }
      : { skip: "the person in your messages by that name has no phone number" };
  return {
    skip: "no phone number on their quote, and nobody in your messages matches their email address or name",
  };
}

/** Only Wave's own customer link for a quote (the one shared check, in quotes.ts). */
export { waveLink };

const textArgs = z.object({
  about: z.enum(["their_quote", "their_quote_link", "something_else"]),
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
    "Text one or more named customers. about their_quote sends the app's own check-in about that customer's open quote (names null means every quote that has gone quiet). about their_quote_link texts them the link to the quote they were already emailed. about something_else sends his own words, given in text. He is asked once before anything goes.",
  permission: "confirm",
  footer: TEXTS_CHARGED,
  closing: "I'll text them",
  verb: "text",
  noUndo: SENT_STAYS_SENT,
  schema: textArgs,
  parameters: {
    type: "object",
    properties: {
      about: {
        type: "string",
        enum: ["their_quote", "their_quote_link", "something_else"],
        description:
          "their_quote: a check-in about the quote that customer already has. their_quote_link: the link to the quote they were already emailed, in the app's own wording. something_else: any other message.",
      },
      names: {
        type: ["array", "null"],
        items: { type: "string" },
        description:
          "The customers, by name as he said them. Null only with their_quote, to mean every quote that has gone quiet. their_quote_link always needs names.",
      },
      text: {
        type: ["string", "null"],
        description:
          "For something_else: the message word for word as he wants it sent. Null for their_quote and their_quote_link, which use the app's own wording.",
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
      else leave(m.name, "held back by test mode", m.phone, m.body, true);
    };

    const link = args.about === "their_quote_link";
    if (args.about === "their_quote" || link) {
      if (args.text)
        throw new Error("A text about a quote uses the app's own wording. Leave text out.");
      if (link && !args.names) throw new Error("Ask him whose quote to text the link for.");
      // With no name given, only customers' quotes are chased. A test record's
      // quote is reached only by naming it.
      const books = await ctx.reads.books();
      const all = (args.names ? named(books) : books.quotes).filter((q) => isOpenQuote(q, ctx.now));
      // A link is only for a quote that has gone out by email: the text says it was emailed.
      const open = link ? all.filter((q) => wentOut(q, ctx.now)) : all;
      const targets: SentQuote[] = [];
      if (!args.names) targets.push(...chaseList(open, ctx.now));
      else
        for (const said of args.names) {
          const pick = pickOne(said, open, (q) => q.customer);
          if ("many" in pick)
            throw new Error(
              `More than one open quote matches ${said}: ${pick.many.map((q) => `${q.customer}, quote ${q.number}`).join("; ")}. Ask him which.`,
            );
          if ("none" in pick)
            leave(
              said,
              link
                ? "no quote on file for them that was emailed and is still open"
                : "no open quote on file for them",
            );
          else targets.push(pick.one);
        }
      if (targets.length > MAX_SENDS_PER_YES)
        throw new Error(
          `That is ${targets.length} quotes. At most ${MAX_SENDS_PER_YES} texts go at once. Ask him which ones.`,
        );
      for (const q of targets) {
        if (link && !waveLink(q.viewUrl)) {
          leave(q.customer, `Wave gives no link for quote ${q.number}`, q.phone ?? "");
          continue;
        }
        const body = link && q.viewUrl ? quoteLinkMessage(q, q.viewUrl) : chaseMessage(q);
        const found = await contactFor(q, ctx.reads);
        if ("skip" in found) {
          leave(q.customer, found.skip, q.phone ?? "", body);
          continue;
        }
        const contact = found.contact;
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
      link
        ? `Text the quote link, ${n} ${n === 1 ? "text" : "texts"}:`
        : `${n === 1 ? "One text" : `${n} texts`} to send:`,
      ...plan.messages.map((m) => `${m.name}, ${ends(m.phone)}: "${m.body}"`),
      ...notSending,
      parts === n
        ? `That is ${n} charged ${n === 1 ? "text" : "texts"}.`
        : `These run long, so they are charged as ${parts} parts.`,
      ...(link ? [LINK_IS_A_COPY] : []),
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
  size: z.enum(["car", "suv", "xl"]).nullable(),
  lines: z
    .array(
      z.object({
        service: z.string().trim().min(1).max(120),
        price: z.string().trim().min(1).max(20).nullable(),
        use: z.enum(["list", "his"]).nullable(),
      }),
    )
    .min(1)
    .max(12),
  discount: z
    .object({ kind: z.enum(["amount", "percent"]), value: z.string().trim().min(1).max(20) })
    .nullable(),
});
type QuoteArgs = z.infer<typeof quoteArgs>;
/** One line as it is kept on the send record: the price and where it came from. */
type LineDetail = {
  name: string;
  quantity: number;
  unitCents: number;
  source: "catalog" | "owner";
  /** What his price list says for it, when it says anything. */
  listCents: number | null;
};
type QuotePlan = {
  name: string;
  email: string;
  newToWave: boolean;
  /** The size he gave, when he gave one: the email says it and nothing else about the vehicle. */
  size?: VehicleSize;
  lines: QuoteLine[];
  discount: QuoteDiscount | null;
  holds: ServiceHold[];
  totalCents: number;
  summary: string;
  detail: {
    lines: LineDetail[];
    discount: QuoteDiscount | null;
    totalCents: number;
    replaces?: QuoteReplaces;
  };
  /** The earlier quote this one takes the place of, when it replaces one. */
  replaces?: QuoteReplaces;
};

/**
 * Every quote a name he said may point at, our own test records' included.
 * Only for a quote he names: nothing listed or counted unasked uses this.
 */
const named = (books: { quotes: SentQuote[]; testQuotes: SentQuote[] }): SentQuote[] => [
  ...books.quotes,
  ...books.testQuotes,
];

const few = (names: readonly string[]) =>
  names.length <= 8
    ? names.join("; ")
    : `${names.slice(0, 8).join("; ")}; and ${names.length - 8} more`;

/**
 * What he said, matched to his price list by name. An item marked do-not-use
 * is never among the matches: not picked, not offered as a choice. When such
 * items are all that match, they come back as `retired` so the answer can say
 * why there is no price, and never as something to quote.
 */
export function matchListItem(
  said: string,
  everything: Record<string, CatalogProduct>,
):
  | { one: CatalogProduct }
  | { many: CatalogProduct[] }
  | { none: true }
  | { retired: CatalogProduct[] } {
  const pick = pickOne(said, Object.values(usableCatalog(everything)), (p) => p.name);
  if (!("none" in pick)) return pick;
  const retired = Object.values(everything).filter((p) => p.doNotUse && nameMatches(said, p.name));
  return retired.length ? { retired } : pick;
}

/**
 * One line of the quote, from what he asked for. The product is always one on
 * his price list in Wave. The price is that list's, unless he stated a figure
 * of his own, and a list price is never replaced without him choosing.
 */
function resolveLine(
  asked: QuoteArgs["lines"][number],
  i: number,
  size: VehicleSize | null,
  map: MapRow[],
  everything: Record<string, CatalogProduct>,
): { line: QuoteLine; listCents: number | null } {
  // An item marked do-not-use on his list is never picked and never offered.
  const usable = usableCatalog(everything);
  const known = [...new Set(map.map((r) => r.service))];
  const service = known.find((k) => k.toLowerCase() === asked.service.toLowerCase());
  let product: CatalogProduct | undefined;
  /** A service priced by size whose size has no set price: the list price is offered, never filled in. */
  let offerOnly = false;
  if (service) {
    if (!size)
      throw new Error(
        `${service} is priced by the size of the vehicle. Ask him the size: car, SUV, or large SUV or truck. Nothing was sent.`,
      );
    const row = map.find((r) => r.service === service && r.size === size);
    if (row?.pricing_mode === "auto" && row.wave_product_id) {
      if (everything[row.wave_product_id]?.doNotUse)
        throw new Error(
          `I can't price ${service} for that size: the item it points at on your price list, "${everything[row.wave_product_id]?.name}", is marked do not use. Nothing was sent. It can be quoted once it points at an item that is in use.`,
        );
      product = usable[row.wave_product_id];
    } else offerOnly = true;
  }
  if (!product) {
    const said = service ?? asked.service;
    const pick = matchListItem(said, everything);
    if ("many" in pick)
      throw new Error(
        `More than one item on his price list matches "${said}": ${few(pick.many.map((p) => p.name))}. Ask him which. Nothing was sent.`,
      );
    if ("retired" in pick)
      throw new Error(
        `I can't price ${said}: the only thing on your price list that matches is ${few(pick.retired.map((p) => `"${p.name}"`))}, which is marked do not use, so it can't go on a quote. Nothing was sent. Do not offer that item. It can be quoted once there is an item in use for it on your price list in Wave.`,
      );
    if ("none" in pick)
      throw new Error(
        `There is no price on your list for ${said}: nothing on your price list in Wave is called that, so it can't go on a quote. Nothing was sent. It can be quoted once it is on your price list in Wave.`,
      );
    product = pick.one;
  }
  const listed = toCentsOrNull(product.unitPrice);
  const listCents = listed && listed > 0 ? listed : null;
  const his = asked.price === null ? null : statedCents(asked.price);
  if (asked.price !== null && his === null)
    throw new Error(`"${asked.price}" is not a price. Ask him the figure. Nothing was sent.`);
  const make = (unitCents: number, source: "catalog" | "owner"): QuoteLine => ({
    key: `l${i + 1}`,
    productId: product.id,
    name: product.name,
    quantity: 1,
    unitCents,
    source,
    taxId: product.taxed ? STATE_TAX_ID : null,
  });
  if (his === null) {
    if (listCents === null)
      throw new Error(
        `There is no price on your list for ${product.name}. Ask him what to charge for it. Nothing was sent.`,
      );
    if (offerOnly && asked.use !== "list")
      throw new Error(
        `${product.name} has no set price for that size of vehicle. His price list has it at ${formatCents(listCents)}. Ask him whether to use that or a figure of his own. Nothing was sent.`,
      );
    return { line: make(listCents, "catalog"), listCents };
  }
  if (listCents === null || his === listCents)
    return { line: make(his, listCents === null ? "owner" : "catalog"), listCents };
  // He gave a figure and his list has another: never settled silently.
  if (asked.use === "list") return { line: make(listCents, "catalog"), listCents };
  if (asked.use === "his") return { line: make(his, "owner"), listCents };
  throw new Error(
    `${product.name} is ${formatCents(listCents)} on his price list and he said ${formatCents(his)}. Ask him which one goes on the quote. Nothing was sent.`,
  );
}

const toCentsOrNull = (unitPrice: string): number | null => statedCents(unitPrice);

const QUOTE_PARAMETERS = {
  name: { type: "string", description: "The customer's name as he said it." },
  email: {
    type: ["string", "null"],
    description: "Their email address, only if he gave it. Otherwise null: it is read from Wave.",
  },
  size: {
    type: ["string", "null"],
    enum: ["car", "suv", "xl", null],
    description:
      "The size he said: car, suv, or xl (large SUV or truck). Null if he did not say. Never guess it from the car.",
  },
  lines: {
    type: "array",
    description: "One entry for each service he asked for, in the order he said them.",
    items: {
      type: "object",
      properties: {
        service: {
          type: "string",
          description:
            "One service. Use a name price_for knows, or the item's name on his price list.",
        },
        price: {
          type: ["string", "null"],
          description:
            "Only a figure he said himself, in his own message, for this line, exactly as he said it. Otherwise null, and his price list is used. Never a figure of yours, never rounded, never from an earlier quote.",
        },
        use: {
          type: ["string", "null"],
          enum: ["list", "his", null],
          description:
            "Null unless he has chosen between his own figure and his list price for this line: list or his.",
        },
      },
      required: ["service", "price", "use"],
      additionalProperties: false,
    },
  },
  discount: {
    type: ["object", "null"],
    description:
      "Money off the whole quote, only when he asked for it, with the figure he said. Otherwise null.",
    properties: {
      kind: { type: "string", enum: ["amount", "percent"] },
      value: { type: "string", description: "The dollars or the percentage, as he said it." },
    },
    required: ["kind", "value"],
    additionalProperties: false,
  },
} as const;

/**
 * A quote worked out from what he asked for, and nothing sent or written
 * anywhere: every line, the discount, the customer and the address, with each
 * figure of his own marked to be read back as his. Shared by a new quote and
 * by one that replaces an earlier quote.
 */
async function buildQuote(
  args: QuoteArgs,
  ctx: LookContext,
  /** The address to use when he gave none: the one the earlier quote went to. */
  fallbackEmail: string | null = null,
) {
  const check = await ctx.reads.sendCheck();
  if (!check.quotesOn)
    throw new Error("Sending quotes from here is switched off, so nothing would be sent.");
  const [map, holds, list, customers] = await Promise.all([
    ctx.reads.priceMap(),
    ctx.reads.holds(),
    ctx.reads.priceList(),
    ctx.reads.waveCustomers(),
  ]);
  // A service on hold refuses the whole quote, whatever price was given for it.
  for (const asked of args.lines) {
    const hold = heldBy(asked.service, holds);
    if (hold) throw new Error(`${holdLine(hold)} Nothing was sent.`);
  }
  const built = args.lines.map((asked, i) => resolveLine(asked, i, args.size, map, list));
  const lines = built.map((b) => b.line);
  for (const l of lines) {
    const hold = heldBy(l.name, holds);
    if (hold) throw new Error(`${holdLine(hold)} Nothing was sent.`);
  }
  let discount: QuoteDiscount | null = null;
  if (args.discount) {
    if (args.discount.kind === "amount") {
      const cents = statedCents(args.discount.value);
      if (cents === null)
        throw new Error(`"${args.discount.value}" is not an amount. Ask him the discount.`);
      discount = { kind: "amount", cents };
    } else {
      const percent = Number(args.discount.value.replace(/\s*(%|percent|per cent)\s*$/i, ""));
      if (!Number.isFinite(percent) || Math.round(percent * 100) !== percent * 100)
        throw new Error(`"${args.discount.value}" is not a percentage. Ask him the discount.`);
      discount = { kind: "percent", percent };
    }
    const off = discountProblem(lines, discount);
    if (off) throw new Error(`${off} Nothing was sent.`);
  }
  const pick = pickOne(args.name, customers, (c) => c.name);
  if ("many" in pick)
    throw new Error(
      `More than one customer in Wave matches: ${pick.many.map((c) => [c.name, c.email].filter(Boolean).join(" ")).join("; ")}. Ask him which.`,
    );
  const onFile = "one" in pick ? pick.one : null;
  const email = (args.email ?? fallbackEmail ?? onFile?.email ?? "").trim();
  if (!email)
    throw new Error(
      onFile
        ? `${onFile.name} has no email address in Wave, and Wave can only send a quote by email. Ask him for their address.`
        : "Nobody by that name is in Wave, and no email address was given. Wave can only send a quote by email, so ask him for their address.",
    );
  const blockers = sendBlockers(lines, email, holds, discount);
  if (blockers.length) throw new Error(`${blockers[0]} Nothing was sent.`);
  if (!check.emailClear(email))
    throw new Error(
      "Test mode is on, so the quote to that address would be held back. Nothing was sent.",
    );
  const who = onFile?.name ?? args.name;
  // A customer under another address is a different record: this one is added.
  const newToWave = !customers.some((c) => c.email?.toLowerCase() === email.toLowerCase());
  const t = totals(lines, discount);
  // Every figure that is his and not his price list's is said to be his, on its own line.
  const stated: Stated[] = [];
  const body: string[] = [];
  built.forEach(({ line, listCents }) => {
    const cents = (line.unitCents ?? 0) * line.quantity;
    if (line.source !== "owner") {
      body.push(`${line.name}: ${formatCents(cents)}`);
      return;
    }
    const readBack = `${line.name}: ${formatCents(cents)} — ${OWN_FIGURE}.${
      listCents === null ? "" : ` Your price list says ${formatCents(listCents)}.`
    }`;
    body.push(readBack);
    stated.push({ what: "price", cents: line.unitCents, percent: null, readBack });
  });
  if (discount) {
    const readBack = `${
      discount.kind === "percent" ? `Discount, ${discount.percent}%` : "Discount"
    }: -${formatCents(t.discount)} — ${OWN_DISCOUNT}.`;
    body.push(readBack);
    stated.push(
      discount.kind === "percent"
        ? { what: "discount", cents: null, percent: discount.percent, readBack }
        : { what: "discount", cents: discount.cents, percent: null, readBack },
    );
  }
  body.push(`State tax: ${formatCents(t.tax)}`, `Total: ${formatCents(t.total)}`);
  const plan: QuotePlan = {
    name: who,
    email,
    newToWave,
    ...(args.size ? { size: args.size } : {}),
    lines,
    discount,
    holds,
    totalCents: t.total,
    summary: body.join("\n"),
    detail: {
      lines: built.map(({ line, listCents }) => ({
        name: line.name,
        quantity: line.quantity,
        unitCents: line.unitCents ?? 0,
        source: line.source === "owner" ? ("owner" as const) : ("catalog" as const),
        listCents,
      })),
      discount,
      totalCents: t.total,
    },
  };
  const tail = [
    "No deposit is asked for.",
    ...(newToWave ? [`${who} gets added to Wave as a customer.`] : []),
  ];
  return { who, email, size: args.size, body, tail, plan, stated };
}

/** Something he should know about a send that did go, said after it. */
const noteOf = (end: { note?: string }) => (end.note ? ` ${end.note}` : "");

export const sendQuoteTool: ConfirmTool<QuoteArgs, QuotePlan> = {
  name: "send_quote",
  description:
    "Write one quote in Wave with every line he asked for and email it to a named customer. Each line is priced from his own price list, or at a figure he said himself for that line. Money off only when he asked for it. He is asked once, shown the whole quote, before anything goes.",
  permission: "confirm",
  footer: QUOTE_GOES,
  noUndo: SENT_STAYS_SENT,
  closing: "it goes to their email",
  verb: "email",
  shows: "quote",
  quote: "new",
  schema: quoteArgs,
  parameters: {
    type: "object",
    properties: QUOTE_PARAMETERS,
    required: ["name", "email", "size", "lines", "discount"],
    additionalProperties: false,
  },
  async preview(args, ctx) {
    const q = await buildQuote(args, ctx);
    return {
      line: [
        `Got it. Quote for ${q.who}, to ${q.email}${q.size ? ` (${SIZE_LABELS[q.size]})` : ""}:`,
        ...q.body,
        ...q.tail,
      ].join("\n"),
      plan: q.plan,
      stated: q.stated,
    };
  },
  async execute(plan, ctx) {
    const end = await ctx.sends.quote(plan);
    if (end.state === "sent")
      return `Sent ${plan.name} the quote${end.number ? ` (${end.number})` : ""} for ${formatCents(plan.totalCents)}, to ${plan.email}.${noteOf(end)}`;
    return {
      line: `The quote was not sent to ${plan.name}: ${stop(end.why)}`,
      changed: end.state === "unsure",
    };
  },
};

const replaceArgs = quoteArgs.extend({
  replaces: z.string().trim().min(1).max(20).nullable(),
});
type ReplacePlan = QuotePlan & { replaces: QuoteReplaces };

const shopDay = (iso: string | undefined): string | null => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at)
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(at)
    : null;
};

/**
 * Changing a quote the customer already has. Wave has no void, an edit puts
 * the quote back to unsent under a new number, and a delete is for good. So
 * nothing is done to the earlier quote at all: a new one is written and sent
 * that says on it which quote it replaces, and the earlier one stays in Wave
 * exactly as the customer received it.
 */
export const replaceQuoteTool: ConfirmTool<z.infer<typeof replaceArgs>, ReplacePlan> = {
  name: "replace_quote",
  description:
    "Change a quote the customer was already sent: write a new quote with every line as it should now be and email it, saying on it that it replaces the earlier one. The earlier quote is not edited or deleted. Give every line of the new quote, not only what changed. He is asked once, shown the whole new quote, before anything goes.",
  permission: "confirm",
  footer: `${QUOTE_GOES} ${OLD_ONE_STAYS}`,
  noUndo: SENT_STAYS_SENT,
  closing: "the new one goes to their email",
  verb: "email",
  shows: "quote",
  quote: "new",
  schema: replaceArgs,
  parameters: {
    type: "object",
    properties: {
      ...QUOTE_PARAMETERS,
      replaces: {
        type: ["string", "null"],
        description:
          "The number of the quote being replaced, only if he said it. Otherwise null: it is found by the customer's name.",
      },
    },
    required: ["name", "email", "size", "lines", "discount", "replaces"],
    additionalProperties: false,
  },
  async preview(args, ctx) {
    const out = named(await ctx.reads.books()).filter((q) => wentOut(q, ctx.now));
    const wanted = args.replaces?.replace(/^#/, "") ?? null;
    const pick = pickOne(
      args.name,
      wanted ? out.filter((q) => q.number === wanted) : out,
      (q) => q.customer,
    );
    if ("many" in pick)
      throw new Error(
        `More than one sent quote matches ${args.name}: ${pick.many.map((q) => `${q.customer}, quote ${q.number} for ${formatCents(q.totalCents)}`).join("; ")}. Ask him which one is being replaced. Nothing was sent.`,
      );
    if ("none" in pick)
      throw new Error(
        `No quote that was sent and is still open matches ${args.name}, so there is nothing to replace. If they have not been sent one yet, send a new quote. Nothing was sent.`,
      );
    const old = pick.one;
    if (args.email && args.email.trim().toLowerCase() !== old.email.trim().toLowerCase())
      throw new Error(
        `Quote ${old.number} went to ${old.email}. A replacement goes to the same customer at that address, not a different one. Nothing was sent.`,
      );
    const replaces: QuoteReplaces = {
      id: old.id,
      number: old.number,
      sentOn: shopDay(old.events.find((e) => e.type === "sent")?.at),
    };
    const q = await buildQuote({ ...args, name: old.customer }, ctx, old.email.trim() || null);
    return {
      line: [
        `Got it. New quote for ${q.who}, to ${q.email}${q.size ? ` (${SIZE_LABELS[q.size]})` : ""}, replacing quote ${old.number} (${formatCents(old.totalCents)}):`,
        ...q.body,
        ...q.tail,
        `Printed on it: "${replacesNote(replaces)}"`,
      ].join("\n"),
      plan: {
        ...q.plan,
        replaces,
        summary: [`Replaces quote ${old.number}`, q.plan.summary].join("\n"),
        detail: { ...q.plan.detail, replaces },
      },
      stated: q.stated,
    };
  },
  async execute(plan, ctx) {
    const end = await ctx.sends.quote(plan);
    if (end.state === "sent")
      return `Sent ${plan.name} the new quote${end.number ? ` (${end.number})` : ""} for ${formatCents(plan.totalCents)}, to ${plan.email}. It says it replaces quote ${plan.replaces.number}, which is still in Wave as it was sent.${noteOf(end)}`;
    return {
      line: `The new quote was not sent to ${plan.name}, so quote ${plan.replaces.number} still stands: ${stop(end.why)}`,
      changed: end.state === "unsure",
    };
  },
};

const againArgs = z.object({
  name,
  number: z.string().trim().min(1).max(20).nullable(),
});
type AgainPlan = {
  quoteId: string;
  number: string;
  name: string;
  email: string;
  totalCents: number;
  summary: string;
};

/** A quote that went out and is still unanswered: the only kind that is emailed once more. */
export const wentOut = (q: SentQuote, now: number): boolean =>
  isOpenQuote(q, now) && (quoteHas(q, "sent") || quoteHas(q, "viewed"));

export const sendQuoteAgainTool: ConfirmTool<z.infer<typeof againArgs>, AgainPlan> = {
  name: "send_quote_again",
  description:
    "Email a customer the quote they were already sent, once more. It is the same quote; nothing on it changes. He is asked once before it goes.",
  permission: "confirm",
  footer: QUOTE_GOES,
  noUndo: SENT_STAYS_SENT,
  closing: "it goes to their email again",
  verb: "email",
  quote: "again",
  schema: againArgs,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The customer's name as he said it." },
      number: {
        type: ["string", "null"],
        description: "The quote's number, only if he said it. Otherwise null.",
      },
    },
    required: ["name", "number"],
    additionalProperties: false,
  },
  async preview(args, ctx) {
    const check = await ctx.reads.sendCheck();
    if (!check.quotesOn)
      throw new Error("Sending quotes from here is switched off, so nothing would be sent.");
    const out = named(await ctx.reads.books()).filter((q) => wentOut(q, ctx.now));
    const wanted = args.number?.replace(/^#/, "") ?? null;
    const pick = pickOne(
      args.name,
      wanted ? out.filter((q) => q.number === wanted) : out,
      (q) => q.customer,
    );
    if ("many" in pick)
      throw new Error(
        `More than one sent quote matches ${args.name}: ${pick.many.map((q) => `${q.customer}, quote ${q.number} for ${formatCents(q.totalCents)}`).join("; ")}. Ask him which. Nothing was sent.`,
      );
    if ("none" in pick)
      throw new Error(
        `No quote that was sent and is still open matches ${args.name}. Nothing was sent.`,
      );
    const q = pick.one;
    const email = q.email.trim();
    if (!email)
      throw new Error(`Quote ${q.number} has no email address on it in Wave. Nothing was sent.`);
    if (!check.emailClear(email))
      throw new Error(
        "Test mode is on, so the quote to that address would be held back. Nothing was sent.",
      );
    const body = [q.service, `Total: ${formatCents(q.totalCents)}`];
    return {
      line: [`Quote ${q.number} to ${q.customer} at ${email}, again:`, ...body, AGAIN_SAME].join(
        "\n",
      ),
      plan: {
        quoteId: q.id,
        number: q.number,
        name: q.customer,
        email,
        totalCents: q.totalCents,
        summary: [`Quote ${q.number}, sent again`, ...body].join("\n"),
      },
    };
  },
  async execute(plan, ctx) {
    const end = await ctx.sends.again(plan);
    if (end.state === "sent")
      return `Sent quote ${plan.number} for ${formatCents(plan.totalCents)} to ${plan.name} again, at ${plan.email}.${noteOf(end)}`;
    return {
      line: `Quote ${plan.number} was not sent to ${plan.name} again: ${stop(end.why)}`,
      changed: end.state === "unsure",
    };
  },
};
