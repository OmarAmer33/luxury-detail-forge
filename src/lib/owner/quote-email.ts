// The email that carries a quote to a customer. Pure: it builds the subject,
// the plain text and the HTML, and sends nothing.
//
// Why the app writes this itself: until 1 Jan 2027 Wave emailed the quote, and
// the button in Wave's email went through a click-tracking redirect that
// failed (a blank page, on desktop and on a phone), so nobody could open or
// accept a quote. The link here is Wave's own address for the quote, exactly
// as Wave gave it: never wrapped, shortened, tracked or added to.
import { SIZE_LABELS, firstName, type VehicleSize } from "./quotes";
import {
  CUSTOMER_EMAIL_FROM,
  CUSTOMER_EMAIL_LOGO,
  CUSTOMER_EMAIL_REPLY_TO,
  EMAIL_ASK,
  SHOP_EMAIL,
  customerEmail,
  emailButton,
  emailPara,
  escHtml as esc,
} from "@/lib/messaging/customer-email";
import { waveLink } from "./wave-link";

/** The quote email goes out under the shop's own name, like every customer email. */
export const QUOTE_EMAIL_FROM = CUSTOMER_EMAIL_FROM;
export const QUOTE_EMAIL_REPLY_TO = CUSTOMER_EMAIL_REPLY_TO;
export const QUOTE_EMAIL_LOGO = CUSTOMER_EMAIL_LOGO;

const SHOP = SHOP_EMAIL;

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
  const BUTTON = "See your quote and accept it";
  const cell = "padding:8px 0;border-bottom:1px solid #e6e4e5;font-size:16px;line-height:1.4;";
  const body = [
    emailPara(hello),
    emailPara(intro),
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">`,
    ...rows.map(
      ([k, v]) =>
        `<tr><td class="cell" style="${cell}">${esc(k)}</td><td class="cell" align="right" style="${cell}white-space:nowrap;">${esc(v)}</td></tr>`,
    ),
    `<tr><td style="padding:12px 0 0;font-size:19px;font-weight:700;">Total</td><td align="right" style="padding:12px 0 0;font-size:19px;font-weight:700;white-space:nowrap;">${esc(total)}</td></tr>`,
    `</table>`,
    ...(good
      ? [`<p style="margin:16px 0 0;font-size:16px;line-height:1.5;">${esc(good)}</p>`]
      : []),
    emailButton(q.link, BUTTON),
    emailPara(EMAIL_ASK, true),
  ].join("\n");
  const { html, text } = customerEmail({
    title: `Your quote from ${SHOP.name}`,
    body,
    text: [
      hello,
      "",
      intro,
      "",
      ...rows.map(([k, v]) => (v ? `${k}: ${v}` : k)),
      `Total: ${total}`,
      ...(good ? ["", good] : []),
      "",
      `${BUTTON} here:`,
      q.link,
      "",
      EMAIL_ASK,
    ],
  });

  return { subject: `Your quote from ${SHOP.name}${q.number ? ` (${q.number})` : ""}`, text, html };
}
