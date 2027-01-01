// A quote he has been asked about, laid out to look at before he answers.
// Pure. It is built from the question's own record and from nothing else:
// nothing exists in Wave until he says yes, so there is nothing in Wave to
// read. The figures are worked out by the same functions the send path checks
// Wave against (lineFigures, totals), so what he sees here is what is sent or
// nothing is.
import { z } from "zod";
import { CONFIRM_FRESH_MS } from "@/lib/assistant/contract";
import {
  STATE_TAX_ID,
  lineFigures,
  replacesNote,
  totals,
  type QuoteDiscount,
  type QuoteLine,
} from "./quotes";

/** How long a question stays open. The same ten minutes the assistant holds to. */
export const QUESTION_FRESH_MS = CONFIRM_FRESH_MS;
/** The tools whose held plan is a whole quote. */
export const QUOTE_TOOLS = ["send_quote", "replace_quote"] as const;

const line = z.object({
  key: z.string(),
  productId: z.string().nullable(),
  name: z.string(),
  quantity: z.number().int().positive(),
  unitCents: z.number().int().nonnegative(),
  source: z.enum(["catalog", "owner"]),
  taxId: z.string().nullable(),
});
const discount = z.union([
  z.object({ kind: z.literal("amount"), cents: z.number().int().positive() }),
  z.object({ kind: z.literal("percent"), percent: z.number().positive() }),
]);
const plan = z.object({
  name: z.string(),
  email: z.string(),
  newToWave: z.boolean(),
  lines: z.array(line).min(1),
  discount: discount.nullable(),
  totalCents: z.number().int(),
  detail: z.object({ lines: z.array(z.object({ listCents: z.number().int().nullable() })) }),
  replaces: z
    .object({ id: z.string(), number: z.string(), sentOn: z.string().nullable() })
    .optional(),
});

export type SheetLine = {
  name: string;
  quantity: number;
  unitCents: number;
  /** Where the price came from. */
  source: "list" | "yours";
  /** What his price list says, when the price is his own and the list has one. */
  listCents: number | null;
  /** This line's share of the discount, in cents off. */
  discountCents: number;
  taxed: boolean;
  taxCents: number;
  totalCents: number;
};
export type QuoteSheet = {
  customer: string;
  email: string;
  newToWave: boolean;
  lines: SheetLine[];
  discount: QuoteDiscount | null;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  /** The words printed on it when it takes the place of an earlier quote. */
  replacesNote: string | null;
};
export type QuestionState = "open" | "lapsed" | "yes" | "no" | "closed";
export type QuotePreview =
  | {
      found: true;
      state: QuestionState;
      askedAt: string;
      validDays: number;
      sheets: QuoteSheet[];
      /** True when he was asked about it as a likely second quote for the same person: a yes does not send it. */
      anyway: boolean;
    }
  | { found: false; why: "none" | "not_a_quote" | "unreadable" };

/** One held quote as a sheet, or null when the record does not read as one or does not add up. */
export function quoteSheet(held: unknown): QuoteSheet | null {
  const read = plan.safeParse(held);
  if (!read.success) return null;
  const p = read.data;
  // Only State Tax or nothing is ever shown: anything else is not a quote this app makes.
  if (p.lines.some((l) => l.taxId !== null && l.taxId !== STATE_TAX_ID)) return null;
  const lines = p.lines as QuoteLine[];
  const each = lineFigures(lines, p.discount);
  const t = totals(lines, p.discount);
  // The total he was asked about has to be the total these lines come to.
  if (t.total !== p.totalCents) return null;
  return {
    customer: p.name,
    email: p.email,
    newToWave: p.newToWave,
    lines: p.lines.map((l, i) => {
      const f = each[i] ?? { gross: 0, net: 0, tax: 0, total: 0 };
      return {
        name: l.name,
        quantity: l.quantity,
        unitCents: l.unitCents,
        source: l.source === "owner" ? "yours" : "list",
        listCents: p.detail.lines[i]?.listCents ?? null,
        discountCents: f.gross - f.net,
        taxed: l.taxId === STATE_TAX_ID,
        taxCents: f.tax,
        totalCents: f.total,
      };
    }),
    discount: p.discount,
    subtotalCents: t.subtotal,
    discountCents: t.discount,
    taxCents: t.tax,
    totalCents: t.total,
    replacesNote: p.replaces ? replacesNote(p.replaces) : null,
  };
}

/** Where the question stands. A question nobody answered in ten minutes has lapsed: a yes now does nothing. */
export function questionState(
  askedAt: string,
  answer: "yes" | "no" | "dropped" | null,
  now: number,
): QuestionState {
  if (answer === "yes") return "yes";
  if (answer === "no") return "no";
  if (answer === "dropped") return "closed";
  const age = now - Date.parse(askedAt);
  return Number.isFinite(age) && age >= 0 && age <= QUESTION_FRESH_MS ? "open" : "lapsed";
}

/** Every quote held under one question, as sheets. */
export function previewOf(
  question: {
    askedAt: string;
    actions: { tool: string; plan: unknown; twin?: unknown }[];
    answer: "yes" | "no" | "dropped" | null;
  } | null,
  now: number,
  validDays: number,
): QuotePreview {
  if (!question) return { found: false, why: "none" };
  const quotes = question.actions.filter((a) =>
    (QUOTE_TOOLS as readonly string[]).includes(a.tool),
  );
  if (quotes.length === 0) return { found: false, why: "not_a_quote" };
  const sheets = quotes.map((a) => quoteSheet(a.plan));
  if (sheets.some((s) => s === null)) return { found: false, why: "unreadable" };
  return {
    found: true,
    state: questionState(question.askedAt, question.answer, now),
    askedAt: question.askedAt,
    validDays,
    sheets: sheets as QuoteSheet[],
    anyway: quotes.some((a) => a.twin !== undefined && a.twin !== null),
  };
}
