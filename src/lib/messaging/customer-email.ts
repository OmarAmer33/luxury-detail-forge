// The one look every email to a customer wears. Pure: it builds HTML and plain
// text and sends nothing. A new customer email (a booking confirmation, a
// reminder, a review request) is written as a body and handed to customerEmail
// here; it never lays out its own header or footer. tests/customer-email.test.ts
// refuses a customer email that goes without it.
//
// Rules, settled with the shop on 1 Jan 2027:
// - the shop's name is REAL TEXT in the header and the footer, never only the
//   picture: most people read mail with pictures blocked, and the picture can
//   fail to load;
// - the picture is the wordmark exactly as it is. No flat logo carrying the
//   word "Detailing" exists, so none is made up: extra wording is set as text;
// - red is an accent only: the rule under the header and the button. Never a
//   background behind body text;
// - the name here is "Top Elite Auto Detailing". Wave's own documents say
//   "Top Elite Auto LLC" and are left alone.

export const SHOP_EMAIL = {
  name: "Top Elite Auto Detailing",
  street: "3 Dundar Rd, Springfield, NJ 07081",
  phone: "(908) 293-3934",
  site: "topeliteauto.com",
} as const;
export const CUSTOMER_EMAIL_FROM = `${SHOP_EMAIL.name} <bookings@mail.topeliteauto.com>`;
/** Where a customer's reply goes: the address the website already gives customers. */
export const CUSTOMER_EMAIL_REPLY_TO = "topeliteauto01@gmail.com";
/**
 * The wordmark, served from the shop's own site (public/email/logo.png). A
 * picture only, never a link. If it does not load, the name beside it in text
 * still says who the email is from.
 */
export const CUSTOMER_EMAIL_LOGO = "https://topeliteauto.com/email/logo.png";
export const EMAIL_RED = "#A92003";

export const escHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One paragraph of body text, escaped. `soft` is the quieter grey. */
export const emailPara = (words: string, soft = false): string =>
  soft
    ? `<p class="soft" style="margin:20px 0 0;font-size:15px;line-height:1.5;color:#5c5859;">${escHtml(words)}</p>`
    : `<p style="margin:0 0 14px;font-size:17px;line-height:1.5;">${escHtml(words)}</p>`;

/**
 * The one button. The address goes in exactly as given: never wrapped,
 * shortened, tracked or added to. The caller has already checked whose it is.
 */
export const emailButton = (href: string, label: string): string =>
  `<p style="margin:24px 0 0;"><a href="${href}" style="display:inline-block;background:${EMAIL_RED};color:#ffffff;font-size:17px;font-weight:700;text-decoration:none;padding:14px 22px;border-radius:6px;">${escHtml(label)}</a></p>`;

export const EMAIL_FOOT = `${SHOP_EMAIL.name} · ${SHOP_EMAIL.street} · ${SHOP_EMAIL.phone} · ${SHOP_EMAIL.site}`;
export const EMAIL_ASK = `Questions? Reply to this email or call us at ${SHOP_EMAIL.phone}.`;

/**
 * A customer email in the shop's look: the black band with the wordmark and
 * the shop's name in text, the red rule, the body, then the footer with the
 * shop's name, address, phone and site in text.
 * `body` is HTML the caller built with the helpers above (already escaped);
 * `text` is the same email in plain lines, with no footer.
 */
export function customerEmail(p: { title: string; body: string; text: readonly string[] }): {
  html: string;
  text: string;
} {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escHtml(p.title)}</title>
<style>@media (prefers-color-scheme: dark){.page{background:#121212 !important}.card{background:#1c1c1c !important;color:#f2f2f2 !important}.soft{color:#b9b5b6 !important}.cell{border-color:#3a3a3a !important}}</style></head>
<body class="page" style="margin:0;padding:0;background:#f4f3f3;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="page" style="background:#f4f3f3;"><tr><td align="center" style="padding:16px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="background:#0a0a0a;padding:20px 24px 16px;border-bottom:4px solid ${EMAIL_RED};"><img src="${CUSTOMER_EMAIL_LOGO}" width="200" alt="${SHOP_EMAIL.name}" style="display:block;width:200px;max-width:70%;height:auto;border:0;color:#ffffff;font-size:20px;font-weight:700;"><div style="margin:10px 0 0;color:#ffffff;font-size:14px;line-height:1.3;font-weight:600;letter-spacing:0.04em;">${SHOP_EMAIL.name}</div></td></tr>
<tr><td class="card" style="background:#ffffff;color:#0a0a0a;padding:24px;">
${p.body}
</td></tr>
<tr><td style="padding:16px 24px;font-size:13px;line-height:1.5;color:#6b6768;" class="soft">${escHtml(EMAIL_FOOT)}</td></tr>
</table></td></tr></table></body></html>`;
  return { html, text: [...p.text, "", EMAIL_FOOT].join("\n") };
}
