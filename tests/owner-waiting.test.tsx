// Phase E: four tabs, one Waiting list, one number. Offline; renders only.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { QuotesOutView } from "../src/components/owner/QuotesOutView";
import { TodayView } from "../src/components/owner/TodayView";
import { WaitingView } from "../src/components/owner/WaitingView";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import {
  makeDemoConversations,
  makeDemoDrafts,
  makeDemoInquiries,
  makeDemoQuotes,
  makeDemoRequests,
} from "../src/lib/owner/demo-fixtures";
import type { Conversation } from "../src/lib/owner/inbox";
import { OWNER_TAB_PATHS, ownerLocationTitle, ownerTabForPath } from "../src/lib/owner/navigation";
import { requestToInquiry } from "../src/lib/owner/quotes";
import {
  MISSED_AFTER_MS,
  MISSED_HEADING,
  WAITING_HEADINGS,
  isMissed,
  shortWhen,
  waitedShort,
  waitingBadge,
  waitingCounts,
  waitingLine,
  waitingLists,
  waitingTotal,
} from "../src/lib/owner/waiting";

const NOW = Date.parse("2026-12-07T15:00:00Z");
const noop = {
  confirm: async () => ({ ok: true }),
  reschedule: async () => ({ ok: true }),
  decline: async () => ({ ok: true }),
} as never;
const inbox = {
  loadThread: async () => ({ access: "ok" as const, messages: [] }),
  sendReply: async () => ({ sent: false }),
};
const requests = makeDemoRequests(NOW);
const inquiries = makeDemoInquiries(NOW);
const conversations = makeDemoConversations(NOW);
const lists = waitingLists({ requests, inquiries, conversations }, NOW);

function view(extra: Partial<Parameters<typeof WaitingView>[0]> = {}) {
  return renderToStaticMarkup(
    <WaitingView
      requests={{ state: "ok", data: requests }}
      inquiries={{ state: "ok", data: inquiries }}
      messages={{ state: "ok", data: { conversations, sendingEnabled: false } }}
      builder={{
        map: [],
        catalog: CATALOG_SNAPSHOT,
        holds: [],
        statedPrices: [],
        drafts: makeDemoDrafts(NOW),
        onPutAway: () => {},
      }}
      now={NOW}
      offline={false}
      actions={noop}
      inbox={inbox}
      {...extra}
    />,
  );
}

describe("four tabs", () => {
  test("Today, Waiting, Money, Ask, and nothing else", () => {
    expect([...OWNER_TAB_PATHS]).toEqual(["/app", "/app/waiting", "/app/money", "/app/assistant"]);
    expect(ownerLocationTitle("/app/waiting")).toBe("Waiting");
    const chrome = readFileSync("src/components/owner/AppChrome.tsx", "utf8");
    expect(chrome).toContain("grid-cols-4");
    expect(chrome).not.toMatch(/grid-cols-[56]/);
    expect([...chrome.matchAll(/label: "(\w+)"/g)].map((m) => m[1])).toEqual([
      "Today",
      "Waiting",
      "Money",
      "Ask",
    ]);
  });
  test("the demo has the same four tabs, Ask included", () => {
    for (const [screen, tab] of [
      ["today", "/app"],
      ["waiting", "/app/waiting"],
      ["money", "/app/money"],
      ["ask", "/app/assistant"],
    ] as const)
      expect(ownerTabForPath("", screen)).toBe(tab);
    const demo = readFileSync("src/routes/app_.demo.tsx", "utf8");
    // The demo's Ask says what it is; it holds no way to type or send.
    const ask = demo.slice(demo.indexOf('screen === "ask"'), demo.indexOf("<TodayViewSwitch"));
    expect(ask).toContain("isn't part");
    expect(ask).not.toMatch(/<(input|textarea|form|AssistantView)/);
  });
  test("the old addresses still lead somewhere: Requests and Inbox to Waiting, Quotes by whose move it is", () => {
    for (const file of ["requests", "inbox", "quotes"])
      expect(readFileSync(`src/routes/app.${file}.tsx`, "utf8")).toContain("throw redirect(");
    const quotes = readFileSync("src/routes/app.quotes.tsx", "utf8");
    expect(quotes).toContain('to: "/app/waiting"');
    expect(quotes).toContain('to: "/app/money"');
  });
});

describe("one definition of waiting", () => {
  test("bookings by the time asked for, soonest first; prices and replies by longest wait", () => {
    const starts = lists.confirm.map((r) => Date.parse(r.startTime));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    const received = lists.price.map((q) => Date.parse(q.receivedAt));
    expect(received).toEqual([...received].sort((a, b) => a - b));
    const since = lists.reply.map((x) => Date.parse(x.since));
    expect(since).toEqual([...since].sort((a, b) => a - b));
    // Every request is in exactly one of the two lists.
    expect(lists.confirm.length + lists.missed.length).toBe(requests.length);
  });
  const booking = (id: string, startHours: number, askedDays: number) => ({
    id,
    name: id,
    service: "Full Detail",
    vehicle: null,
    phone: null,
    startTime: new Date(NOW + startHours * 3_600_000).toISOString(),
    endTime: new Date(NOW + (startHours + 0.5) * 3_600_000).toISOString(),
    createdAt: new Date(NOW - askedDays * 86_400_000).toISOString(),
  });
  const only = (rs: ReturnType<typeof booking>[]) =>
    waitingLists({ requests: rs, inquiries: [], conversations: [] }, NOW);
  test("tomorrow morning is never below something asked weeks ago for a later day", () => {
    const l = only([booking("next-week", 7 * 24, 40), booking("tomorrow", 20, 0.1)]);
    expect(l.confirm.map((r) => r.id)).toEqual(["tomorrow", "next-week"]);
  });
  test("the line between live and missed is one constant: 48 hours after the time asked for", () => {
    expect(MISSED_AFTER_MS).toBe(48 * 3_600_000);
    const l = only([
      booking("gone-47h", -47, 3),
      booking("gone-49h", -49, 3),
      booking("gone-6w", -42 * 24, 50),
      booking("gone-5w", -35 * 24, 56),
      booking("ahead", 5, 1),
    ]);
    expect(l.confirm.map((r) => r.id)).toEqual(["gone-47h", "ahead"]);
    // Missed: asked longest ago first, whatever day each was for.
    expect(l.missed.map((r) => r.id)).toEqual(["gone-5w", "gone-6w", "gone-49h"]);
    expect(isMissed({ startTime: new Date(NOW - MISSED_AFTER_MS).toISOString() }, NOW)).toBe(false);
    expect(isMissed({ startTime: new Date(NOW - MISSED_AFTER_MS - 1).toISOString() }, NOW)).toBe(
      true,
    );
    // A time that cannot be read stays counted rather than dropping out of sight.
    expect(isMissed({ startTime: "not a date" }, NOW)).toBe(false);
    // The number is written once.
    const src = ["src/lib/owner", "src/components/owner", "src/routes", "src/server/owner"]
      .flatMap((d) => readdirSync(d).map((f) => `${d}/${f}`))
      .filter((f) => /\.tsx?$/.test(f) && readFileSync(f, "utf8").includes("isMissed("));
    expect(src.sort()).toEqual(["src/lib/owner/waiting.ts"]);
    expect(readFileSync("src/lib/owner/today-work.ts", "utf8")).not.toMatch(/48 \* 60/);
  });
  test("missed requests are outside the number: with nothing live it reads zero", () => {
    const l = only([booking("gone-6w", -42 * 24, 50), booking("gone-5w", -35 * 24, 56)]);
    const counts = waitingCounts({ confirm: l.confirm, price: l.price, reply: l.reply });
    expect(waitingTotal(counts)).toBe(0);
    expect(waitingBadge(waitingTotal(counts))).toBe("0");
    expect(waitingLine(waitingTotal(counts))).toBe("Nothing waiting on you");
    expect(l.missed).toHaveLength(2);
  });
  test("a read that failed is still unknown, never a confident zero", () => {
    // Requests did not load: nothing can be called missed or live, so no number.
    expect(waitingTotal(waitingCounts({ confirm: null, price: null, reply: [] }))).toBeNull();
    expect(waitingBadge(null)).toBe("?");
    const hook = readFileSync("src/lib/owner/use-waiting.ts", "utf8");
    expect(hook).toContain("confirm: requests.data ? lists.confirm : null");
    expect(hook).toContain("reply: conversations ? lists.reply : null");
    const failed = view({ requests: { state: "failed", why: "Couldn't load booking requests." } });
    expect(failed).not.toContain('data-waiting-count="confirm"');
    expect(failed).not.toContain("data-missed-count");
    expect(failed).not.toContain("Nothing waiting on you");
    expect(failed).toContain("The count isn&#x27;t complete yet");
  });
  test("a booking request is counted once, under confirm, even when it is also offered for a quote", () => {
    const both = waitingLists(
      {
        requests,
        inquiries: [...inquiries, ...requests.map(requestToInquiry)],
        conversations,
      },
      NOW,
    );
    expect(both.price.length).toBe(lists.price.length);
  });
  test("someone who only asked for a time on the website is the booking, not a second item under reply", () => {
    const asked: Conversation = {
      id: "c-asked",
      contactId: null,
      name: "Asked Online",
      phone: null,
      email: null,
      preview: "Website request",
      lastAt: new Date(NOW - 3_600_000).toISOString(),
      lastDirection: "outbound",
      standing: {
        state: "waiting",
        ask: "requested",
        askedAt: new Date(NOW - 3_600_000).toISOString(),
        notice: true,
      },
    };
    const wrote: Conversation = {
      ...asked,
      id: "c-wrote",
      name: "Wrote In",
      lastDirection: "inbound",
      standing: { ...asked.standing!, ask: "wrote", notice: false },
    };
    const l = waitingLists({ requests: [], inquiries: [], conversations: [asked, wrote] }, NOW);
    expect(l.reply.map((x) => x.c.id)).toEqual(["c-wrote"]);
  });
  test("the number is the three groups added up, and is not given while any group is unknown", () => {
    expect(waitingTotal({ confirm: 2, price: 1, reply: 3 })).toBe(6);
    expect(waitingTotal({ confirm: 0, price: 0, reply: 0 })).toBe(0);
    for (const gap of ["confirm", "price", "reply"] as const)
      expect(waitingTotal({ confirm: 2, price: 1, reply: 3, [gap]: null })).toBeNull();
    expect(waitingCounts({ confirm: [1, 2], price: null, reply: [] })).toEqual({
      confirm: 2,
      price: null,
      reply: 0,
    });
  });
  test("the badge reads the number, 0 when he is clear, and ? rather than a guess", () => {
    expect(waitingBadge(7)).toBe("7");
    expect(waitingBadge(0)).toBe("0");
    expect(waitingBadge(null)).toBe("?");
    expect(waitingBadge(140)).toBe("99+");
    expect(waitingLine(0)).toBe("Nothing waiting on you");
    expect(waitingLine(3)).toBe("3 waiting on you");
    expect(waitingLine(null)).not.toMatch(/\d/);
  });
  test("the tab bar and the line on Today take the number from the same hook", () => {
    const hook = readFileSync("src/lib/owner/use-waiting.ts", "utf8");
    expect(hook).toContain("waitingLists(");
    expect(hook).toContain("waitingTotal(");
    for (const file of ["src/routes/app.tsx", "src/routes/app.index.tsx"])
      expect(readFileSync(file, "utf8")).toContain("useWaitingCount()");
    expect(readFileSync("src/routes/app.tsx", "utf8")).toContain("waiting={waiting.total}");
    // The count shares its reads with the screens; it never polls.
    expect(hook).not.toMatch(/refetchInterval|setInterval/);
  });
  test("how long, short enough for the left of a row", () => {
    expect(waitedShort(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe("5m");
    expect(waitedShort(new Date(NOW - 3 * 3_600_000).toISOString(), NOW)).toBe("3h");
    expect(waitedShort(new Date(NOW - 2 * 86_400_000).toISOString(), NOW)).toBe("2d");
    expect(waitedShort(new Date(NOW + 60_000).toISOString(), NOW)).toBe("new");
    expect(shortWhen(new Date(NOW + 3_600_000).toISOString(), NOW)).toBe("11:00 AM");
    expect(shortWhen(new Date(NOW + 2 * 86_400_000).toISOString(), NOW)).toBe("Wed 10:00a");
    expect(shortWhen(new Date(NOW + 30 * 86_400_000).toISOString(), NOW)).toBe("Jan 6");
  });
});

describe("the Waiting screen", () => {
  const html = view();
  test("one list, three groups in order, each with its real count in the heading", () => {
    const at = (words: string) => html.indexOf(`>${words}<`);
    expect(at(WAITING_HEADINGS.confirm)).toBeGreaterThan(-1);
    expect(at(WAITING_HEADINGS.confirm)).toBeLessThan(at(WAITING_HEADINGS.price));
    expect(at(WAITING_HEADINGS.price)).toBeLessThan(at(WAITING_HEADINGS.reply));
    for (const g of ["confirm", "price", "reply"] as const)
      expect(html).toContain(`data-waiting-count="${g}"`);
    const count = (g: string) =>
      Number(new RegExp(`data-waiting-count="${g}"[^>]*>(\\d+)<`).exec(html)?.[1]);
    expect(count("confirm")).toBe(lists.confirm.length);
    expect(count("price")).toBe(lists.price.length);
    expect(count("reply")).toBe(lists.reply.length);
    const total = lists.confirm.length + lists.price.length + lists.reply.length;
    expect(html).toContain(`${total} waiting on you`);
    for (const g of ["confirm", "price", "reply", "missed"] as const)
      expect([...html.matchAll(new RegExp(`data-waiting="${g}"`, "g"))].length).toBe(
        lists[g].length,
      );
  });
  test("a fourth list under the three: missed requests to close out, with every action, not in the count", () => {
    const at = (words: string) => html.indexOf(`>${words}<`);
    expect(at(MISSED_HEADING)).toBeGreaterThan(at(WAITING_HEADINGS.reply));
    expect(lists.missed.length).toBeGreaterThan(0);
    expect(Number(/data-missed-count[^>]*>(\d+)</.exec(html)?.[1])).toBe(lists.missed.length);
    expect(html).toContain("Not in the count");
    const open = view({ allOpen: true });
    const row = open.slice(open.indexOf('data-waiting="missed"'));
    const end = row.indexOf("</li>");
    // A time that has gone by cannot be confirmed as it stands: move it, or decline.
    for (const b of ["Reschedule appointment", "Decline request"])
      expect(row.slice(0, end)).toContain(b);
  });
  test("a row is one line that cannot wrap, at least 56px tall, and closed until he taps it", () => {
    const row = readFileSync("src/components/owner/Row.tsx", "utf8");
    expect(row).toContain("min-h-14");
    expect(row.match(/truncate/g)?.length).toBeGreaterThanOrEqual(3);
    expect(row).toContain("whitespace-nowrap");
    expect(html).not.toContain("data-row-detail");
    expect(html).not.toContain("Confirm appointment");
    expect([...html.matchAll(/aria-expanded="false"/g)].length).toBeGreaterThanOrEqual(
      lists.confirm.length + lists.price.length + lists.reply.length,
    );
  });
  test("opening a row leaves every row where it was: several can be open, none closes another", () => {
    const row = readFileSync("src/components/owner/Row.tsx", "utf8");
    // The detail is rendered after the row's own line, inside the same list item.
    expect(row.indexOf("data-row-detail")).toBeGreaterThan(row.indexOf("aria-expanded"));
    expect(row).not.toMatch(/scrollTo|scrollIntoView/);
    expect(row).toContain("new Set(");
  });
  const open = view({ allOpen: true, onOpenCustomer: () => {}, onOpenSent: () => {} });
  test("every action the three screens had is in the opened rows", () => {
    for (const words of [
      // Requests
      "Confirm appointment",
      "Reschedule appointment",
      "Decline request",
      "You call them or text them first",
      "Build a quote for",
      "Opens the quote builder. Nothing is sent until you review it.",
      // Quotes: jobs to price
      "Asked for a quote on the website. No time is held in your calendar.",
      "Done with this request",
      // Inbox
      "Reply by text",
      "Review exact text",
      "Call back",
      // and what sat beside them
      "Sent to customers",
      "Call tracking isn",
      "Other messages",
    ])
      expect(open).toContain(words);
  });
  test("Confirm and Reschedule still say the customer is emailed either way", () => {
    const captions = [...open.matchAll(/(gets a text and an email|They still get an email)\./g)];
    // One under Confirm and one under Reschedule on every booking still ahead; one on a missed one.
    expect(captions.length).toBeGreaterThanOrEqual(lists.confirm.length);
    expect(open).not.toMatch(/No message is sent|Nothing is sent to the customer when you confirm/);
  });
  test("a group that could not be read says so, keeps the others, and withholds the total", () => {
    const partial = view({ messages: { state: "failed", why: "Couldn't load messages." } });
    expect(partial).toContain("Couldn&#x27;t load messages.");
    expect(partial).toContain('data-waiting-count="confirm"');
    expect(partial).not.toContain('data-waiting-count="reply"');
    expect(partial).not.toMatch(/\d+ waiting on you/);
    expect(partial).toContain("The count isn&#x27;t complete yet");
  });
  test("nothing waiting is said plainly, once", () => {
    const clear = view({
      requests: { state: "ok", data: [] },
      inquiries: { state: "ok", data: [] },
      messages: { state: "ok", data: { conversations: [], sendingEnabled: false } },
    });
    // The headline says it in two lines; the line under it says it once more in full.
    expect(clear).toMatch(
      /data-headline[^>]*><span[^>]*>You&#x27;re<\/span><span[^>]*>clear\.<\/span>/,
    );
    expect(clear).toContain("Nothing waiting on you.");
    expect(clear.match(/clear\./g)?.length).toBe(1);
    expect(clear).not.toContain("data-waiting=");
  });
  test("the quote builder stays shut until what it prices from has loaded", () => {
    const loading = view({ builder: null, builderNote: "Loading your price list…", allOpen: true });
    expect(loading).toContain("Loading your price list…");
    const build = /<button[^>]*>Build a quote for[^<]*<\/button>/g;
    const price = loading.slice(
      loading.indexOf('id="waiting-price"'),
      loading.indexOf('id="waiting-reply"'),
    );
    // Not greyed out: the button is not drawn at all until it can open the builder.
    expect(price.match(build)).toBeNull();
    // The rows are there and say why, so the missing button is not a missing list.
    expect(price).toContain('data-waiting="price"');
    expect(price).not.toContain('disabled=""');
  });
  test("a link to build a quote is not used up while the builder is still loading", () => {
    const src = readFileSync("src/components/owner/WaitingView.tsx", "utf8");
    expect(src).toContain("(builder.ready || builderFailed)");
    expect(src).not.toContain("builder.ready || !!builderNote");
    const page = readFileSync("src/routes/app.waiting.tsx", "utf8");
    expect(page).toContain("builderFailed={builderFailed}");
  });
  test("one search control, under the title, and it cannot act on anyone", () => {
    expect([...html.matchAll(/data-list-search/g)].length).toBe(1);
    const src = readFileSync("src/components/owner/WaitingView.tsx", "utf8");
    expect(src.match(/<ListSearch\b/g)?.length).toBe(1);
    expect(src.indexOf("<ListSearch")).toBeLessThan(src.indexOf('on("confirm") &&'));
  });
});

describe("sent quotes, on Money", () => {
  const quotes = makeDemoQuotes(NOW);
  const html = renderToStaticMarkup(
    <QuotesOutView
      allOpen
      quotes={quotes}
      now={NOW}
      startedAt={new Date(NOW - 30 * 86_400_000).toISOString()}
    />,
  );
  const cents = (section: string) =>
    [
      ...html.matchAll(
        new RegExp(
          `data-quote-section="${section}"[\\s\\S]*?data-row-lead[^>]*>\\$([\\d,.]+)<`,
          "g",
        ),
      ),
    ].map((m) => Number((m[1] ?? "").replace(/,/g, "")));
  test("every row leads with the amount", () => {
    const leads = [...html.matchAll(/data-row-lead[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(leads.length).toBe([...html.matchAll(/data-quote-section=/g)].length);
    expect(leads.length).toBeGreaterThan(0);
    for (const lead of leads) expect(lead).toMatch(/^\$[\d,]+\.\d\d$/);
  });
  test("quotes still out and quotes gone quiet are biggest first", () => {
    for (const section of ["open", "quiet", "accepted"]) {
      const amounts = cents(section);
      expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
    }
    expect(cents("open").length + cents("quiet").length).toBeGreaterThan(0);
  });
  test("every quote is in exactly one section, so nothing sent is on no screen", () => {
    expect([...html.matchAll(/data-quote-section=/g)].length).toBe(
      Math.min(quotes.length, [...html.matchAll(/data-quote-section=/g)].length),
    );
    const counts = [...html.matchAll(/data-quotes-count="\w+"[^>]*>(\d+)</g)].map((m) =>
      Number(m[1]),
    );
    expect(counts.reduce((a, b) => a + b, 0)).toBe(quotes.length);
  });
  test("chasing is still a message to copy: nothing is sent from Money", () => {
    expect(html).toContain("Write a chase message");
    expect(html).toContain("Nothing is sent to");
    const src = readFileSync("src/components/owner/QuotesOutView.tsx", "utf8");
    expect(src).not.toMatch(/quote-send|ownerSendReply|sendQuote|prepareSend/);
  });
});

describe("Today names the tab's number, unknown included", () => {
  const today = (waitingTotal: number | null) =>
    renderToStaticMarkup(
      <TodayView
        needs={[]}
        today={[]}
        waitingTotal={waitingTotal}
        fetchedAt={NOW}
        status="success"
        offline={false}
        onRefresh={() => {}}
      />,
    );
  test("a group that did not load is never read as nothing waiting", () => {
    const unknown = today(null);
    expect(unknown).toContain("Waiting count not loaded");
    expect(unknown).not.toContain("Nothing waiting on you");
    expect(today(3)).toContain("3 waiting on you");
    expect(today(0)).toContain("Nothing waiting on you");
  });
  test("Today repeats nothing that is on Waiting: the number, and the way across", () => {
    const html = renderToStaticMarkup(
      <TodayView
        allOpen
        needs={requests}
        today={[]}
        conversations={conversations}
        inquiries={inquiries}
        waitingLink={<a href="/app/waiting">across</a>}
        fetchedAt={NOW}
        status="success"
        offline={false}
        onRefresh={() => {}}
      />,
    );
    expect(html).not.toMatch(/Needs you|data-need=|data-work=|Confirm appointment|older missed/);
    for (const r of requests) expect(html).not.toContain(r.name);
    expect(html).toContain("data-waiting-line");
    const src = readFileSync("src/components/owner/TodayView.tsx", "utf8");
    expect(src).not.toMatch(/RequestCard|RequestSheet|useUndoableDecline/);
  });
  test("the real page passes the tab's own number to the headline", () => {
    expect(readFileSync("src/routes/app.index.tsx", "utf8")).toContain(
      "waitingTotal={waiting.total}",
    );
  });
});
