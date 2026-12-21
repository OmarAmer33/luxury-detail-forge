// Quote engine logic: pure, offline, shared by the browser and the server.
// Nothing here talks to Wave.
import { CATALOG_SNAPSHOT } from "./quotes-catalog";
import type { OwnerRequest } from "./types";
import { heldBy, holdLine, type ServiceHold } from "./holds";

export type VehicleSize = "car" | "suv" | "xl";
export const SIZES: VehicleSize[] = ["car", "suv", "xl"];
export const SIZE_LABELS: Record<VehicleSize, string> = {
  car: "Car",
  suv: "SUV",
  xl: "Large SUV or truck",
};

export type CatalogProduct = {
  id: string;
  name: string;
  unitPrice: string;
  taxed: boolean;
  /** Its name in Wave says not to use it. It can never go on a quote. */
  doNotUse?: true;
};

/** A price-list item whose own name says not to use it, e.g. "[do not use — duplicate]". */
export const markedDoNotUse = (name: string): boolean =>
  /\bdo\s*not\s*use\b|\bdon['’]?t\s+use\b/i.test(name);

/** The price list without the items marked do-not-use: the only list a line is ever built from. */
export function usableCatalog(
  list: Record<string, CatalogProduct>,
): Record<string, CatalogProduct> {
  return Object.fromEntries(Object.entries(list).filter(([, p]) => !p.doNotUse));
}

/** One row of the quote_service_map table. */
export type MapRow = {
  service: string;
  size: string;
  pricing_mode: string;
  wave_product_id: string | null;
  label: string | null;
};

/** The only tax a quote may ever carry: NJ State Tax (6.625%). */
export const STATE_TAX_ID =
  "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1NhbGVzVGF4OjE5NjQzNTk1ODE=";
export const STATE_TAX_RATE = 0.06625;
/** Amex and card-fee taxes exist in the catalogue and must never be attached. */
export const FORBIDDEN_TAX_IDS = [
  "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1NhbGVzVGF4OjE5NjgwNzQzNjk=",
  "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1NhbGVzVGF4OjE5NjY5OTU0MDk=",
];

export type QuoteLine = {
  key: string;
  productId: string | null;
  name: string;
  quantity: number;
  /** Cents. null = "Price needed": he must enter one before sending. */
  unitCents: number | null;
  source: "catalog" | "owner" | "needed";
  /** STATE_TAX_ID or null. Never any other tax. */
  taxId: string | null;
};

export type Inquiry = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  service: string;
  vehicle: string | null;
  receivedAt: string; // ISO
  source: "website" | "message" | "request";
};

export const QUIET_AFTER_DAYS = 3;

/**
 * How long a quote sent from here stays valid: Wave's "valid until" date is
 * this many days after the day it is written. 30 is what every one of the
 * shop's own quotes in Wave carries. Left unset, Wave dated them valid until
 * the day they were written, which expires them the next morning.
 */
export const QUOTE_VALID_DAYS = 30;

/** The setting QUOTE_VALID_DAYS (a whole number, 1 to 365), else 30. Never a guess from junk. */
export function quoteValidDays(raw: string | undefined | null): number {
  const n = /^\s*(\d{1,3})\s*$/.exec(raw ?? "")?.[1];
  const days = n ? Number(n) : NaN;
  return days >= 1 && days <= 365 ? days : QUOTE_VALID_DAYS;
}

export function toCents(amount: string): number | null {
  const m = /^\s*\$?(\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(amount);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export function formatCents(c: number): string {
  return `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const XL =
  /\b(suburban|tahoe|yukon|escalade|expedition|navigator|sequoia|telluride|palisade|atlas|pilot|highlander|q7|x7|gls|3[- ]?row|third row|minivan|van|sienna|odyssey|pacifica|land cruiser|wagoneer|truck|pick-?up|f-?\d{3}|silverado|sierra|ram|tundra|titan|tacoma|ranger|colorado|gladiator)\b/i;
const SUV =
  /\b(suv|crossover|wrangler|cherokee|bronco|4runner|explorer|rav4|cr-?v|x3|x5|q5|macan|cayenne|model y|range rover|defender|gle|glc|rx|nx|cx-?5|outback|forester|equinox|rogue|tucson|santa fe|sportage|sorento)\b/i;

/** Best guess at the size from free-text vehicle. Never applied without his confirmation. */
export function guessSize(vehicle: string | null): VehicleSize | null {
  if (!vehicle || !vehicle.trim()) return null;
  if (XL.test(vehicle)) return "xl";
  if (SUV.test(vehicle)) return "suv";
  return "car";
}

/** "Full Detail + Ceramic Coating" -> two services. */
export function splitServices(service: string): string[] {
  return service
    .split(/\s*(?:\+|,|&|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function buildDraftLines(
  service: string,
  size: VehicleSize,
  map: MapRow[],
  catalog: Record<string, CatalogProduct> = CATALOG_SNAPSHOT,
): QuoteLine[] {
  return splitServices(service).map((part, i): QuoteLine => {
    const key = `l${i + 1}`;
    const row = map.find((r) => r.service === part && r.size === size);
    const p =
      row?.pricing_mode === "auto" && row.wave_product_id
        ? catalog[row.wave_product_id]
        : undefined;
    const cents = p ? toCents(p.unitPrice) : null;
    if (p && cents !== null)
      return {
        key,
        productId: p.id,
        name: p.name,
        quantity: 1,
        unitCents: cents,
        source: "catalog",
        taxId: p.taxed ? STATE_TAX_ID : null,
      };
    const name = row?.label ?? part;
    return {
      key,
      productId: null,
      name: `${name} (${SIZE_LABELS[size]})`,
      quantity: 1,
      unitCents: null,
      source: "needed",
      taxId: STATE_TAX_ID,
    };
  });
}

/**
 * A saved draft is re-priced from today's price list when it is reopened: a
 * list price that has changed is updated, and one that has gone from the list
 * goes back to "Price needed". Prices he typed himself are never touched.
 */
export function refreshCatalogLines(
  lines: QuoteLine[],
  catalog: Record<string, CatalogProduct>,
): QuoteLine[] {
  return lines.map((l) => {
    if (l.source !== "catalog") return l;
    const p = l.productId ? catalog[l.productId] : undefined;
    const cents = p ? toCents(p.unitPrice) : null;
    if (!p || cents === null) return { ...l, unitCents: null, source: "needed" };
    return { ...l, name: p.name, unitCents: cents, taxId: p.taxed ? STATE_TAX_ID : null };
  });
}

// ---- Editing ---------------------------------------------------------------

export function nextKey(lines: QuoteLine[]): string {
  const n = lines.reduce((m, l) => Math.max(m, Number(l.key.slice(1)) || 0), 0);
  return `l${n + 1}`;
}
export function addLine(lines: QuoteLine[], name: string): QuoteLine[] {
  return [
    ...lines,
    {
      key: nextKey(lines),
      productId: null,
      name: name.trim() || "Extra work",
      quantity: 1,
      unitCents: null,
      source: "needed",
      taxId: STATE_TAX_ID,
    },
  ];
}
export function removeLine(lines: QuoteLine[], key: string): QuoteLine[] {
  return lines.filter((l) => l.key !== key);
}
export function setQuantity(lines: QuoteLine[], key: string, q: number): QuoteLine[] {
  const quantity = Math.max(1, Math.min(99, Math.floor(q) || 1));
  return lines.map((l) => (l.key === key ? { ...l, quantity } : l));
}
/** His own price. An empty or unreadable entry puts the line back to "Price needed". */
export function setPrice(lines: QuoteLine[], key: string, raw: string): QuoteLine[] {
  const cents = toCents(raw);
  return lines.map((l) =>
    l.key === key ? { ...l, unitCents: cents, source: cents === null ? "needed" : "owner" } : l,
  );
}

/** Money off, only ever as he asked for it: a fixed amount or a percentage of the whole quote. */
export type QuoteDiscount =
  | { kind: "amount"; cents: number }
  | { kind: "percent"; percent: number };

/** Why a discount can't go on these lines, or null. A discount never makes a total negative. */
export function discountProblem(lines: QuoteLine[], discount: QuoteDiscount | null): string | null {
  if (!discount) return null;
  const subtotal = lines.reduce((sum, l) => sum + (l.unitCents ?? 0) * l.quantity, 0);
  if (discount.kind === "amount") {
    if (!Number.isInteger(discount.cents) || discount.cents <= 0)
      return "The discount is not an amount.";
    if (discount.cents > subtotal)
      return `A discount of ${formatCents(discount.cents)} is more than the ${formatCents(subtotal)} on the quote.`;
    return null;
  }
  if (!(discount.percent > 0) || discount.percent > 100)
    return "A percentage off has to be more than 0 and no more than 100.";
  return null;
}

/**
 * The quote's figures, worked out the way Wave works them out, so what he is
 * shown is what the document says. Checked against his own quotes in Wave
 * (tests/quote-totals.test.ts): a discount is spread over the lines in
 * proportion, each line is rounded to the cent, tax is worked out on each
 * taxed line and rounded half up, and those are added. Whole cents only.
 */
export function totals(lines: QuoteLine[], discount: QuoteDiscount | null = null) {
  const each = lineFigures(lines, discount);
  const sum = (pick: (f: LineFigure) => number) => each.reduce((a, f) => a + pick(f), 0);
  const subtotal = sum((f) => f.gross);
  const net = sum((f) => f.net);
  const tax = sum((f) => f.tax);
  return { subtotal, discount: subtotal - net, tax, total: net + tax };
}

/** One line of a quote as the document shows it, in whole cents. */
export type LineFigure = {
  /** Price times quantity, before any discount. */
  gross: number;
  /** After this line's share of the discount. */
  net: number;
  /** State Tax on `net`, or 0 when the line is not taxed. */
  tax: number;
  /** `net` plus `tax`. */
  total: number;
};

/**
 * Each line's own figures, the way Wave works them out: the discount is
 * spread over the lines in proportion and each line rounded to the cent, then
 * tax is worked out on that line and rounded half up. The quote's totals are
 * these added up, and nothing else.
 */
export function lineFigures(
  lines: QuoteLine[],
  discount: QuoteDiscount | null = null,
): LineFigure[] {
  const gross = lines.map((l) => (l.unitCents ?? 0) * l.quantity);
  const subtotal = gross.reduce((a, b) => a + b, 0);
  const off = discountProblem(lines, discount) ? null : discount;
  return lines.map((l, i) => {
    const g = gross[i] ?? 0;
    let net = g;
    if (off && subtotal > 0)
      net =
        off.kind === "percent"
          ? Math.floor((g * (10_000 - Math.round(off.percent * 100)) + 5_000) / 10_000)
          : Math.floor((2 * g * (subtotal - off.cents) + subtotal) / (2 * subtotal));
    const tax = l.taxId === STATE_TAX_ID ? Math.floor((net * 6_625 + 50_000) / 100_000) : 0;
    return { gross: g, net, tax, total: net + tax };
  });
}

/** A figure as he might say or type it: "$1,200", "1200", "1,200.50". Cents, or null. */
export function statedCents(raw: string): number | null {
  const m = /^\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(raw);
  if (!m?.[1]) return null;
  const cents = Number(m[1].replace(/,/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

export function sendBlockers(
  lines: QuoteLine[],
  email: string | null,
  holds: readonly ServiceHold[] = [],
  discount: QuoteDiscount | null = null,
): string[] {
  const out: string[] = [];
  const off = discountProblem(lines, discount);
  if (off) out.push(off);
  if (lines.length === 0) out.push("Add at least one line.");
  // A service he has put on hold can't go out on a quote until he switches it back on.
  for (const h of new Set(lines.map((l) => heldBy(l.name, holds))))
    if (h) out.push(`${holdLine(h)} Take that line off, or switch it back on in Account.`);
  if (lines.some((l) => l.unitCents === null)) out.push("Every line needs a price.");
  if (lines.some((l) => l.taxId !== null && l.taxId !== STATE_TAX_ID))
    out.push("A line has a tax other than State Tax.");
  if (!email) out.push("The customer has no email address.");
  return out;
}

/** Stable text of exactly what would be sent; the send token is bound to its hash. */
export function canonicalQuote(
  lines: QuoteLine[],
  email: string,
  discount: QuoteDiscount | null = null,
  replaces: QuoteReplaces | null = null,
): string {
  const body = lines.map((l) => [
    l.productId ?? "",
    l.name,
    l.quantity,
    l.unitCents,
    l.taxId ?? "",
    l.source,
  ]);
  return JSON.stringify({
    email: email.trim().toLowerCase(),
    lines: body,
    discount: discount
      ? discount.kind === "amount"
        ? ["amount", discount.cents]
        : ["percent", discount.percent]
      : null,
    total: totals(lines, discount).total,
    // Left out entirely when it replaces nothing, so an ordinary quote hashes as it always did.
    ...(replaces ? { replaces: [replaces.id, replaces.number] } : {}),
  });
}

/** The earlier quote a new one takes the place of. The earlier one is never changed or deleted. */
export type QuoteReplaces = { id: string; number: string; sentOn: string | null };

/** The words printed on a quote that replaces an earlier one. */
export function replacesNote(r: QuoteReplaces): string {
  return `This quote replaces quote ${r.number}${r.sentOn ? `, sent ${r.sentOn}` : ""}. Please go by this one and disregard quote ${r.number}.`;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The whole document: every line, its source, the discount, the address and the total. */
export function quoteHash(
  lines: QuoteLine[],
  email: string,
  discount: QuoteDiscount | null = null,
  replaces: QuoteReplaces | null = null,
): Promise<string> {
  return sha256(canonicalQuote(lines, email, discount, replaces));
}

/** One existing quote going to one address again, at the total he was shown. */
export function quoteAgainHash(
  estimateId: string,
  email: string,
  totalCents: number,
): Promise<string> {
  return sha256(
    JSON.stringify({ again: estimateId, email: email.trim().toLowerCase(), total: totalCents }),
  );
}

export function requestToInquiry(r: OwnerRequest): Inquiry {
  return {
    id: r.id,
    name: r.name,
    email: r.email ?? null,
    phone: r.phone,
    service: r.service,
    vehicle: r.vehicle,
    receivedAt: r.createdAt ?? r.startTime,
    source: "request",
  };
}

// ---- Tracking --------------------------------------------------------------

export type QuoteEvent = {
  /** "written" is when he made the quote; it may never have been emailed. */
  type: "written" | "sent" | "viewed" | "accepted" | "invoiced" | "expired";
  at: string;
};
export type SentQuote = {
  id: string;
  number: string;
  customer: string;
  email: string;
  service: string;
  vehicle?: string | null;
  phone?: string | null;
  totalCents: number;
  dueDate: string; // YYYY-MM-DD
  events: QuoteEvent[];
  /** Things Wave says happened without saying when. They set the state but
   *  never count in a dated window: a guessed date is a made-up number. */
  undated?: QuoteEvent["type"][];
  /** The date printed on the estimate, when it differs from the day it was written. */
  printedDate?: string;
  /** Wave's own link to the quote as the customer sees it. */
  viewUrl?: string;
  /** Wave holds this as saved (APPROVED), including after an edit; it is not sent as it now reads. */
  saved?: boolean;
  /** Set when a later quote was sent in its place. Wave still holds it as it was sent. */
  replacedBy?: string;
};
/**
 * "saved": written in Wave and never emailed (Wave calls it approved). Nobody
 * has it, so it is not waiting on a customer and is never chased.
 * "replaced": a later quote was sent in its place.
 */
export type QuoteState =
  | "accepted"
  | "expired"
  | "quiet"
  | "viewed"
  | "sent"
  | "saved"
  | "replaced";

const DAY = 86_400_000;

/** True when the quote has reached this step, dated or not. */
export function quoteHas(q: SentQuote, t: QuoteEvent["type"]): boolean {
  return q.events.some((e) => e.type === t) || (q.undated ?? []).includes(t);
}

/** Latest dated thing that happened to the quote. */
export function lastActivity(q: SentQuote): number {
  return Math.max(...q.events.map((e) => Date.parse(e.at)));
}

/** Invoiced, expired or replaced by a later quote: nothing left for him to do with it. */
export function isFinished(q: SentQuote, now: number): boolean {
  const state = quoteState(q, now);
  return quoteHas(q, "invoiced") || state === "expired" || state === "replaced";
}

/** Marks each quote a later one was sent in place of. `pairs` is old Wave id to new Wave id. */
export function markReplaced(
  quotes: SentQuote[],
  pairs: readonly { oldId: string; newId: string }[],
): SentQuote[] {
  if (pairs.length === 0) return quotes;
  const by = new Map(pairs.map((p) => [p.oldId, p.newId]));
  return quotes.map((q) => {
    const newId = by.get(q.id);
    return newId ? { ...q, replacedBy: newId } : q;
  });
}

/**
 * An accepted quote is work ("book it") only if it was accepted since the shop
 * started using this app. Older acceptances are history: this app cannot know
 * what became of them, so it never asks him to act on them. An acceptance Wave
 * gives no time for is placed by the day the quote was written.
 */
export function needsBooking(q: SentQuote, now: number, startedAt: number | null): boolean {
  if (startedAt === null || quoteState(q, now) !== "accepted" || quoteHas(q, "invoiced"))
    return false;
  const when = (t: QuoteEvent["type"]) => q.events.find((e) => e.type === t)?.at;
  const at = when("accepted") ?? when("written") ?? when("sent");
  return !!at && Date.parse(at) >= startedAt;
}

/** Nothing is asked of him: invoiced, expired, or accepted before he started here. */
export function isHistory(q: SentQuote, now: number, startedAt: number | null): boolean {
  if (isFinished(q, now) || quoteState(q, now) === "saved") return true;
  return quoteState(q, now) === "accepted" && !needsBooking(q, now, startedAt);
}

export function quoteState(q: SentQuote, now: number): QuoteState {
  const has = (t: QuoteEvent["type"]) => quoteHas(q, t);
  if (q.replacedBy) return "replaced";
  if (has("accepted")) return "accepted";
  if (has("expired") || Date.parse(`${q.dueDate}T23:59:59-05:00`) < now) return "expired";
  // Saved, or written and never emailed or seen: nobody has it as it now reads.
  if (q.saved || (!has("sent") && !has("viewed"))) return "saved";
  const last = lastActivity(q);
  if (now - last >= QUIET_AFTER_DAYS * DAY) return "quiet";
  return has("viewed") ? "viewed" : "sent";
}

const ORDER: Record<QuoteState, number> = {
  accepted: 0,
  quiet: 1,
  viewed: 2,
  sent: 3,
  saved: 3,
  expired: 4,
  replaced: 4,
};

/** Live quotes first in action order; invoiced and expired last, newest first. */
export function sortQuotes(qs: SentQuote[], now: number): SentQuote[] {
  const rank = (q: SentQuote) => (quoteHas(q, "invoiced") ? 5 : ORDER[quoteState(q, now)]);
  return [...qs].sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d !== 0 || rank(a) < 4) return d;
    return lastActivity(b) - lastActivity(a);
  });
}

export function chaseList(qs: SentQuote[], now: number): SentQuote[] {
  return qs.filter((q) => quoteState(q, now) === "quiet");
}

/** Words that are never somebody's first name. */
const NOT_A_NAME =
  /^(mr|mrs|ms|miss|mx|dr|sir|the|no|test|tester|customer|client|unknown|n\/?a|none|shop|auto|llc|inc|corp|co|ltd)$/i;
const BUSINESS =
  /\b(llc|inc|corp|ltd|company|group|services?|auto|motors?|detailing|dealership)\b|&/i;

/**
 * A first name to greet somebody by, from the name as it is stored, or null
 * when the name gives nothing to go on: a business, initials, a test record,
 * "No name in Wave". "Linares, Martino" is Martino; "pedro antunes" is Pedro.
 * Null means the greeting is written without a name, never with a wrong one.
 */
export function firstName(stored: string): string | null {
  let name = stored.trim().replace(/\s+/g, " ");
  if (!name || BUSINESS.test(name) || /\d/.test(name)) return null;
  const comma = /^([^,]+),\s*(.+)$/.exec(name);
  if (comma?.[2]) name = comma[2];
  const word = name
    .split(" ")
    .map((w) => w.replace(/\.$/, ""))
    .find((w) => !/^(mr|mrs|ms|miss|mx|dr|sir)$/i.test(w));
  if (!word || NOT_A_NAME.test(word)) return null;
  // Letters only (an apostrophe or hyphen inside is fine), two or more, with a vowel: "ZZ" and "JT" are not names.
  if (!/^\p{L}[\p{L}'’-]*\p{L}$/u.test(word) || !/[aeiouyáéíóúàèìòùäëïöü]/i.test(word)) return null;
  const upper = word === word.toUpperCase() || word === word.toLowerCase();
  return upper ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word;
}

/** "Hi Maria, it's Derrick…" or, with no usable name, "Hi, it's Derrick…". */
const greeting = (customer: string): string => {
  const first = firstName(customer);
  return `Hi${first ? ` ${first}` : ""}, it's Derrick at Top Elite Auto.`;
};

/** The check-in about a quote the customer already has. Service names go as they are written on his price list. */
export function chaseMessage(q: SentQuote): string {
  return `${greeting(q.customer)} Just checking you got the quote for ${q.service} (${formatCents(q.totalCents)}). Happy to answer any questions or find a time that suits you.`;
}

/**
 * A quote the customer was already emailed, as a link by text. It is a copy
 * for their phone, not the sending of it: the quote went by email, and this
 * says so.
 */
export function quoteLinkMessage(q: SentQuote, url: string): string {
  return `${greeting(q.customer)} Here is the quote we emailed you for ${q.service} (${formatCents(q.totalCents)}): ${url}`;
}
