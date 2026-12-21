// Pure mapping from what Wave returns to what the Quotes and Money screens
// show. Nothing here talks to Wave, and nothing here invents a value: what
// Wave does not say becomes a sentence in `notes`, never a guess.
import { nyInstant, nyWall } from "./time";
import {
  STATE_TAX_ID,
  markedDoNotUse,
  type CatalogProduct,
  type QuoteEvent,
  type SentQuote,
} from "./quotes";
import { notCustomer } from "./not-customers";
import type { Payment } from "./money";

export type WaveMoney = { value: string } | null;
export type WavePayment = {
  id: string;
  amount: string | null;
  paymentDate: string | null;
  createdAt: string;
  active: boolean | null;
  state: string | null;
  transactionType: string | null;
  origin?: string | null;
};
export type WaveEstimate = {
  id: string;
  estimateNumber: string | null;
  status: string;
  estimateDate: string | null;
  dueDate: string | null;
  createdAt: string;
  lastSentAt: string | null;
  lastViewedAt: string | null;
  /** Wave's own link to the estimate as the customer sees it. */
  viewUrl?: string | null;
  total: WaveMoney;
  customer: {
    name: string | null;
    email: string | null;
    phone: string | null;
    mobile: string | null;
  } | null;
  items: { product: { name: string | null } | null }[] | null;
  history: { state: string | null; timestamp: string | null }[] | null;
  payments: WavePayment[] | null;
};
export type WaveInvoice = { id: string; payments: WavePayment[] | null };
export type WaveProduct = {
  id: string;
  name: string;
  unitPrice: string | number | null;
  isSold: boolean | null;
  isArchived: boolean | null;
  defaultSalesTaxes: { id: string }[] | null;
};

/** Wave money arrives as text and can carry thousands separators: "1,284.83". */
export function waveCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(value).replace(/,/g, "").trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/**
 * The statuses that mean the customer said yes. APPROVED is not one of them:
 * in Wave an "approved" estimate is one he has saved and not yet sent (or has
 * edited since), and nobody has accepted anything.
 */
const ACCEPTED = ["ACCEPTED", "CONVERTED"];
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Skipped = { drafts: number; rejected: number; unreadable: number };

/**
 * One Wave estimate as a quote on the Quotes screen, or null with the reason
 * counted in `skipped`. The state is Wave's own status. Times are only ever
 * times Wave recorded; a step Wave reports without a time goes in `undated`.
 */
export function estimateToQuote(e: WaveEstimate, skipped: Skipped): SentQuote | null {
  if (e.status === "DRAFT") return (skipped.drafts++, null);
  if (e.status === "REJECTED") return (skipped.rejected++, null);
  if (e.status === "DELETED") return null;
  const totalCents = waveCents(e.total?.value);
  if (totalCents === null || !e.dueDate || !Number.isFinite(Date.parse(e.createdAt)))
    return (skipped.unreadable++, null);

  // "Written" is the real moment he made it. The date printed on the estimate
  // is his to set, often days ahead, so it is never used to place a quote in time.
  const events: QuoteEvent[] = [{ type: "written", at: e.createdAt }];
  const undated: QuoteEvent["type"][] = [];
  if (e.lastSentAt) events.push({ type: "sent", at: e.lastSentAt });
  // Marked as sent in Wave without Wave emailing it: sent, but with no time.
  else if (e.status === "SENT") undated.push("sent");
  if (e.lastViewedAt) events.push({ type: "viewed", at: e.lastViewedAt });
  else if (e.status === "VIEWED") undated.push("viewed");
  if (ACCEPTED.includes(e.status)) {
    const when = (e.history ?? [])
      .filter((h) => h.state === "accepted" && h.timestamp)
      .map((h) => h.timestamp as string)
      .sort()
      .pop();
    if (when) events.push({ type: "accepted", at: when });
    else undated.push("accepted");
  }
  // Wave says an estimate was turned into an invoice, or expired, but not when.
  if (e.status === "CONVERTED") undated.push("invoiced");
  if (e.status === "EXPIRED") undated.push("expired");
  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const names = [
    ...new Set((e.items ?? []).map((i) => i.product?.name?.trim()).filter((n): n is string => !!n)),
  ];
  const writtenDay = nyWall(Date.parse(e.createdAt)).date;
  return {
    id: e.id,
    number: e.estimateNumber ?? "",
    customer: e.customer?.name?.trim() || "No name in Wave",
    email: e.customer?.email?.trim() ?? "",
    service: names.length ? names.join(" + ") : "No items listed in Wave",
    phone: e.customer?.phone?.trim() || e.customer?.mobile?.trim() || null,
    totalCents,
    dueDate: e.dueDate,
    events,
    ...(undated.length ? { undated } : {}),
    ...(e.status === "APPROVED" ? { saved: true } : {}),
    ...(e.viewUrl?.trim() ? { viewUrl: e.viewUrl.trim() } : {}),
    ...(e.estimateDate && e.estimateDate !== writtenDay ? { printedDate: e.estimateDate } : {}),
  };
}

/**
 * When a payment counts. Wave gives a day, not a time. A payment entered on
 * the day it is dated uses the moment it was entered; one dated earlier counts
 * at midday on its date; one dated AHEAD counts when it was entered, so it is
 * never dropped now and never turns up again later.
 */
export function paymentInstant(p: WavePayment): string | null {
  const created = Date.parse(p.createdAt);
  if (!Number.isFinite(created)) return null;
  const day = nyWall(created).date;
  if (!p.paymentDate || !/^\d{4}-\d{2}-\d{2}$/.test(p.paymentDate) || p.paymentDate >= day)
    return new Date(created).toISOString();
  return new Date(nyInstant(p.paymentDate, 12 * 60)).toISOString();
}

/**
 * Money received. A deposit is counted once, when the customer paid it on the
 * estimate. Wave then repeats the same money on the invoice as a "customer
 * credit" (origin ESTIMATE); that repeat is left out, or it would count twice.
 */
export function paymentsFromWave(
  estimates: WaveEstimate[],
  invoices: WaveInvoice[],
): { payments: Payment[]; uncounted: number; refunds: number } {
  const payments: Payment[] = [];
  let uncounted = 0;
  let refunds = 0;
  const take = (p: WavePayment, type: string) => {
    // A negative entry is money given back; it comes off the total.
    const raw = (p.amount ?? "").trim();
    const back = raw.startsWith("-");
    const cents = waveCents(back ? raw.slice(1) : raw);
    const at = paymentInstant(p);
    if (p.active !== true || p.state !== "PAID" || p.transactionType !== type || !cents || !at)
      return void uncounted++;
    if (back) refunds++;
    payments.push({ id: p.id, amountCents: back ? -cents : cents, at });
  };
  for (const e of estimates) for (const p of e.payments ?? []) take(p, "DEPOSIT");
  for (const i of invoices)
    for (const p of i.payments ?? []) if (p.origin !== "ESTIMATE") take(p, "SALE");
  return { payments, uncounted, refunds };
}

export type WaveBooks = {
  /** Customers' quotes: what every list, count and total is made from. */
  quotes: SentQuote[];
  /**
   * Quotes written for our own test records. Never listed, counted or totalled;
   * kept apart only so one named on purpose can still be found.
   */
  testQuotes: SentQuote[];
  payments: Payment[];
  /** Shown on Money. */
  moneyNotes: string[];
  /** Shown on Quotes. */
  quoteNotes: string[];
};

export function booksFromWave(estimates: WaveEstimate[], invoices: WaveInvoice[]): WaveBooks {
  const skipped: Skipped = { drafts: 0, rejected: 0, unreadable: 0 };
  const read = estimates
    .map((e) => estimateToQuote(e, skipped))
    .filter((q): q is SentQuote => q !== null);
  const ours = (q: SentQuote) => notCustomer({ name: q.customer, phone: q.phone, email: q.email });
  const quotes = read.filter((q) => !ours(q));
  const testQuotes = read.filter(ours);
  // Refunds are not noted here: Money counts them inside its own window and
  // says which window, so the note can never cover different days than the figure.
  const { payments, uncounted } = paymentsFromWave(estimates, invoices);

  const moneyNotes = [
    "Collected is payments recorded in Wave against an invoice or a quote. Money taken another way, like a payment link on its own or cash you haven't entered, isn't counted here yet.",
    "A quote counts on the day you wrote it, not the date printed on it.",
  ];
  if (uncounted)
    moneyNotes.push(
      `${plural(uncounted, "payment entry", "payment entries")} in Wave, from any date, ${uncounted === 1 ? "isn't" : "aren't"} marked as a completed payment, so ${uncounted === 1 ? "it isn't" : "they aren't"} counted.`,
    );
  if (skipped.unreadable)
    moneyNotes.push(
      `${plural(skipped.unreadable, "quote", "quotes")} in Wave couldn't be read and ${skipped.unreadable === 1 ? "is" : "are"} left out of every figure.`,
    );

  const quoteNotes = [
    "These are your estimates in Wave. Wave doesn't record the vehicle. Where the same customer has a request in this app, the car from that request is shown, marked On file.",
  ];
  if (skipped.drafts)
    quoteNotes.push(
      `${plural(skipped.drafts, "draft", "drafts")} in Wave ${skipped.drafts === 1 ? "isn't" : "aren't"} shown here — ${skipped.drafts === 1 ? "it hasn't" : "they haven't"} gone to a customer.`,
    );
  if (skipped.rejected)
    quoteNotes.push(
      `${plural(skipped.rejected, "quote", "quotes")} the customer turned down ${skipped.rejected === 1 ? "isn't" : "aren't"} shown.`,
    );
  if (skipped.unreadable)
    quoteNotes.push(
      `${plural(skipped.unreadable, "quote", "quotes")} in Wave couldn't be read and ${skipped.unreadable === 1 ? "isn't" : "aren't"} shown.`,
    );
  return { quotes, testQuotes, payments, moneyNotes, quoteNotes };
}

/**
 * His price list as the quote builder uses it. Archived and not-for-sale
 * products are left out, so a mapping that points at one prices nothing.
 * Only State Tax is ever carried over; any other default tax is ignored.
 */
export function catalogFromWave(products: WaveProduct[]): Record<string, CatalogProduct> {
  const out: Record<string, CatalogProduct> = {};
  for (const p of products) {
    if (p.isArchived === true || p.isSold === false) continue;
    const cents = waveCents(p.unitPrice);
    if (cents === null) continue;
    out[p.id] = {
      id: p.id,
      name: p.name,
      unitPrice: (cents / 100).toFixed(2),
      taxed: (p.defaultSalesTaxes ?? []).some((t) => t.id === STATE_TAX_ID),
      ...(markedDoNotUse(p.name) ? { doNotUse: true as const } : {}),
    };
  }
  return out;
}
