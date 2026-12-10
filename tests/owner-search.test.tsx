// Search and filter on the list screens: one control, one set of rules, and
// the real totals never change because something is being looked for.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { InboxView } from "../src/components/owner/InboxView";
import { QuotesView } from "../src/components/owner/QuotesView";
import { RequestsView, type RequestActions } from "../src/components/owner/RequestsView";
import { SentView } from "../src/components/owner/SentView";
import { CustomerView } from "../src/components/owner/CustomerView";
import { buildCustomer, customerKey } from "../src/lib/owner/customer";
import {
  makeDemoConversations,
  makeDemoInquiries,
  makeDemoQuotes,
  makeDemoRequests,
  makeDemoSentActivity,
} from "../src/lib/owner/demo-fixtures";
import { isHistory, requestToInquiry } from "../src/lib/owner/quotes";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import {
  cleanQuery,
  listSearchParams,
  matchesSearch,
  noMatchWords,
  readListSearch,
  searchStatus,
  showAllLabel,
} from "../src/lib/owner/search";

const NOW = Date.parse("2026-12-10T17:07:20Z");
const STARTED = new Date(NOW - 30 * 86_400_000).toISOString();
const noop: RequestActions = {
  confirm: async () => {},
  reschedule: async () => {},
  decline: async () => {},
};
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("what a search matches", () => {
  const sofia = {
    name: "Sofia Lindqvist",
    phone: "(908) 293-3934",
    vehicle: "2022 Kia Telluride — green",
    service: "Full Detail",
  };

  test("by name, vehicle and service, in any case, every word required", () => {
    expect(matchesSearch("sofia", sofia)).toBe(true);
    expect(matchesSearch("LINDQ", sofia)).toBe(true);
    expect(matchesSearch("telluride", sofia)).toBe(true);
    expect(matchesSearch("full detail", sofia)).toBe(true);
    expect(matchesSearch("sofia telluride", sofia)).toBe(true);
    expect(matchesSearch("sofia tahoe", sofia)).toBe(false);
    expect(matchesSearch("2022", sofia)).toBe(true); // the model year is part of the car
    expect(matchesSearch("  ", sofia)).toBe(true);
    expect(matchesSearch("Sofía", sofia)).toBe(true);
  });

  test("by phone: the last four digits, and the full number in any format", () => {
    expect(matchesSearch("3934", sofia)).toBe(true);
    expect(matchesSearch("9082933934", sofia)).toBe(true);
    expect(matchesSearch("908-293-3934", sofia)).toBe(true);
    expect(matchesSearch("(908) 293 3934", sofia)).toBe(true);
    expect(matchesSearch("+1 908 293 3934", sofia)).toBe(true);
    // Still typing the full number: the list must not empty on the way there.
    for (const typed of ["908", "9082", "90829", "908293", "908 293 39"])
      expect(matchesSearch(typed, sofia)).toBe(true);
    // Digits from the middle of a number are not how anyone remembers it.
    expect(matchesSearch("2933", sofia)).toBe(false);
    expect(matchesSearch("3935", sofia)).toBe(false);
    expect(matchesSearch("9082933935", sofia)).toBe(false);
    expect(matchesSearch("3934", { ...sofia, phone: null })).toBe(false);
  });

  test("never by record id or quote number", () => {
    const quote = makeDemoQuotes(NOW)[0]!;
    const fields = { ...quote, name: quote.customer };
    expect(quote.number).toBeTruthy();
    expect(matchesSearch(quote.number, fields)).toBe(false);
    expect(matchesSearch(quote.id, fields)).toBe(false);
    const request = makeDemoRequests(NOW)[0]!;
    expect(matchesSearch(request.id, request)).toBe(false);
  });

  test("the 'On file:' mark on a matched car is not searchable text", () => {
    const item = { name: "A", vehicle: "On file: 2019 Honda Civic" };
    expect(matchesSearch("civic", item)).toBe(true);
    expect(matchesSearch("file", item)).toBe(false);
  });

  test("the address keeps a tidy, bounded query", () => {
    expect(cleanQuery("  sofia   lind ")).toBe("sofia lind");
    expect(cleanQuery("x".repeat(200))).toHaveLength(60);
    expect(cleanQuery(42)).toBe("");
    expect(readListSearch({ q: " tahoe ", show: "soon", other: 1 })).toEqual({
      q: "tahoe",
      show: "soon",
    });
    expect(readListSearch({ q: "   " })).toEqual({});
    expect(listSearchParams({ q: " ", show: null })).toEqual({ q: undefined, show: undefined });
  });
});

describe("what the control says", () => {
  test("what is shown is counted apart from the real total", () => {
    expect(
      searchStatus({
        shown: 2,
        total: 17,
        one: "request",
        many: "requests",
        q: "sofia",
        filter: null,
      }),
    ).toBe("Showing 2 of 17 requests · matching “sofia”");
    expect(
      searchStatus({ shown: 1, total: 1, one: "request", many: "requests", q: "", filter: "Soon" }),
    ).toBe("Showing 1 of 1 request · only Soon");
    expect(showAllLabel(17, "request", "requests")).toBe("Show all 17 requests");
  });

  test("an empty result says what was searched for and that nothing matched", () => {
    expect(noMatchWords({ q: "zzz", filter: null, elsewhere: 0 })).toEqual({
      title: "Nothing matches “zzz”",
      detail: "Nothing on this screen has that name, phone number, car or service.",
    });
    expect(noMatchWords({ q: "sofia", filter: "Answered", elsewhere: 1 }).detail).toBe(
      "Nothing under Answered has that name, phone number, car or service. 1 match is outside Answered.",
    );
    expect(noMatchWords({ q: "", filter: "Soon", elsewhere: 0 }).title).toBe(
      "Nothing under Soon right now",
    );
  });
});

describe("on the screens", () => {
  const requests = makeDemoRequests(NOW);
  const requestsHtml = (q: string, show: string | null = null) =>
    text(
      renderToStaticMarkup(
        <RequestsView
          requests={requests}
          status="success"
          checkedAt={NOW}
          actions={noop}
          search={{ q, show }}
        />,
      ),
    );

  test("Requests: the waiting count stays the real total while a search narrows the list", () => {
    const all = requestsHtml("");
    expect(all).toContain(`${requests.length} waiting`);
    expect(all).not.toContain("Showing");
    const found = requestsHtml("sofia");
    expect(found).toContain(`${requests.length} waiting`);
    expect(found).toContain(`Showing 1 of ${requests.length} requests · matching “sofia”`);
    expect(found).toContain(`Show all ${requests.length} requests`);
    expect(found).toContain("Sofia Lindqvist");
    expect(found).not.toContain("Theo Brandt");
  });

  test("Requests: filters use the words already on the cards, and a stale one is ignored", () => {
    const html = requestsHtml("", "soon");
    expect(html).toContain("only Soon");
    expect(html).not.toContain("Missed — still needs a new time");
    expect(requestsHtml("", "not-a-state")).not.toContain("Showing");
  });

  test("Requests: the filter buttons are folded away until something narrows the list", () => {
    const raw = (q: string, show: string | null) =>
      renderToStaticMarkup(
        <RequestsView
          requests={requests}
          status="success"
          checkedAt={NOW}
          actions={noop}
          search={{ q, show }}
        />,
      );
    const idle = raw("", null);
    expect(idle).toContain('role="searchbox"');
    expect(idle).not.toContain('aria-label="Show only"');
    // They open from a Filter button beside the box, not by tapping into it.
    expect(idle).toContain('aria-label="Filter Requests"');
    expect(idle).toContain('aria-expanded="false"');
    // A filter that is on keeps the buttons and their counts in view.
    expect(raw("", "past")).toContain('aria-label="Show only"');
    expect(raw("", "past")).toContain('aria-expanded="true"');
    expect(text(raw("", "past"))).toMatch(/Missed\s+\d+/);
    expect(text(raw("", "past"))).toContain("only Missed");
    // The filter and the heading over the same cards use one word.
    expect(idle).toContain("Missed — still needs a new time");
    expect(idle).not.toContain("Elapsed");
  });

  test("Requests: nothing found is said, with the way back, and never 'all caught up'", () => {
    const html = requestsHtml("zzzz");
    expect(html).toContain("Nothing matches “zzzz”");
    expect(html).toContain(`Show all ${requests.length} requests`);
    expect(html).not.toContain("No requests waiting");
    expect(html).not.toContain("all caught up");
  });

  const quotes = makeDemoQuotes(NOW);
  const inquiries = [...makeDemoInquiries(NOW), ...requests.map(requestToInquiry)];
  const quotesHtml = (q: string, show: string | null = null) =>
    renderToStaticMarkup(
      <QuotesView
        inquiries={inquiries}
        quotes={quotes}
        map={[]}
        catalog={CATALOG_SNAPSHOT}
        now={NOW}
        startedAt={STARTED}
        search={{ q, show }}
      />,
    );
  const actionLine = (html: string) => /(\d+) items? needs? action/.exec(text(html))?.[1];

  test("Quotes: the action count never moves, and 'all shown below' is only said when true", () => {
    const all = quotesHtml("");
    expect(text(all)).toContain("action · all shown below");
    for (const html of [quotesHtml("sofia"), quotesHtml("", "to-chase"), quotesHtml("zzzz")]) {
      expect(actionLine(html)).toBe(actionLine(all));
      expect(text(html)).not.toContain("all shown below");
    }
    expect(text(quotesHtml("zzzz"))).toContain(
      `Show all ${inquiries.length + quotes.length} items`,
    );
  });

  test("Quotes: a search reaches history, and history never appears as needing him", () => {
    const startMs = Date.parse(STARTED);
    // An older quote whose customer has nothing live: all they have is history.
    const old = quotes.find(
      (q) =>
        isHistory(q, NOW, startMs) &&
        !quotes.some((o) => o.customer === q.customer && !isHistory(o, NOW, startMs)) &&
        !inquiries.some((i) => i.name === q.customer),
    );
    expect(old).toBeDefined();
    const html = quotesHtml(old!.customer);
    const sentAt = html.indexOf("Sent quotes</h2>");
    expect(sentAt).toBeGreaterThan(-1);
    // Found, and only under Sent quotes: no work heading sits above it.
    expect(html.indexOf(old!.customer, sentAt)).toBeGreaterThan(sentAt);
    const above = html.slice(html.indexOf("data-list-search"), sentAt);
    expect(above).not.toContain("Needs you</h2>");
    expect(above).not.toContain("Needs a quote</h2>");
    expect(above).not.toContain("To chase</h2>");
    expect(above).not.toContain("Accepted — book it");
  });

  const conversations = makeDemoConversations(NOW);
  const inboxHtml = (q: string, show: string | null = null) =>
    text(
      renderToStaticMarkup(
        <InboxView
          conversations={conversations}
          now={NOW}
          openQuotes={[]}
          offline={false}
          sendingEnabled={false}
          search={{ q, show }}
          actions={{
            loadThread: async () => ({ access: "ok", messages: [] }),
            sendReply: async () => ({ sent: false }),
          }}
        />,
      ),
    );

  test("Inbox: longest wait first, then answered; the totals line never changes", () => {
    const html = inboxHtml("");
    const waiting = conversations
      .filter((c) => c.lastDirection === "inbound")
      .sort((a, b) => Date.parse(a.lastAt) - Date.parse(b.lastAt));
    const answered = conversations.filter((c) => c.lastDirection === "outbound");
    const at = (name: string) => html.indexOf(name);
    for (let i = 1; i < waiting.length; i++)
      expect(at(waiting[i - 1]!.name)).toBeLessThan(at(waiting[i]!.name));
    for (const a of answered) expect(at(waiting.at(-1)!.name)).toBeLessThan(at(a.name));
    const totals = `${conversations.length} conversations · ${waiting.length} waiting for a reply`;
    expect(html).toContain(totals);
    const only = inboxHtml("", "answered");
    expect(only).toContain(totals);
    expect(only).toContain(
      `Showing ${answered.length} of ${conversations.length} conversations · only Answered`,
    );
    for (const w of waiting) expect(only).not.toContain(`${w.name} `);
  });

  test("Sent and the customer record carry the same control", () => {
    const sent = makeDemoSentActivity(NOW);
    const sentHtml = text(
      renderToStaticMarkup(
        <SentView items={sent} now={NOW} status="success" search={{ q: "zzzz", show: null }} />,
      ),
    );
    expect(sentHtml).toContain("Nothing matches “zzzz”");
    expect(sentHtml).toContain(`Show all ${sent.length} messages`);
    const first = requests[0]!;
    const customer = buildCustomer(customerKey(first), {
      requests,
      inquiries: requests.map(requestToInquiry),
      quotes,
      conversations,
    })!;
    const html = text(
      renderToStaticMarkup(
        <CustomerView
          customer={customer}
          now={NOW}
          sourceNote="x"
          onBack={() => {}}
          search={{ q: "zzzz", show: null }}
        />,
      ),
    );
    expect(html).toContain("Nothing matches “zzzz”");
    // The record's own counts are untouched by the search.
    expect(html).toContain(`${customer.requests.length} request`);
  });

  test("an empty screen shows no search, even with an old search in the address", () => {
    const html = text(
      renderToStaticMarkup(
        <SentView items={[]} now={NOW} status="success" search={{ q: "sofia", show: null }} />,
      ),
    );
    expect(html).toContain("Nothing sent from here yet");
    expect(html).not.toContain("Nothing matches");
    expect(html).not.toContain("Show all 0");
  });

  test("every list screen uses the one control, with the same placeholder", () => {
    for (const file of ["RequestsView", "QuotesView", "InboxView", "SentView", "CustomerView"]) {
      const source = readFileSync(`src/components/owner/${file}.tsx`, "utf8");
      expect(source).toContain("<ListSearch");
      expect(source).not.toContain('role="searchbox"');
    }
    const control = readFileSync("src/components/owner/ListSearch.tsx", "utf8");
    expect(control.match(/role="searchbox"/g)).toHaveLength(1);
  });

  test("the control can only narrow a list: it has no action that touches customers", () => {
    const control = readFileSync("src/components/owner/ListSearch.tsx", "utf8");
    const logic = readFileSync("src/lib/owner/search.ts", "utf8");
    for (const source of [control, logic]) {
      expect(source).not.toMatch(/decline|delete|actions\.|useServerFn|\.functions/i);
      expect(source).not.toMatch(/select all|checkbox/i);
    }
    // No screen offers to act on several requests at once.
    for (const file of ["RequestsView", "TodayView", "QuotesView", "InboxView"]) {
      const source = readFileSync(`src/components/owner/${file}.tsx`, "utf8");
      expect(source).not.toMatch(/decline all|delete all|select all|type="checkbox"/i);
    }
  });
});
