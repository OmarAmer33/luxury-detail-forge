// The email that carries a quote. Its one job that must never fail again: the
// link a customer taps is Wave's own address for the quote, exactly as Wave
// gave it. On 1 Jan 2027 the button in Wave's own email was found to go
// through a tracking redirect that returned a blank page, so no customer could
// open or accept a quote. Offline: nothing is sent.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AGAIN_SAME, QUOTE_GOES, answerLine, askOnce } from "../src/lib/assistant/contract";
import {
  QUOTE_EMAIL_FROM,
  QUOTE_EMAIL_LOGO,
  quoteEmail,
  sizePhrase,
  type QuoteEmailInput,
} from "../src/lib/owner/quote-email";
import { estimateToQuote, type WaveEstimate } from "../src/lib/owner/wave-map";
import { quoteHas, quoteState } from "../src/lib/owner/quotes";
import { waveLink } from "../src/lib/owner/wave-link";
import { isOpenQuote, wentOut } from "../src/server/assistant/tools/send.server";

// The shape Wave's API gave for all 356 of the shop's quotes on 1 Jan 2027.
const LINK =
  "https://next.waveapps.com/a/estimates/5bf99373-ec14-47e3-aad1-cca868ccb05d/public/2682510521327994657/269181bd9a8a42e6ac6076374ada6b62";
const base: QuoteEmailInput = {
  customer: "vanessa goode",
  number: "381",
  size: "suv",
  items: [{ name: "Elite Full Detail (SUV/Pick Ups)", cents: 38000 }],
  discountCents: 0,
  taxCents: 2518,
  totalCents: 40518,
  validUntil: "2027-01-31",
  link: LINK,
};
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

describe("the quote email", () => {
  test("says the amount, what it covers, the size he gave and how long it is good for, from the shop", () => {
    const mail = quoteEmail(base)!;
    expect(mail.subject).toBe("Your quote from Top Elite Auto Detailing (381)");
    expect(mail.text).toBe(
      [
        "Hi Vanessa,",
        "",
        "Here is your quote from Top Elite Auto Detailing for your SUV.",
        "",
        "Elite Full Detail (SUV/Pick Ups): $380.00",
        "State tax: $25.18",
        "Total: $405.18",
        "",
        "This quote is good until January 31, 2027.",
        "",
        "See your quote and accept it here:",
        LINK,
        "",
        "Questions? Reply to this email or call us at (908) 293-3934.",
        "",
        "Top Elite Auto Detailing · 3 Dundar Rd, Springfield, NJ 07081 · (908) 293-3934 · topeliteauto.com",
      ].join("\n"),
    );
    for (const said of [
      "$405.18",
      "Elite Full Detail (SUV/Pick Ups)",
      "for your SUV",
      "January 31, 2027",
    ])
      expect(mail.html).toContain(said);
    expect(QUOTE_EMAIL_FROM).toBe("Top Elite Auto Detailing <bookings@mail.topeliteauto.com>");
  });

  test("the only link is Wave's, byte for byte, with nothing wrapped round it or added to it", () => {
    const mail = quoteEmail(base)!;
    expect(hrefs(mail.html)).toEqual([LINK]);
    expect(mail.html.match(/<a\b/g)).toHaveLength(1);
    expect(mail.text.match(/https?:\/\/\S+/g)).toEqual([LINK]);
    // The logo is a picture from the shop's own site and is not a link.
    expect([...mail.html.matchAll(/src="([^"]*)"/g)].map((m) => m[1])).toEqual([QUOTE_EMAIL_LOGO]);
    expect(mail.html).not.toMatch(/<a[^>]*>\s*<img/);
    expect(mail.html + mail.text).not.toMatch(
      /pstmrk|utm_|redirect|bit\.ly|tracking|<script|onclick/i,
    );
    // An address with characters a careless builder would rewrite still comes through untouched.
    const odd = "https://link.waveapps.com/d9hs98-hk6t9t?a=1&b=2";
    expect(hrefs(quoteEmail({ ...base, link: odd })!.html)).toEqual([odd]);
  });

  test("a link that is not Wave's own builds no email at all", () => {
    for (const link of [
      "",
      "https://attacker.example/a/estimates/x/public/y/z",
      "https://next.waveapps.com.evil.example/a/estimates/x/public/y/z",
      LINK.replace("https:", "http:"),
      LINK.replace("https://", "https://user:pw@"),
      `https://track.pstmrk.it/3s/${encodeURIComponent(LINK)}`,
      "https://next.waveapps.com/login",
      `${LINK}" onclick="x`,
      `${LINK} `,
      "javascript:alert(1)",
    ]) {
      expect({ link, ok: waveLink(link) }).toEqual({ link, ok: false });
      expect(quoteEmail({ ...base, link })).toBeNull();
    }
    expect(waveLink(LINK)).toBe(true);
    expect(waveLink("https://link.waveapps.com/d9hs98-hk6t9t")).toBe(true);
    expect(waveLink(null)).toBe(false);
    expect(waveLink(undefined)).toBe(false);
  });

  test("no size: nothing is said about the vehicle; a make or model is never written", () => {
    const mail = quoteEmail({ ...base, size: null })!;
    expect(mail.text).toContain("Here is your quote from Top Elite Auto Detailing.");
    expect(sizePhrase(null)).toBe("");
    expect(sizePhrase("car")).toBe(" for your car");
    expect(sizePhrase("xl")).toBe(" for your large suv or truck");
  });

  test("a name that gives no first name is not guessed at, and a name cannot inject markup", () => {
    expect(quoteEmail({ ...base, customer: "ZZ TEST - DELETE ME" })!.text).toStartWith("Hello,");
    const mail = quoteEmail({
      ...base,
      items: [{ name: 'Tint <b>"dark"</b> & more', cents: 100 }],
    })!;
    expect(mail.html).toContain("Tint &lt;b&gt;&quot;dark&quot;&lt;/b&gt; &amp; more");
    expect(hrefs(mail.html)).toEqual([LINK]);
  });

  test("a discount is shown, and a quote with no end date does not invent one", () => {
    const mail = quoteEmail({ ...base, discountCents: 3800, validUntil: null })!;
    expect(mail.text).toContain("Discount: -$38.00");
    expect(mail.text).not.toContain("good until");
  });

  test("it reads on a phone and in dark mode, and the header carries the wordmark with the red rule", () => {
    const { html } = quoteEmail(base)!;
    expect(html).toContain('name="viewport"');
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain('name="color-scheme" content="light dark"');
    expect(html).toContain("max-width:560px");
    expect(html).toContain("border-bottom:4px solid #A92003");
    expect(html).toContain('alt="Top Elite Auto Detailing"');
    // The wordmark is the shop's own file, copied as it is.
    const served = readFileSync(join(import.meta.dir, "../public/email/logo.png"));
    const source = readFileSync(join(import.meta.dir, "../src/assets/logo-dark.png"));
    expect(served.equals(source)).toBe(true);
  });
});

describe("what he is asked before a quote goes is unchanged where it matters", () => {
  test("the question line is word for word this morning's, and the line above it no longer says Wave emails it", () => {
    expect(answerLine("it goes to their email")).toBe(
      "Reply yes and it goes to their email. Reply no and nothing happens.",
    );
    expect(askOnce(["A quote."], [QUOTE_GOES], "it goes to their email")).toBe(
      "A quote.\n\nThe quote is emailed to the customer. Once it's gone I can't pull it back from here.\n\nReply yes and it goes to their email. Reply no and nothing happens.",
    );
    expect(AGAIN_SAME).toBe("The same quote is emailed again. Nothing on it changes.");
    const preview = readFileSync(
      join(import.meta.dir, "../src/components/owner/QuotePreviewView.tsx"),
      "utf8",
    );
    expect(preview).toContain("It is emailed with a link to this quote in Wave.");
    expect(preview).not.toContain("Wave emails it");
  });
});

describe("a quote the app emailed and then marked as sent in Wave reads as sent everywhere", () => {
  const NOW = Date.parse("2027-01-02T15:00:00Z");
  const estimate = (over: Partial<WaveEstimate>): WaveEstimate => ({
    id: "est-1",
    estimateNumber: "381",
    status: "SENT",
    estimateDate: "2027-01-01",
    dueDate: "2027-01-31",
    createdAt: "2027-01-01T14:45:00.000Z",
    lastSentAt: "2027-01-01T14:46:00.000Z",
    lastViewedAt: null,
    viewUrl: LINK,
    total: { value: "405.18" } as WaveEstimate["total"],
    customer: { name: "vanessa goode", email: "v@example.com", phone: null, mobile: null },
    items: [{ product: { name: "Elite Full Detail (SUV/Pick Ups)" } }],
    history: [],
    payments: [],
    ...over,
  });
  const skipped = () => ({ drafts: 0, rejected: 0, unreadable: 0 });

  test("with the time Wave recorded: sent, open, may be chased, may be texted its link or emailed again", () => {
    const q = estimateToQuote(estimate({}), skipped())!;
    expect(quoteState(q, NOW)).toBe("sent");
    expect(q.events.find((e) => e.type === "sent")?.at).toBe("2027-01-01T14:46:00.000Z");
    expect(isOpenQuote(q, NOW)).toBe(true);
    expect(wentOut(q, NOW)).toBe(true);
    expect(waveLink(q.viewUrl)).toBe(true);
  });

  test("even if Wave recorded no time for it: still sent, open and chaseable, never 'saved'", () => {
    const q = estimateToQuote(estimate({ lastSentAt: null }), skipped())!;
    expect(quoteHas(q, "sent")).toBe(true);
    expect(quoteState(q, NOW)).toBe("sent");
    expect(isOpenQuote(q, NOW)).toBe(true);
    expect(wentOut(q, NOW)).toBe(true);
  });

  test("a quote that was only saved (the email went but Wave was never marked) is not chased: he is told at the time", () => {
    const q = estimateToQuote(estimate({ status: "APPROVED", lastSentAt: null }), skipped())!;
    expect(quoteState(q, NOW)).toBe("saved");
    expect(isOpenQuote(q, NOW)).toBe(false);
  });
});
