import { expect, test } from "bun:test";
import { quietLine } from "../src/lib/owner/today-work";
import { renderToStaticMarkup } from "react-dom/server";
import { TodayView } from "../src/components/owner/TodayView";
import { QuotesView } from "../src/components/owner/QuotesView";
import { waitingLists } from "../src/lib/owner/waiting";
import { InboxView } from "../src/components/owner/InboxView";
import { MoneyView } from "../src/components/owner/MoneyView";
import { SentView } from "../src/components/owner/SentView";
import {
  makeDemoConversations,
  makeDemoInquiries,
  makeDemoJobs,
  makeDemoPayments,
  makeDemoQuotes,
  makeDemoRequests,
  makeDemoSentActivity,
} from "../src/lib/owner/demo-fixtures";
import type { RequestActions } from "../src/components/owner/RequestsView";
import { moneySummary } from "../src/lib/owner/money";
import { formatAgo, formatDuration } from "../src/lib/owner/time";

// The shop started using the app long before these tests' dates, unless a test says otherwise.
const STARTED = "2026-01-01T12:00:00Z";

const NOW = Date.parse("2026-12-07T00:13:00Z");
const noop: RequestActions = {
  confirm: async () => {},
  reschedule: async () => {},
  decline: async () => {},
};

test("Today headline equals every actionable card across requests, messages and quotes", () => {
  const requests = makeDemoRequests(NOW);
  const html = renderToStaticMarkup(
    <TodayView
      allOpen
      needs={requests}
      today={makeDemoJobs(NOW)}
      conversations={makeDemoConversations(NOW)}
      inquiries={makeDemoInquiries(NOW)}
      quotes={makeDemoQuotes(NOW)}
      startedAt={Date.parse(STARTED)}
      fetchedAt={NOW}
      status="success"
      offline={false}
      actions={noop}
      onRefresh={() => {}}
    />,
  );
  const requestCards = [...html.matchAll(/data-need="/g)].length;
  // An accepted quote to book is listed, but is none of the three kinds the count covers.
  const otherCards = [...html.matchAll(/data-work-kind="(?!accepted)/g)].length;
  // Older missed requests are a count pointing at Waiting, where they are listed.
  const older = Number(/(\d+) older missed/.exec(html)?.[1] ?? 0);
  expect(html).toContain(`${requestCards + older + otherCards} waiting on you`);
  // The same number the Waiting tab carries.
  const lists = waitingLists({
    requests,
    inquiries: makeDemoInquiries(NOW),
    conversations: makeDemoConversations(NOW),
  });
  expect(requestCards + older + otherCards).toBe(
    lists.confirm.length + lists.price.length + lists.reply.length,
  );
  expect(requestCards).toBe(8); // three-day-old Jamal is listed on Waiting, counted here
  expect(older).toBe(1);
  expect(otherCards).toBe(7); // 3 messages + 4 standalone inquiries
  expect(html).toContain("1 accepted quote to book"); // listed on Today, named beside the count
  // A quote gone quiet is not waiting on him: its own line, a count, never dollars.
  expect(html).not.toContain('data-work-kind="chase"');
  const quiet = /data-quiet-line[^>]*>(?:<svg.*?<\/svg>)?([^<]*)</.exec(html)?.[1];
  expect(quiet).toBe("1 quote gone quiet");
  expect(quietLine(8)).toBe("8 quotes gone quiet");
  expect(html).toContain("1 older missed request is kept in Waiting");
});

test("Quotes action count includes all and only actionable groups, with no truncation", () => {
  const html = renderToStaticMarkup(
    <QuotesView
      inquiries={makeDemoInquiries(NOW)}
      quotes={makeDemoQuotes(NOW)}
      startedAt={STARTED}
      map={[]}
      now={NOW}
    />,
  );
  expect(html).toContain("6 items need action · all shown below");
  expect(html).toContain("6 total · all shown");
});

test("Inbox headline counts all four rows while separately saying three wait", () => {
  const conversations = makeDemoConversations(NOW);
  const html = renderToStaticMarkup(
    <InboxView
      conversations={conversations}
      now={NOW}
      openQuotes={[]}
      offline={false}
      sendingEnabled={false}
      actions={{
        loadThread: async () => ({ access: "ok", messages: [] }),
        sendReply: async () => ({ sent: false }),
      }}
    />,
  );
  expect(html).toContain("4 conversations · 3 waiting for a reply");
  expect(html).not.toContain("Over an hour");
  expect(html).not.toContain("E-D102");
});

test("Money leads with collected and labels buckets outside the week", () => {
  const quotes = makeDemoQuotes(NOW);
  const payments = makeDemoPayments(NOW);
  const html = renderToStaticMarkup(
    <MoneyView
      summary={moneySummary(
        { wave: { quotes, payments }, bookedCount: 3, startedAt: STARTED },
        NOW,
      )}
      onBucket={() => {}}
    />,
  );
  expect(html.indexOf("Collected")).toBeLessThan(html.indexOf("Quoted in the last 7 days"));
  expect(html).toContain("Customers holding a price right now, whenever it was sent.");
  expect(html).toContain("This is not money owed to you.");
});

test("What I sent renders the exact outbound text and recipient", () => {
  const items = makeDemoSentActivity(NOW);
  const html = renderToStaticMarkup(<SentView items={items} now={NOW} status="success" />).replace(
    /&#x27;/g,
    "'",
  );
  expect(items.length).toBeGreaterThan(0);
  for (const item of items) {
    expect(html).toContain(item.recipientName);
    expect(html).toContain(item.body);
  }
});

test("one compact timestamp and duration format is used", () => {
  expect(formatAgo(new Date(NOW - 20 * 60000).toISOString(), NOW)).toBe("20m ago");
  expect(formatAgo(new Date(NOW - 95 * 60000).toISOString(), NOW)).toBe("1h ago");
  expect(formatAgo(new Date(NOW - 2 * 86400000).toISOString(), NOW)).toBe("2d ago");
  expect(formatDuration(95)).toBe("1h 35m");
  expect(formatDuration(2 * 1440)).toBe("2d");
});
