// Quote engine logic, pure and offline. Nothing here talks to Wave; sending
// is not available in this phase (QUOTE_SENDING_AVAILABLE is false).
import { CATALOG_SNAPSHOT } from "./quotes-catalog";

export type VehicleSize = "car" | "suv" | "xl";
export const SIZE_LABELS: Record<VehicleSize, string> = {
  car: "Car",
  suv: "SUV / pickup",
  xl: "Large SUV / 3 rows",
};

export type CatalogProduct = { id: string; name: string; unitPrice: string; taxed: boolean };

export type QuoteLine = {
  key: string;
  productId: string | null;
  name: string;
  quantity: number;
  /** Price in cents. null means the owner must enter one before sending. */
  unitCents: number | null;
  source: "catalog" | "owner" | "needed";
  taxed: boolean;
};

export type Inquiry = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  service: string;
  vehicle: string | null;
  receivedAt: string; // ISO
  source: "website" | "message";
};

export const STATE_TAX_RATE = 0.06625;
export const QUOTE_SENDING_AVAILABLE = false;
export const QUIET_AFTER_DAYS = 3;

/** "99.99" -> 9999. Rejects anything that is not a plain non-negative amount. */
export function toCents(amount: string): number | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export function formatCents(c: number): string {
  return `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const XL = /\b(suburban|tahoe|yukon|escalade|expedition|navigator|sequoia|telluride|palisade|atlas|pilot|highlander|q7|x7|gls|3[- ]?row|third row|minivan|sienna|odyssey|pacifica|land cruiser|grand wagoneer)\b/i;
const SUV = /\b(suv|crossover|truck|pick-?up|f-?150|f-?250|silverado|sierra|ram|tacoma|tundra|ranger|wrangler|cherokee|bronco|4runner|explorer|rav4|cr-?v|x3|x5|q5|macan|cayenne|model y|range rover|defender|gle|glc|rx|nx|cx-?5|outback|forester)\b/i;

/** Best guess at the size tier from free-text vehicle. The owner confirms it. */
export function guessSize(vehicle: string | null): VehicleSize | null {
  if (!vehicle || !vehicle.trim()) return null;
  if (XL.test(vehicle)) return "xl";
  if (SUV.test(vehicle)) return "suv";
  return "car";
}

type MapRow = { mode: "auto"; product: Partial<Record<VehicleSize, string>> } | { mode: "manual"; label: string };

/** Website service -> Wave products by size. Missing size or manual = price needed. */
export const SERVICE_MAP: Record<string, MapRow> = {
  "Full Detail": { mode: "auto", product: { car: "full-car", suv: "full-suv", xl: "full-xl" } },
  "Interior Detail": { mode: "auto", product: { car: "int-car", suv: "int-suv", xl: "int-xl" } },
  "Exterior Detail": { mode: "auto", product: { car: "ext-car", suv: "ext-suv", xl: "ext-xl" } },
  "VIP Detail (Top Tier)": { mode: "auto", product: { car: "vip-car", suv: "vip-suv" } },
  "Ceramic Coating": { mode: "manual", label: "Ceramic coating" },
  "Paint Protection Film (PPF)": { mode: "manual", label: "Paint protection film" },
  "Vinyl Wrap": { mode: "manual", label: "Vinyl wrap" },
  "Paint Correction": { mode: "manual", label: "Paint correction" },
  "Window Tint": { mode: "manual", label: "Window tint" },
  "Not sure — recommend something": { mode: "manual", label: "Recommended work" },
};

export function buildDraftLines(
  service: string,
  size: VehicleSize,
  catalog: Record<string, CatalogProduct> = CATALOG_SNAPSHOT,
): QuoteLine[] {
  const row = SERVICE_MAP[service];
  const needed = (name: string): QuoteLine => ({
    key: "l1", productId: null, name, quantity: 1, unitCents: null, source: "needed", taxed: true,
  });
  if (!row) return [needed(service)];
  if (row.mode === "manual") return [needed(row.label)];
  const key = row.product[size];
  const p = key ? catalog[key] : undefined;
  const cents = p ? toCents(p.unitPrice) : null;
  if (!p || cents === null) return [needed(`${service} (${SIZE_LABELS[size]})`)];
  return [{ key: "l1", productId: p.id, name: p.name, quantity: 1, unitCents: cents, source: "catalog", taxed: p.taxed }];
}

export function totals(lines: QuoteLine[]) {
  let subtotal = 0;
  let taxable = 0;
  for (const l of lines) {
    const t = (l.unitCents ?? 0) * l.quantity;
    subtotal += t;
    if (l.taxed) taxable += t;
  }
  const tax = Math.round(taxable * STATE_TAX_RATE);
  return { subtotal, tax, total: subtotal + tax };
}

export function sendBlockers(lines: QuoteLine[], email: string | null): string[] {
  const out: string[] = [];
  if (lines.length === 0) out.push("Add at least one line.");
  if (lines.some((l) => l.unitCents === null)) out.push("Every line needs a price.");
  if (lines.some((l) => l.quantity < 1)) out.push("Quantities must be at least 1.");
  if (!email) out.push("The customer has no email address.");
  if (!QUOTE_SENDING_AVAILABLE) out.push("Sending from Wave is not connected yet.");
  return out;
}

// ---- Tracking -------------------------------------------------------------

export type QuoteEvent = { type: "sent" | "viewed" | "accepted" | "expired"; at: string };
export type SentQuote = {
  id: string;
  number: string;
  customer: string;
  email: string;
  service: string;
  totalCents: number;
  dueDate: string; // YYYY-MM-DD
  events: QuoteEvent[];
};
export type QuoteState = "accepted" | "lapsed" | "quiet" | "viewed" | "sent";

const DAY = 86_400_000;

export function quoteState(q: SentQuote, now: number): QuoteState {
  const has = (t: QuoteEvent["type"]) => q.events.some((e) => e.type === t);
  if (has("accepted")) return "accepted";
  if (has("expired") || Date.parse(`${q.dueDate}T23:59:59-05:00`) < now) return "lapsed";
  const last = Math.max(...q.events.map((e) => Date.parse(e.at)));
  if (now - last >= QUIET_AFTER_DAYS * DAY) return "quiet";
  return has("viewed") ? "viewed" : "sent";
}

const ORDER: Record<QuoteState, number> = { accepted: 0, quiet: 1, viewed: 2, sent: 3, lapsed: 4 };

/** Things he must act on first: accepted (book it), then quiet (chase). */
export function sortQuotes(qs: SentQuote[], now: number): SentQuote[] {
  return [...qs].sort((a, b) => ORDER[quoteState(a, now)] - ORDER[quoteState(b, now)]);
}

export function chaseMessage(q: SentQuote): string {
  const first = q.customer.split(/\s+/)[0] ?? q.customer;
  return `Hi ${first}, it's Derrick at Top Elite Auto. Just checking you got the quote for your ${q.service.toLowerCase()} (${formatCents(q.totalCents)}). Happy to answer any questions or find a time that suits you.`;
}
