import { afterAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TodayViewSwitch } from "../src/components/owner/TodayViewSwitch";
import { MoneyView } from "../src/components/owner/MoneyView";
import { CustomerView } from "../src/components/owner/CustomerView";
import {
  OWNER_TAB_PATHS,
  normalizeDemoScreen,
  ownerLocationTitle,
  ownerTabClass,
  ownerTabForPath,
  readOwnerScroll,
  readOwnerTabSearch,
  saveOwnerScroll,
  saveOwnerTabSearch,
  withoutOneShot,
} from "../src/lib/owner/navigation";
import { buildCustomer, customerKey, customerRef } from "../src/lib/owner/customer";
import {
  makeDemoConversations,
  makeDemoQuotes,
  makeDemoRequests,
} from "../src/lib/owner/demo-fixtures";
import { RequestsView } from "../src/components/owner/RequestsView";
import { moneySummary } from "../src/lib/owner/money";
import type { OwnerRequest } from "../src/lib/owner/types";

// The shop started using the app long before these tests' dates, unless a test says otherwise.
const STARTED = "2026-01-01T12:00:00Z";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const values = new Map<string, string>();
const storage: Storage = {
  get length() {
    return values.size;
  },
  clear: () => values.clear(),
  getItem: (key) => values.get(key) ?? null,
  key: (index) => [...values.keys()][index] ?? null,
  removeItem: (key) => values.delete(key),
  setItem: (key, value) => values.set(key, value),
};
Object.defineProperty(globalThis, "window", {
  value: { sessionStorage: storage },
  configurable: true,
});
afterAll(() => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else delete (globalThis as { window?: unknown }).window;
});

describe("visible location", () => {
  test("active tab is accent, filled-weight and heavier than every inactive tab", () => {
    const active = ownerTabClass(true);
    const inactive = ownerTabClass(false);
    expect(active).not.toBe(inactive);
    expect(active).toContain("text-app-gold-text");
    expect(active).toContain("border-app-gold");
    expect(active).toContain("font-extrabold");
    expect(inactive).not.toContain("text-app-gold-text");
  });

  for (const path of OWNER_TAB_PATHS)
    test(`${path} maps to its own active tab`, () => expect(ownerTabForPath(path)).toBe(path));

  test("Today and Calendar have a clearly selected segment", () => {
    const list = renderToStaticMarkup(<TodayViewSwitch calendar={false} onChange={() => {}} />);
    const calendar = renderToStaticMarkup(<TodayViewSwitch calendar onChange={() => {}} />);
    expect(list).toContain('data-today-view="list" aria-pressed="true"');
    expect(list).toContain('data-today-view="calendar" aria-pressed="false"');
    expect(calendar).toContain('data-today-view="calendar" aria-pressed="true"');
    expect(calendar).toContain("bg-app-gold");
  });

  test("the pinned title remains present for primary and secondary screens", () => {
    expect(ownerLocationTitle("/app", undefined, true)).toBe("Today · Calendar");
    expect(ownerLocationTitle("/app/customers/phone:5550106604")).toBe("Customer");
    expect(ownerLocationTitle("/app/account")).toBe("Account");
  });
});

describe("per-tab session position", () => {
  for (const from of OWNER_TAB_PATHS)
    for (const to of OWNER_TAB_PATHS) {
      if (from === to) continue;
      test(`${from} -> ${to} -> ${from} keeps its own position`, () => {
        values.clear();
        saveOwnerScroll(from, 620);
        saveOwnerScroll(to, 110);
        expect(readOwnerScroll(to)).toBe(110);
        expect(readOwnerScroll(from)).toBe(620);
      });
    }

  test("Today search retains Calendar and its selected date", () => {
    saveOwnerTabSearch("/app", { view: "calendar", date: "2026-12-06", mode: "week" });
    expect(readOwnerTabSearch("/app")).toEqual({
      view: "calendar",
      date: "2026-12-06",
      mode: "week",
    });
  });
});

test("unknown demo screens fall back to Today, including calendar", () => {
  for (const value of ["calendar", "unknown", "", null, undefined])
    expect(normalizeDemoScreen(value)).toBe("today");
  expect(normalizeDemoScreen("waiting")).toBe("waiting");
  expect(normalizeDemoScreen("ask")).toBe("ask");
  // The three screens that became Waiting still resolve in an old demo link.
  for (const old of ["requests", "quotes", "inbox"])
    expect(normalizeDemoScreen(old)).toBe("waiting");
});

describe("read-only customer records", () => {
  const now = Date.parse("2026-12-07T00:13:00Z");
  const conversations = makeDemoConversations(now);
  const quotes = makeDemoQuotes(now);
  const hana = conversations.find((c) => c.id === "c-quote")!;
  const key = customerKey(hana);

  test("phone matching uses the last ten digits and duplicate names do not merge", () => {
    expect(customerKey({ name: "Same Name", phone: "+1 (555) 010-6604" })).toBe(key);
    expect(customerKey({ name: "Same Name", phone: "(555) 010-6604" })).not.toBe(
      customerKey({ name: "Same Name", phone: "(555) 010-6605" }),
    );
    expect(customerKey({ name: "No Phone", email: "PERSON@EXAMPLE.COM" })).toBe(
      "email:person@example.com",
    );
  });

  test("jobs, quotes, conversation and vehicles aggregate by customer identity", () => {
    const job: OwnerRequest = {
      id: "hana-job",
      name: "Hana Kobayashi",
      service: "Maintenance detail",
      vehicle: "2021 Toyota RAV4 — silver",
      phone: "+1 555 010 6604",
      startTime: new Date(now - 86400000).toISOString(),
      endTime: new Date(now - 82800000).toISOString(),
      createdAt: null,
    };
    const customer = buildCustomer(key, { jobs: [job], quotes, conversations }, hana.name)!;
    expect(customer.jobs.map((j) => j.id)).toEqual(["hana-job"]);
    expect(customer.quotes.map((q) => q.id)).toEqual(["q-s-2"]);
    expect(customer.conversations.map((c) => c.id)).toEqual(["c-quote"]);
    expect(customer.vehicles).toEqual(["2021 Toyota RAV4 — silver"]);
    expect(customerRef(hana)).toEqual({ key, name: "Hana Kobayashi" });
  });

  test("the customer screen shows exact messages without a reply or send control", () => {
    const customer = buildCustomer(key, { quotes, conversations }, hana.name)!;
    const html = renderToStaticMarkup(
      <CustomerView
        customer={customer}
        now={now}
        thread={{
          access: "ok",
          messages: [
            { id: "m1", direction: "inbound", body: "Exact customer words", at: hana.lastAt },
          ],
        }}
        sourceNote="Loaded demo records."
        onBack={() => {}}
      />,
    );
    expect(html).toContain("Exact customer words");
    expect(html).toContain("Read-only");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("Send text");
  });
});

test("customer names become real destinations when the screen supplies navigation", () => {
  const requests = makeDemoRequests(Date.now());
  const html = renderToStaticMarkup(
    <RequestsView
      requests={requests}
      status="success"
      checkedAt={Date.now()}
      actions={{ confirm: async () => {}, reschedule: async () => {}, decline: async () => {} }}
      onOpenCustomer={() => {}}
    />,
  );
  expect([...html.matchAll(/data-customer="/g)].length).toBe(requests.length);
});

test("Money's destination buttons have distinct accessible names", () => {
  const html = renderToStaticMarkup(
    <MoneyView
      summary={moneySummary({ wave: null, bookedCount: null, startedAt: STARTED }, Date.now())}
      onBucket={() => {}}
    />,
  );
  expect(html).toContain('aria-label="Show quotes: Open quotes"');
  expect(html).toContain('aria-label="Show quotes: Gone quiet — chase"');
  expect(html).not.toContain("Show quotes: Accepted");
  expect(html).not.toContain("Show quotes: Expired");
  expect(html).not.toContain("Lapsed");
});

test("a tab never remembers a parameter that opens a sheet", () => {
  // Reproduces the stuck drawer: Today sent him to Quotes with an inquiry.
  saveOwnerTabSearch("/app/waiting", { screen: "waiting", inquiry: "demo-7", bucket: "quiet" });
  expect(readOwnerTabSearch("/app/waiting")).toEqual({ screen: "waiting" });
  saveOwnerTabSearch("/app/waiting", { conversation: "c-1" });
  expect(readOwnerTabSearch("/app/waiting")).toEqual({});
  // A value stored by an older build is cleaned on the way out too.
  values.set("owner-nav-search-v1:/app/waiting", JSON.stringify({ inquiry: "demo-7", view: "x" }));
  expect(readOwnerTabSearch("/app/waiting")).toEqual({ view: "x" });
  expect(withoutOneShot({ view: "calendar", date: "2026-12-07" })).toEqual({
    view: "calendar",
    date: "2026-12-07",
  });
});
