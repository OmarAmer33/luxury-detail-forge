// The one look every email to a customer wears. Settled with the shop on
// 1 Jan 2027: the shop's name is real text, never only the picture; red is an
// accent only; replies go to the shop's own inbox; no logo is made up.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CUSTOMER_EMAIL_FROM,
  CUSTOMER_EMAIL_LOGO,
  CUSTOMER_EMAIL_REPLY_TO,
  EMAIL_RED,
  SHOP_EMAIL,
  customerEmail,
  emailButton,
  emailPara,
} from "../src/lib/messaging/customer-email";
import { quoteEmail } from "../src/lib/owner/quote-email";

const ROOT = join(import.meta.dir, "..");
const LINK =
  "https://next.waveapps.com/a/estimates/5bf99373-ec14-47e3-aad1-cca868ccb05d/public/2682510521327994657/269181bd9a8a42e6ac6076374ada6b62";
const sample = () =>
  customerEmail({
    title: "A note from the shop",
    body: [emailPara("Hi Sam,"), emailButton(LINK, "Open it"), emailPara("Thanks.", true)].join(""),
    text: ["Hi Sam,", "", "Open it here:", LINK],
  });
/** The email as it reads with every picture blocked or failing to load. */
const withoutPictures = (html: string) => html.replace(/<img\b[^>]*>/g, "");
const visible = (html: string) =>
  withoutPictures(html)
    .replace(/<head>[\s\S]*<\/head>/, "")
    .replace(/<[^>]+>/g, " ");

describe("the look every customer email wears", () => {
  test("the shop's name is real text in the header and the footer, not only in the picture", () => {
    const { html, text } = sample();
    expect(SHOP_EMAIL.name).toBe("Top Elite Auto Detailing");
    // With the picture gone (blocked, or a 404) the name is still there, twice.
    expect(visible(html).match(/Top Elite Auto Detailing/g)?.length).toBe(2);
    const header = html.slice(html.indexOf("<img"), html.indexOf('class="card"'));
    expect(withoutPictures(header)).toContain(">Top Elite Auto Detailing<");
    expect(text.split("\n").at(-1)).toBe(
      "Top Elite Auto Detailing · 3 Dundar Rd, Springfield, NJ 07081 · (908) 293-3934 · topeliteauto.com",
    );
  });

  test("the picture is the wordmark as it is, with the shop's name as its alt text, and is never a link", () => {
    const { html } = sample();
    const imgs = html.match(/<img\b[^>]*>/g) ?? [];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain(`src="${CUSTOMER_EMAIL_LOGO}"`);
    expect(imgs[0]).toContain('alt="Top Elite Auto Detailing"');
    expect(html).not.toMatch(/<a\b[^>]*>\s*<img/);
    // The file the address points at is in the site's public folder, so a publish serves it,
    // and it is the shop's own wordmark file, not something drawn for the email.
    expect(CUSTOMER_EMAIL_LOGO).toBe("https://topeliteauto.com/email/logo.png");
    const served = join(ROOT, "public/email/logo.png");
    expect(existsSync(served)).toBe(true);
    expect(readFileSync(served).equals(readFileSync(join(ROOT, "src/assets/logo-dark.png")))).toBe(
      true,
    );
  });

  test("red is an accent only: the rule under the header and the button, never behind body text", () => {
    const { html } = sample();
    expect(EMAIL_RED).toBe("#A92003");
    const uses = [...html.matchAll(/[a-z-]+:[^;"]*#A92003/gi)].map((m) => m[0]);
    expect(uses).toEqual(["border-bottom:4px solid #A92003", "background:#A92003"]);
    // The one red background is the button's own.
    expect(html).toMatch(/<a href="[^"]+" style="display:inline-block;background:#A92003;/);
  });

  test("it comes from the shop by name and replies go to the shop's own inbox", () => {
    expect(CUSTOMER_EMAIL_FROM).toBe("Top Elite Auto Detailing <bookings@mail.topeliteauto.com>");
    expect(CUSTOMER_EMAIL_REPLY_TO).toBe("topeliteauto01@gmail.com");
  });

  test("the button's address goes in untouched, and words are escaped", () => {
    expect(emailButton(LINK, "Open <it>")).toContain(`<a href="${LINK}"`);
    expect(emailButton(LINK, "Open <it>")).toContain("Open &lt;it&gt;");
    expect(emailPara("<b>Sam</b> & co")).toContain("&lt;b&gt;Sam&lt;/b&gt; &amp; co");
  });

  test("the quote email wears it", () => {
    const mail = quoteEmail({
      customer: "Sam Ortiz",
      number: "381",
      size: "suv",
      items: [{ name: "Elite Full Detail (SUV/Pick Ups)", cents: 38000 }],
      discountCents: 0,
      taxCents: 2518,
      totalCents: 40518,
      validUntil: "2027-01-31",
      link: LINK,
    })!;
    const shell = sample().html;
    const head = (h: string) => h.slice(h.indexOf("<body"), h.indexOf('class="card"'));
    const foot = (h: string) => h.slice(h.lastIndexOf("<tr>"));
    expect(head(mail.html)).toBe(head(shell));
    expect(foot(mail.html)).toBe(foot(shell));
  });
});

describe("no customer email goes without it", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk(join(ROOT, "src"));
  const rel = (p: string) => p.slice(ROOT.length + 1);
  const GATE = "src/server/outbound/send-gate.server.ts";

  test("each file that sends an email either writes to the shop's own inbox or to a customer in the shared look", () => {
    const senders = files
      .filter((f) => rel(f) !== GATE && /\bsendEmail\(\{/.test(readFileSync(f, "utf8")))
      .map(rel)
      .sort();
    expect(senders).toEqual([
      "src/routes/api/public/send-booking-email.ts",
      "src/server/booking/quote-request.server.ts",
      "src/server/owner/quote-send.server.ts",
    ]);
    // The two website notices go to the shop itself and nowhere else.
    for (const f of senders.slice(0, 2)) {
      const src = readFileSync(join(ROOT, f), "utf8");
      const to = [...src.matchAll(/\bto: \[([^\]]*)\]/g)].map((m) => m[1]);
      expect({ f, to }).toEqual({ f, to: ['"topeliteauto01@gmail.com"'] });
    }
    // The one customer email is built by the quote email, which is built on the shared look.
    const quote = readFileSync(join(ROOT, "src/server/owner/quote-send.server.ts"), "utf8");
    expect(quote).toContain("from: QUOTE_EMAIL_FROM");
    expect(quote).toContain("reply_to: QUOTE_EMAIL_REPLY_TO");
    expect(quote).not.toMatch(/<html|<body|<table/);
    const built = readFileSync(join(ROOT, "src/lib/owner/quote-email.ts"), "utf8");
    expect(built).toContain("customerEmail({");
    expect(built).not.toMatch(/<html|<body|<img/);
  });

  test("nothing else lays out a whole email for a customer by hand", () => {
    const own = files
      .filter((f) => /<!doctype html>/i.test(readFileSync(f, "utf8")))
      .map(rel)
      .sort();
    expect(own).toEqual([
      // A web page shown when the site fails, not an email.
      "src/lib/error-page.ts",
      "src/lib/messaging/customer-email.ts",
      // The owner's own sign-in code.
      "src/lib/owner/sign-in-email.ts",
      // To the shop's own inbox.
      "src/routes/api/public/send-booking-email.ts",
      "src/server/booking/quote-request.server.ts",
    ]);
  });
});
