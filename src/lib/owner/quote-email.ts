// The email that carries a quote to a customer. Pure: it builds the subject,
// the plain text and the HTML, and sends nothing.
//
// Why the app writes this itself: until 1 Jan 2027 Wave emailed the quote, and
// the button in Wave's email went through a click-tracking redirect that
// failed (a blank page, on desktop and on a phone), so nobody could open or
// accept a quote. The link here is Wave's own address for the quote, exactly
// as Wave gave it: never wrapped, shortened, tracked or added to.
import { SIZE_LABELS, firstName, type VehicleSize } from "./quotes";
import { waveLink } from "./wave-link";

export const QUOTE_EMAIL_FROM = "Top Elite Auto <bookings@mail.topeliteauto.com>";
/** Where a customer's reply goes: the shop's own inbox. */
export const QUOTE_EMAIL_REPLY_TO = "topeliteauto01@gmail.com";
/** The shop's wordmark, served from the shop's own site. It is a picture only, never a link. */
export const QUOTE_EMAIL_LOGO = "https://topeliteauto.com/email/logo.png";

const SHOP = {
  name: "Top Elite Auto",
  street: "3 Dundar Rd, Springfield, NJ 07081",
  phone: "(908) 293-3934",
  site: "topeliteauto.com",
};
const RED = "#A92003";

export type QuoteEmailInput = {
  /** The customer's name as stored. Greeted by first name only when it gives one. */
  customer: string;
  number: string | null;
  /** The size he gave, when he gave one. Nothing is said about the vehicle otherwise. */
  size?: VehicleSize | null;
  /** What the quote covers, each at its price before any discount; null when the price is not known here. */
  items: { name: string; cents: number | null }[];
  discountCents: number;
  taxCents: number | null;
  totalCents: number;
  /** The last day the quote is good for, YYYY-MM-DD, as written on it in Wave. */
  validUntil: string | null;
  /** Wave's own address for this quote, exactly as Wave returned it. */
  link: string;
};
export type QuoteEmail = { subject: string; text: string; html: string };

const money = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const longDay = (day: string | null): string | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "");
  if (!m) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
};
/** "for your SUV", or nothing at all when he gave no size. Never a make or model. */
export const sizePhrase = (size: VehicleSize | null | undefined): string =>
  size ? ` for your ${size === "suv" ? "SUV" : SIZE_LABELS[size].toLowerCase()}` : "";

/**
 * The quote email, or null when the link is not Wave's own address for a
 * quote. A null is a refusal: the caller sends nothing.
 */
export function quoteEmail(q: QuoteEmailInput): QuoteEmail | null {
  if (!waveLink(q.link)) return null;
  const first = firstName(q.customer);
  const hello = first ? `Hi ${first},` : "Hello,";
  const intro = `Here is your quote from ${SHOP.name}${sizePhrase(q.size)}.`;
  const until = longDay(q.validUntil);
  const good = until ? `This quote is good until ${until}.` : "";
  const rows: [string, string][] = [
    ...q.items.map((i): [string, string] => [i.name, i.cents === null ? "" : money(i.cents)]),
    ...(q.discountCents > 0
      ? [["Discount", `-${money(q.discountCents)}`] as [string, string]]
      : []),
    ...(q.taxCents !== null ? [["State tax", money(q.taxCents)] as [string, string]] : []),
  ];
  const total = money(q.totalCents);
  const ask = `Questions? Reply to this email or call us at ${SHOP.phone}.`;
  const foot = `${SHOP.name} · ${SHOP.street} · ${SHOP.phone} · ${SHOP.site}`;

  const text = [
    hello,
    "",
    intro,
    "",
    ...rows.map(([k, v]) => (v ? `${k}: ${v}` : k)),
    `Total: ${total}`,
    ...(good ? ["", good] : []),
    "",
    "See your quote and accept it here:",
    q.link,
    "",
    ask,
    "",
    foot,
  ].join("\n");

  const cell = "padding:8px 0;border-bottom:1px solid #e6e4e5;font-size:16px;line-height:1.4;";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>Your quote from ${SHOP.name}</title>
<style>@media (prefers-color-scheme: dark){.page{background:#121212 !important}.card{background:#1c1c1c !important;color:#f2f2f2 !important}.soft{color:#b9b5b6 !important}.cell{border-color:#3a3a3a !important}}</style></head>
<body class="page" style="margin:0;padding:0;background:#f4f3f3;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="page" style="background:#f4f3f3;"><tr><td align="center" style="padding:16px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="background:#0a0a0a;padding:20px 24px;border-bottom:4px solid ${RED};"><img src="${QUOTE_EMAIL_LOGO}" width="200" alt="${SHOP.name}" style="display:block;width:200px;max-width:70%;height:auto;border:0;color:#ffffff;font-size:22px;font-weight:700;"></td></tr>
<tr><td class="card" style="background:#ffffff;color:#0a0a0a;padding:24px;">
<p style="margin:0 0 12px;font-size:17px;line-height:1.5;">${esc(hello)}</p>
<p style="margin:0 0 16px;font-size:17px;line-height:1.5;">${esc(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${rows.map(([k, v]) => `<tr><td class="cell" style="${cell}">${esc(k)}</td><td class="cell" align="right" style="${cell}white-space:nowrap;">${esc(v)}</td></tr>`).join("\n")}
<tr><td style="padding:12px 0 0;font-size:19px;font-weight:700;">Total</td><td align="right" style="padding:12px 0 0;font-size:19px;font-weight:700;white-space:nowrap;">${esc(total)}</td></tr>
</table>
${good ? `<p style="margin:16px 0 0;font-size:16px;line-height:1.5;">${esc(good)}</p>` : ""}
<p style="margin:24px 0 0;"><a href="${q.link}" style="display:inline-block;background:${RED};color:#ffffff;font-size:17px;font-weight:700;text-decoration:none;padding:14px 22px;border-radius:6px;">See your quote and accept it</a></p>
<p class="soft" style="margin:20px 0 0;font-size:15px;line-height:1.5;color:#5c5859;">${esc(ask)}</p>
</td></tr>
<tr><td style="padding:16px 24px;font-size:13px;line-height:1.5;color:#6b6768;" class="soft">${esc(foot)}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject: `Your quote from ${SHOP.name}${q.number ? ` (${q.number})` : ""}`, text, html };
}
