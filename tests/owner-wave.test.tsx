import { ownerNudgesEnabled } from "../src/server/nudges/nudge-switch.server";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  booksFromWave,
  catalogFromWave,
  estimateToQuote,
  paymentInstant,
  paymentsFromWave,
  waveCents,
  type WaveEstimate,
  type WaveInvoice,
  type WavePayment,
  type WaveProduct,
} from "../src/lib/owner/wave-map";
import {
  STATE_TAX_ID,
  FORBIDDEN_TAX_IDS,
  buildDraftLines,
  quoteHas,
  quoteState,
  refreshCatalogLines,
  sendBlockers,
  sortQuotes,
  type MapRow,
  type QuoteLine,
  type SentQuote,
} from "../src/lib/owner/quotes";
import { bucketOf, moneySummary } from "../src/lib/owner/money";
import { notCustomer } from "../src/lib/owner/not-customers";
import { usableCatalog } from "../src/lib/owner/quotes";
import {
  WAVE_BUSINESS_ID,
  WAVE_BUSINESS_NAME,
  WAVE_REASONS,
  WaveError,
  assertReadOnly,
  loadWaveBooks,
  loadWaveCatalog,
  waveRead,
  waveReason,
  type WaveDeps,
} from "../src/server/owner/wave.server";
import { quoteSendingEnabled } from "../src/server/owner/quote-switch.server";
import { repliesSendingEnabled } from "../src/server/owner/reply-switch.server";
import { ownerSmsEnabled } from "../src/server/booking/owner-sms.server";
import { customerTextsEnabled } from "../src/server/messaging/texts-switch.server";
import { MoneyView } from "../src/components/owner/MoneyView";
import { QuotesView } from "../src/components/owner/QuotesView";
import { NOTHING_ON, WelcomeView, welcomeLines } from "../src/components/owner/WelcomeView";

// The shop started using the app long before these tests' dates, unless a test says otherwise.
const STARTED = "2026-01-01T12:00:00Z";

// Wednesday 9 Dec 2026, noon in New York.
const NOW = Date.parse("2026-12-09T17:00:00Z");
const DAY = 86_400_000;

// Invented customers; the shape is what Wave returns.
const est = (over: Partial<WaveEstimate> = {}): WaveEstimate => ({
  id: "e1",
  estimateNumber: "370",
  status: "VIEWED",
  estimateDate: "2026-12-08",
  dueDate: "2027-01-09",
  createdAt: "2026-12-08T19:36:00.000Z",
  lastSentAt: "2026-12-08T19:40:00.000Z",
  lastViewedAt: "2026-12-08T21:00:00.000Z",
  total: { value: "218.58" },
  customer: { name: "Rosa Delgado", email: "rosa@example.com", phone: null, mobile: "9735550142" },
  items: [{ product: { name: "Elite Full Detail (Cars)" } }, { product: { name: "Engine bay" } }],
  history: [],
  payments: [],
  ...over,
});
const pay = (over: Partial<WavePayment> = {}): WavePayment => ({
  id: "p1",
  amount: "100",
  paymentDate: "2026-12-08",
  createdAt: "2026-12-08T18:00:00.000Z",
  active: true,
  state: "PAID",
  transactionType: "SALE",
  origin: "CUSTOMER",
  ...over,
});
const skipped = () => ({ drafts: 0, rejected: 0, unreadable: 0 });
const quote = (over: Partial<WaveEstimate> = {}) => estimateToQuote(est(over), skipped())!;

describe("Wave money", () => {
  test("thousands separators are stripped before arithmetic", () => {
    expect(waveCents("1,284.83")).toBe(128483);
    expect(waveCents("6,130.94")).toBe(613094);
    expect(waveCents("950")).toBe(95000);
    expect(waveCents(330)).toBe(33000);
    expect(waveCents("50.5")).toBe(5050);
  });
  test("anything unreadable is no number, never zero", () => {
    for (const v of ["", "abc", "-5", "1.234", null, undefined]) expect(waveCents(v)).toBeNull();
  });
});

describe("a Wave estimate on the Quotes screen", () => {
  test("carries Wave's own total, number, customer and item names", () => {
    const q = quote({ total: { value: "1,284.83" } });
    expect(q.totalCents).toBe(128483);
    expect(q.number).toBe("370");
    expect(q.customer).toBe("Rosa Delgado");
    expect(q.phone).toBe("9735550142");
    expect(q.service).toBe("Elite Full Detail (Cars) + Engine bay");
    // Wave holds no vehicle, so none is claimed either way.
    expect("vehicle" in q).toBe(false);
  });
  const cases: [string, Partial<WaveEstimate>, string, boolean][] = [
    ["SENT", { status: "SENT", lastViewedAt: null }, "sent", false],
    ["VIEWED", { status: "VIEWED" }, "viewed", false],
    [
      "VIEWED with no view time",
      { status: "VIEWED", lastSentAt: null, lastViewedAt: null },
      "viewed",
      false,
    ],
    [
      "ACCEPTED",
      { status: "ACCEPTED", history: [{ state: "accepted", timestamp: "2026-12-09T01:00:00Z" }] },
      "accepted",
      false,
    ],
    ["ACCEPTED with no history", { status: "ACCEPTED" }, "accepted", false],
    // Wave calls a quote he saved and has not sent "approved". Nobody accepted anything.
    [
      "APPROVED, saved and never sent,",
      { status: "APPROVED", lastSentAt: null, lastViewedAt: null },
      "saved",
      false,
    ],
    // Edited after it went out: Wave puts it back to approved but it was sent.
    [
      "APPROVED, sent before then edited,",
      { status: "APPROVED", lastViewedAt: null },
      "saved",
      false,
    ],
    ["CONVERTED", { status: "CONVERTED" }, "accepted", true],
    ["EXPIRED", { status: "EXPIRED" }, "expired", false],
  ];
  for (const [name, over, state, invoiced] of cases)
    test(`${name} reads as ${state}${invoiced ? ", invoiced" : ""}`, () => {
      const q = quote(over);
      expect(quoteState(q, NOW)).toBe(state as ReturnType<typeof quoteState>);
      expect(quoteHas(q, "invoiced")).toBe(invoiced);
    });
  test("an expired estimate stays expired even if it was once accepted", () => {
    const q = quote({
      status: "EXPIRED",
      history: [{ state: "accepted", timestamp: "2026-11-01T00:00:00Z" }],
    });
    expect(quoteState(q, NOW)).toBe("expired");
  });
  test("a step Wave reports without a time is undated, never given a guessed time", () => {
    const q = quote({ status: "ACCEPTED" });
    expect(q.undated).toEqual(["accepted"]);
    expect(q.events.some((e) => e.type === "accepted")).toBe(false);
    expect(q.events.every((e) => Number.isFinite(Date.parse(e.at)))).toBe(true);
    expect(quote({ status: "CONVERTED" }).undated).toEqual(["accepted", "invoiced"]);
  });
  test("accepted, invoiced and expired estimates are paperwork: none is totalled as money", () => {
    expect(bucketOf(quote({ status: "CONVERTED" }), NOW)).toBeNull();
    expect(bucketOf(quote({ status: "ACCEPTED" }), NOW)).toBeNull();
    expect(bucketOf(quote({ status: "EXPIRED" }), NOW)).toBeNull();
  });
  test("a quote saved in Wave and never sent is not accepted, not money, not open and not chased", () => {
    const saved = quote({ status: "APPROVED", lastSentAt: null, lastViewedAt: null });
    expect(saved.events.map((e) => e.type)).toEqual(["written"]);
    expect(saved.undated).toBeUndefined();
    expect(quoteHas(saved, "accepted")).toBe(false);
    expect(bucketOf(saved, NOW)).toBeNull();
    // An "approved" step in Wave's history is the save, never the customer's yes.
    const withHistory = quote({
      status: "APPROVED",
      lastSentAt: null,
      lastViewedAt: null,
      history: [{ state: "approved", timestamp: "2026-12-09T01:00:00Z" }],
    });
    expect(quoteHas(withHistory, "accepted")).toBe(false);
    expect(quoteState(withHistory, NOW)).toBe("saved");
  });
  test("drafts, turned-down and deleted estimates are left out and counted", () => {
    const s = skipped();
    expect(estimateToQuote(est({ status: "DRAFT" }), s)).toBeNull();
    expect(estimateToQuote(est({ status: "REJECTED" }), s)).toBeNull();
    expect(estimateToQuote(est({ status: "DELETED" }), s)).toBeNull();
    expect(estimateToQuote(est({ total: { value: "n/a" } }), s)).toBeNull();
    expect(s).toEqual({ drafts: 1, rejected: 1, unreadable: 1 });
  });
  test("live quotes sort ahead of invoiced and expired, which go newest first", () => {
    const list = [
      quote({
        id: "old-inv",
        status: "CONVERTED",
        createdAt: "2026-06-01T12:00:00Z",
        lastSentAt: null,
        lastViewedAt: null,
      }),
      quote({
        id: "exp",
        status: "EXPIRED",
        createdAt: "2026-08-01T12:00:00Z",
        lastSentAt: null,
        lastViewedAt: null,
      }),
      quote({
        id: "new-inv",
        status: "CONVERTED",
        createdAt: "2026-12-01T12:00:00Z",
        lastSentAt: null,
        lastViewedAt: null,
      }),
      quote({ id: "live", status: "VIEWED" }),
      quote({ id: "book", status: "ACCEPTED" }),
    ];
    expect(sortQuotes(list, NOW).map((q) => q.id)).toEqual([
      "book",
      "live",
      "exp",
      "new-inv",
      "old-inv",
    ]);
  });
});

describe("estimates dated ahead (written 8 Dec, dated 10 Dec)", () => {
  const ahead = est({
    id: "ahead",
    estimateDate: "2026-12-10",
    createdAt: "2026-12-08T19:36:00.000Z",
    total: { value: "218.58" },
  });
  const quoted = (now: number) => {
    const { quotes } = booksFromWave([ahead], []);
    return moneySummary(
      { wave: { quotes, payments: [] }, bookedCount: null, startedAt: STARTED },
      now,
    ).quoted;
  };
  test("it is counted on 8 and 9 Dec, before the date printed on it", () => {
    for (const now of [Date.parse("2026-12-08T20:00:00Z"), NOW])
      expect(quoted(now)).toEqual({ kind: "ok", cents: 21858, count: 1 });
  });
  test("it is placed by the day it was written, and the printed date is kept for display only", () => {
    const q = estimateToQuote(ahead, skipped())!;
    expect(q.events[0]).toEqual({ type: "written", at: "2026-12-08T19:36:00.000Z" });
    expect(q.printedDate).toBe("2026-12-10");
    expect(JSON.stringify(q.events)).not.toContain("2026-12-10");
  });
  test("across a month of days it is in the window on exactly seven of them: never dropped, never twice", () => {
    const days: string[] = [];
    for (let d = 1; d <= 31; d++) {
      const now = Date.parse(`2026-12-${String(d).padStart(2, "0")}T23:30:00-05:00`);
      const f = quoted(now);
      if (f.kind === "ok" && f.count === 1) days.push(String(d));
      else expect(f).toEqual({ kind: "ok", cents: 0, count: 0 });
    }
    expect(days).toEqual(["8", "9", "10", "11", "12", "13", "14"]);
  });
  test("an estimate dated back is also placed by the day it was written", () => {
    const { quotes } = booksFromWave(
      [est({ estimateDate: "2026-11-01", createdAt: "2026-12-07T15:00:00Z" })],
      [],
    );
    expect(
      moneySummary({ wave: { quotes, payments: [] }, bookedCount: null, startedAt: STARTED }, NOW)
        .quoted,
    ).toMatchObject({ count: 1 });
    expect(quotes[0]?.printedDate).toBe("2026-11-01");
  });
  test("a draft is not a quote, whatever its date", () => {
    const { quotes, quoteNotes } = booksFromWave(
      [est({ status: "DRAFT", estimateDate: "2026-12-10" })],
      [],
    );
    expect(quotes).toEqual([]);
    expect(quoteNotes.join(" ")).toContain("1 draft in Wave isn");
  });
});

describe("a quote written for one of our own test records", () => {
  const ours = est({
    id: "ours",
    estimateNumber: "380",
    status: "SENT",
    total: { value: "473.41" },
    customer: { name: "ZZ TEST - DELETE ME", email: "t@example.com", phone: null, mobile: null },
  });
  const real = est({ id: "real", total: { value: "218.58" } });
  test("is in no list and no figure, and the figure is the customers' own total with a matching count", () => {
    const { quotes, testQuotes } = booksFromWave([ours, real], []);
    expect(quotes.map((q) => q.id)).toEqual(["real"]);
    expect(testQuotes.map((q) => q.id)).toEqual(["ours"]);
    expect(
      moneySummary({ wave: { quotes, payments: [] }, bookedCount: null, startedAt: STARTED }, NOW)
        .quoted,
    ).toEqual({ kind: "ok", cents: 21858, count: 1 });
    // On its own it leaves nothing behind: no quote, no dollars, no count.
    const alone = booksFromWave([ours], []);
    expect(alone.quotes).toEqual([]);
    expect(
      moneySummary(
        { wave: { quotes: alone.quotes, payments: [] }, bookedCount: null, startedAt: STARTED },
        NOW,
      ).quoted,
    ).toEqual({ kind: "ok", cents: 0, count: 0 });
  });
  test("a name that is only unusual is a customer and is shown", () => {
    for (const name of [
      "Maria Test",
      "Tester Mac",
      "Road Test Motors",
      "Lizzy Zane",
      "Tess Contest",
    ]) {
      const { quotes, testQuotes } = booksFromWave(
        [est({ customer: { name, email: null, phone: null, mobile: null } })],
        [],
      );
      expect({ name, shown: quotes.length, hidden: testQuotes.length }).toEqual({
        name,
        shown: 1,
        hidden: 0,
      });
    }
    expect(notCustomer({ name: "Test Test" })).toBe(true);
    expect(notCustomer({ name: "Jane Smith", phone: "+1 201 452 9152" })).toBe(true);
    expect(notCustomer({ name: "No name in Wave" })).toBe(false);
  });
  test("a quote made out to one of the shop's own addresses is ours whatever name it carries", () => {
    const { quotes, testQuotes } = booksFromWave(
      [
        est({
          id: "ours",
          customer: { name: "Jane Smith", email: "Omar@PriklPay.com", phone: null, mobile: null },
        }),
        est({
          id: "real",
          customer: { name: "Jane Smith", email: "jane@example.com", phone: null, mobile: null },
        }),
      ],
      [],
    );
    expect(quotes.map((q) => q.id)).toEqual(["real"]);
    expect(testQuotes.map((q) => q.id)).toEqual(["ours"]);
  });
  test("money paid is never left out with it: a payment recorded in Wave still counts", () => {
    const paid = est({
      ...ours,
      payments: [pay({ id: "dep", amount: "50", transactionType: "DEPOSIT", origin: null })],
    });
    expect(booksFromWave([paid], []).payments.map((p) => p.id)).toEqual(["dep"]);
  });
  test("it never reaches the browser, and the price list handed to the builder has no do-not-use item", () => {
    const fn = readFileSync(new URL("../src/lib/owner/wave.functions.ts", import.meta.url), "utf8");
    expect(fn).toContain("const { testQuotes: _ours, ...books } = await loadWaveBooks();");
    expect(fn).toContain("usableCatalog(await loadWaveCatalog())");
  });
});

describe("an item marked do-not-use on the price list", () => {
  test("is flagged from its own name and dropped from the list a line is built from", () => {
    const catalog = catalogFromWave([
      product({ id: "live", name: "Window Tint — Windshield (Standard)" }),
      product({ id: "dup", name: "Window Tint — Windshield (Standard) [do not use — duplicate]" }),
    ]);
    expect(catalog["dup"]?.doNotUse).toBe(true);
    expect(catalog["live"]?.doNotUse).toBeUndefined();
    expect(Object.keys(usableCatalog(catalog))).toEqual(["live"]);
  });
});

describe("money received", () => {
  test("a deposit and the customer credit Wave repeats on the invoice count once", () => {
    const deposit = pay({ id: "dep", amount: "50", transactionType: "DEPOSIT", origin: null });
    const credit = pay({ id: "cred", amount: "50", origin: "ESTIMATE" });
    const balance = pay({ id: "bal", amount: "408.49" });
    const invoices: WaveInvoice[] = [{ id: "i1", payments: [credit, balance] }];
    const { payments, uncounted } = paymentsFromWave([est({ payments: [deposit] })], invoices);
    expect(payments.map((p) => p.id)).toEqual(["dep", "bal"]);
    expect(payments.reduce((a, p) => a + p.amountCents, 0)).toBe(45849);
    expect(uncounted).toBe(0);
  });
  test("inactive, unfinished or zero entries are not counted, and that is said", () => {
    const invoices: WaveInvoice[] = [
      {
        id: "i1",
        payments: [
          pay({ id: "r", transactionType: "REFUND" }),
          pay({ id: "x", active: false }),
          pay({ id: "f", state: "FAILED" }),
          pay({ id: "z", amount: "0" }),
          pay({ id: "ok" }),
        ],
      },
    ];
    const books = booksFromWave([], invoices);
    expect(books.payments.map((p) => p.id)).toEqual(["ok"]);
    expect(books.moneyNotes.join(" ")).toContain("4 payment entries in Wave, from any date, aren");
  });
  test("money given back comes off Collected, and that is said", () => {
    const invoices: WaveInvoice[] = [
      {
        id: "i1",
        payments: [pay({ id: "in", amount: "300" }), pay({ id: "back", amount: "-44.82" })],
      },
    ];
    const books = booksFromWave([], invoices);
    const s = moneySummary(
      {
        wave: { quotes: [], payments: books.payments, notes: books.moneyNotes },
        bookedCount: null,
        startedAt: STARTED,
      },
      NOW,
    );
    expect(s.collected).toEqual({ kind: "ok", cents: 25518, count: 2 });
    // The refund note covers the same days as the figure, and says which.
    const span = s.sinceStart ? "since you started" : "in the last 7 days";
    expect(s.notes.join(" ")).toContain(`1 refund recorded in Wave ${span} is taken off Collected`);
    expect(s.notes.join(" ")).toContain("Both cover the same days.");
    // A refund from before the window is not mentioned beside a figure it is not in.
    const old = moneySummary(
      {
        wave: {
          quotes: [],
          payments: [{ id: "old", amountCents: -4482, at: "2026-10-01T15:00:00.000Z" }],
          notes: books.moneyNotes,
        },
        bookedCount: null,
        startedAt: STARTED,
      },
      NOW,
    );
    expect(old.collected).toEqual({ kind: "ok", cents: 0, count: 0 });
    expect(old.notes.join(" ")).not.toContain("refund");
  });
  test("a payment entered today counts straight away, not from midday", () => {
    const p = pay({ paymentDate: "2026-12-09", createdAt: "2026-12-09T14:05:00.000Z" });
    expect(paymentInstant(p)).toBe("2026-12-09T14:05:00.000Z");
    const s = moneySummary(
      {
        wave: { quotes: [], payments: paymentsFromWave([], [{ id: "i", payments: [p] }]).payments },
        bookedCount: null,
        startedAt: STARTED,
      },
      Date.parse("2026-12-09T14:10:00Z"),
    );
    expect(s.collected).toEqual({ kind: "ok", cents: 10000, count: 1 });
  });
  test("a payment dated ahead counts when it was entered, so it is never dropped or seen twice", () => {
    const p = pay({ paymentDate: "2026-12-20", createdAt: "2026-12-08T18:00:00.000Z" });
    expect(paymentInstant(p)).toBe("2026-12-08T18:00:00.000Z");
  });
  test("a payment dated back counts on the day it is dated", () => {
    const p = pay({ paymentDate: "2026-12-04", createdAt: "2026-12-08T18:00:00.000Z" });
    expect(paymentInstant(p)).toBe("2026-12-04T17:00:00.000Z");
  });
  test("a payment before the window lands in 'the 7 days before'", () => {
    const p = pay({
      paymentDate: "2026-11-30",
      createdAt: "2026-11-30T18:00:00.000Z",
      amount: "1,234.83",
    });
    const s = moneySummary(
      {
        wave: { quotes: [], payments: paymentsFromWave([], [{ id: "i", payments: [p] }]).payments },
        bookedCount: null,
        startedAt: STARTED,
      },
      NOW,
    );
    expect(s.collected).toEqual({ kind: "ok", cents: 0, count: 0 });
    expect(s.collectedBefore).toEqual({ kind: "ok", cents: 123483, count: 1 });
  });
});

describe("Money says what Wave cannot answer", () => {
  test("accepted quotes with no acceptance time are named, not placed in the window", () => {
    const books = booksFromWave(
      [
        est({
          id: "a",
          status: "ACCEPTED",
          createdAt: "2026-10-01T15:00:00Z",
          lastSentAt: null,
          lastViewedAt: null,
        }),
        est({
          id: "b",
          status: "ACCEPTED",
          history: [{ state: "accepted", timestamp: "2026-12-08T22:00:00Z" }],
          total: { value: "400" },
        }),
      ],
      [],
    );
    const s = moneySummary(
      {
        wave: { quotes: books.quotes, payments: books.payments, notes: books.moneyNotes },
        bookedCount: null,
        startedAt: STARTED,
      },
      NOW,
    );
    expect(s.accepted).toEqual({ kind: "ok", cents: 40000, count: 1 });
    // The older one can't be placed, so it is simply not in the window; it is
    // not totalled anywhere else either.
    expect(s.buckets.map((b) => b.bucket)).toEqual(["open", "quiet"]);
    const html = renderToStaticMarkup(<MoneyView summary={s} onBucket={() => {}} />);
    expect(html).toContain("What these numbers leave out");
    expect(html).toContain("isn&#x27;t counted here yet");
    expect(html).toContain("not the date printed on it");
  });
  test("an undated acceptance of a quote written inside the window is counted: it cannot have happened earlier", () => {
    const books = booksFromWave(
      [
        est({
          id: "today",
          status: "ACCEPTED",
          createdAt: "2026-12-09T16:57:00Z",
          lastSentAt: null,
          lastViewedAt: null,
          total: { value: "693.06" },
        }),
      ],
      [],
    );
    const s = moneySummary(
      {
        wave: { quotes: books.quotes, payments: [], notes: books.moneyNotes },
        bookedCount: null,
        startedAt: STARTED,
      },
      NOW,
    );
    expect(s.accepted).toEqual({ kind: "ok", cents: 69306, count: 1 });
    expect(s.notes.join(" ")).not.toContain("older accepted");
  });
  test("when Wave can't be read every figure gives the reason and no dollar amount", () => {
    const s = moneySummary(
      { wave: null, waveReason: WAVE_REASONS.no_access, bookedCount: null, startedAt: STARTED },
      NOW,
    );
    const html = renderToStaticMarkup(<MoneyView summary={s} onBucket={() => {}} />);
    expect(html).toContain("Wave says this app doesn&#x27;t have access to your books");
    expect(html).not.toContain("$");
    expect(s.notes).toEqual([]);
  });
});

const product = (over: Partial<WaveProduct>): WaveProduct => ({
  id: "p-car",
  name: "Elite Full Detail (Cars)",
  unitPrice: "330",
  isSold: true,
  isArchived: false,
  defaultSalesTaxes: [{ id: STATE_TAX_ID }],
  ...over,
});
const MAP: MapRow[] = [
  {
    service: "Full Detail",
    size: "car",
    pricing_mode: "auto",
    wave_product_id: "p-car",
    label: null,
  },
  {
    service: "Ceramic Coating",
    size: "car",
    pricing_mode: "auto",
    wave_product_id: "p-gone",
    label: "Ceramic coating",
  },
];

describe("the quote builder prices from the real price list", () => {
  test("price comes from Wave as it is now, with State Tax only", () => {
    const catalog = catalogFromWave([product({ unitPrice: "1,350" })]);
    const [line] = buildDraftLines("Full Detail", "car", MAP, catalog);
    expect(line).toMatchObject({
      unitCents: 135000,
      source: "catalog",
      taxId: STATE_TAX_ID,
      productId: "p-car",
    });
  });
  test("a card-fee or Amex default tax is never carried onto a line", () => {
    const catalog = catalogFromWave([
      product({ defaultSalesTaxes: FORBIDDEN_TAX_IDS.map((id) => ({ id })) }),
    ]);
    expect(catalog["p-car"]?.taxed).toBe(false);
    const [line] = buildDraftLines("Full Detail", "car", MAP, catalog);
    expect(line?.taxId).toBeNull();
    expect(JSON.stringify(catalog)).not.toContain(FORBIDDEN_TAX_IDS[0]!);
  });
  test("archived, not-for-sale and unpriced products are not in the list", () => {
    const catalog = catalogFromWave([
      product({ id: "a", isArchived: true }),
      product({ id: "b", isSold: false }),
      product({ id: "c", unitPrice: null }),
      product({ id: "d" }),
    ]);
    expect(Object.keys(catalog)).toEqual(["d"]);
  });
  test("a service mapped to a product that is gone has no number and blocks sending", () => {
    const catalog = catalogFromWave([product({})]);
    const lines = buildDraftLines("Full Detail + Ceramic Coating", "car", MAP, catalog);
    expect(lines.map((l) => l.unitCents)).toEqual([33000, null]);
    expect(lines[1]?.source).toBe("needed");
    expect(sendBlockers(lines, "rosa@example.com")).toContain("Every line needs a price.");
  });
  test("with no price list read, nothing is priced: the snapshot is never a fallback", () => {
    const lines = buildDraftLines("Full Detail", "car", MAP, {});
    expect(lines.map((l) => l.unitCents)).toEqual([null]);
  });
  const saved: QuoteLine[] = [
    {
      key: "l1",
      productId: "p-car",
      name: "Elite Full Detail (Cars)",
      quantity: 1,
      unitCents: 30000,
      source: "catalog",
      taxId: STATE_TAX_ID,
    },
    {
      key: "l2",
      productId: null,
      name: "Engine bay",
      quantity: 1,
      unitCents: 7500,
      source: "owner",
      taxId: STATE_TAX_ID,
    },
    {
      key: "l3",
      productId: "p-gone",
      name: "Old product",
      quantity: 2,
      unitCents: 9900,
      source: "catalog",
      taxId: STATE_TAX_ID,
    },
  ];
  test("a reopened draft takes today's list price, keeps his own price, and drops a price that has gone", () => {
    const out = refreshCatalogLines(saved, catalogFromWave([product({ unitPrice: "330" })]));
    expect(out.map((l) => [l.unitCents, l.source])).toEqual([
      [33000, "catalog"],
      [7500, "owner"],
      [null, "needed"],
    ]);
    expect(out[2]?.quantity).toBe(2);
  });
  test("if the price list can't be read, a reopened draft keeps only the prices he typed", () => {
    expect(refreshCatalogLines(saved, {}).map((l) => l.unitCents)).toEqual([null, 7500, null]);
  });
});

// ---- the reader -------------------------------------------------------------

type Call = {
  url: string;
  body: { query: string; variables: Record<string, unknown> };
  headers: Record<string, string>;
};
function fake(answer: (c: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const deps: WaveDeps = {
    lovableKey: "lov",
    connectionKey: "conn",
    fetch: (async (url: string, init: RequestInit) => {
      const c = {
        url,
        body: JSON.parse(String(init.body)),
        headers: init.headers as Record<string, string>,
      };
      calls.push(c);
      const a = answer(c);
      return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
    }) as unknown as typeof fetch,
  };
  return { deps, calls };
}
const pageOf = (key: string, nodes: unknown[], totalPages = 1, name = WAVE_BUSINESS_NAME) => ({
  json: {
    data: {
      business: {
        name,
        [key]: { pageInfo: { totalPages }, edges: nodes.map((node) => ({ node })) },
      },
    },
  },
});

describe("the Wave reader can only read", () => {
  test("anything that is not a query is refused before the network is touched", async () => {
    const { deps, calls } = fake(() => ({ json: {} }));
    for (const doc of [
      "mutation { estimateCreate(input:{}) { didSucceed } }",
      "query { a } mutation { b }",
      "subscription { a }",
      "{ business { name } }",
    ]) {
      expect(() => assertReadOnly(doc)).toThrow();
      await expect(waveRead(doc, {}, deps)).rejects.toThrow("Wave is read-only here");
    }
    expect(calls).toEqual([]);
  });
  test("every request it makes is a query for the pinned business, through the gateway", async () => {
    const { deps, calls } = fake((c) =>
      c.body.query.includes("estimates(")
        ? pageOf("estimates", [est()], 3)
        : c.body.query.includes("invoices(")
          ? pageOf("invoices", [{ id: "i", payments: [pay()] }], 2)
          : pageOf("products", [product({})], 2),
    );
    const books = await loadWaveBooks(deps);
    const catalog = await loadWaveCatalog(deps);
    expect(books.quotes.length).toBe(3);
    expect(books.payments.length).toBe(2);
    expect(Object.keys(catalog)).toEqual(["p-car"]);
    expect(calls.length).toBe(3 + 2 + 2);
    for (const c of calls) {
      expect(c.url).toBe("https://connector-gateway.lovable.dev/waveapps/graphql/public");
      expect(c.body.query.trimStart().startsWith("query")).toBe(true);
      expect(c.body.query).not.toMatch(
        /\bmutation\b|[a-z](Create|Send|Patch|Delete|Approve|Archive)\b/,
      );
      expect(c.body.variables["id"]).toBe(WAVE_BUSINESS_ID);
      expect(c.headers["Authorization"]).toBe("Bearer lov");
      expect(c.headers["X-Connection-Api-Key"]).toBe("conn");
    }
    expect(
      calls
        .filter((c) => c.body.query.includes("estimates("))
        .map((c) => c.body.variables["page"])
        .sort(),
    ).toEqual([1, 2, 3]);
  });
  test("a different business is refused rather than shown as his", async () => {
    const { deps } = fake(() => pageOf("estimates", [est()], 1, "Someone Else LLC"));
    await expect(loadWaveBooks(deps)).rejects.toMatchObject({ kind: "wrong_business" });
  });
  test("missing keys, no access and failures each give their own plain reason", async () => {
    await expect(
      waveRead("query { a }", {}, { fetch, lovableKey: undefined, connectionKey: "c" }),
    ).rejects.toMatchObject({ kind: "not_linked" });
    for (const status of [401, 403]) {
      const { deps } = fake(() => ({ status, json: {} }));
      await expect(waveRead("query { a }", {}, deps)).rejects.toMatchObject({ kind: "no_access" });
    }
    const down = fake(() => ({ status: 502, json: {} }));
    await expect(waveRead("query { a }", {}, down.deps)).rejects.toMatchObject({
      kind: "unreachable",
    });
    const gql = fake(() => ({ json: { errors: [{ message: "bad" }] } }));
    await expect(waveRead("query { a }", {}, gql.deps)).rejects.toMatchObject({
      kind: "unreachable",
    });
    const thrown: WaveDeps = {
      lovableKey: "l",
      connectionKey: "c",
      fetch: (async () => {
        throw new Error("net");
      }) as unknown as typeof fetch,
    };
    await expect(waveRead("query { a }", {}, thrown)).rejects.toMatchObject({
      kind: "unreachable",
    });
    expect(waveReason(new WaveError("no_access"))).toBe(
      "Wave says this app doesn't have access to your books",
    );
    expect(waveReason(new Error("x"))).toBe("Couldn't read Wave just now");
  });
  test("the reader holds no write, and both screen reads check the owner first", () => {
    const reader = readFileSync("src/server/owner/wave.server.ts", "utf8");
    expect(reader).not.toMatch(
      /quote-send|estimateCreate|estimateSend|didSucceed|method:\s*"(PUT|PATCH|DELETE)"/,
    );
    const fns = readFileSync("src/lib/owner/wave.functions.ts", "utf8");
    expect(fns.match(/await assertOwner\(context\.supabase\)/g)?.length).toBe(2);
    expect(fns.match(/requireSupabaseAuth\]/g)?.length).toBe(2);
    expect(fns).not.toContain("quote-send");
  });
  test("the real pages read Wave and the fixture price list stays in the demo only", () => {
    // Quotes split in two: pricing a job is on Waiting, sent quotes are on Money.
    const quotes = readFileSync("src/routes/app.waiting.tsx", "utf8");
    const money = readFileSync("src/routes/app.money.tsx", "utf8");
    expect(quotes).toContain("ownerWaveCatalog");
    expect(money).toContain("ownerWaveBooks");
    for (const s of [quotes, money]) expect(s).not.toMatch(/CATALOG_SNAPSHOT|demo-fixtures/);
    expect(money).not.toContain("quotes={[]}");
    expect(money).not.toContain("wave: null, bookedCount: null, startedAt: STARTED }, Date.now()");
  });
});

describe("the send locks", () => {
  const locks = {
    QUOTES_SEND_ENABLED: quoteSendingEnabled,
    REPLIES_SEND_ENABLED: repliesSendingEnabled,
    OWNER_BOOKING_SMS_ENABLED: ownerSmsEnabled,
    CUSTOMER_TEXTS_ENABLED: customerTextsEnabled,
    OWNER_NUDGES_ENABLED: ownerNudgesEnabled,
  };
  for (const [name, enabled] of Object.entries(locks)) {
    test(`${name}: missing, empty or anything but "true" is off, even on the live site`, () => {
      for (const flag of [undefined, "", "TRUE", "1", "yes", "on", " true", "false"])
        expect(enabled(flag, "topeliteauto.com")).toBe(false);
    });
    test(`${name}: "true" is still off on every address but the live site`, () => {
      for (const host of [
        "id-preview-1--1f172757-97e6-47a0-82b8-6b4008559e2e.lovable.app",
        "top-elite-auto.lovable.app",
        "localhost",
        "",
        null,
        undefined,
      ])
        expect(enabled("true", host)).toBe(false);
      expect(enabled("true", "topeliteauto.com")).toBe(true);
      expect(enabled("true", "www.topeliteauto.com")).toBe(true);
    });
  }
  test("no switch is set in a committed file", () => {
    for (const f of [".env", "wrangler.jsonc", "lovable.toml"]) {
      let s = "";
      try {
        s = readFileSync(f, "utf8");
      } catch {
        continue;
      }
      expect(s).not.toMatch(
        /QUOTES_SEND_ENABLED|REPLIES_SEND_ENABLED|OWNER_BOOKING_SMS_ENABLED|CUSTOMER_TEXTS_ENABLED|OWNER_NUDGES_ENABLED/,
      );
    }
  });
  test("asking whether texts are on cannot reach the send path", () => {
    const sw = readFileSync("src/server/messaging/texts-switch.server.ts", "utf8");
    expect(sw).not.toMatch(/import |fetch\(/);
    expect(readFileSync("src/lib/owner/welcome.functions.ts", "utf8")).not.toContain(
      "customer-sms.server",
    );
  });
});

describe("the first-run screen says only what is true for the switches as they are", () => {
  const OFF = NOTHING_ON;
  const html = (on = OFF) => renderToStaticMarkup(<WelcomeView sending={on} onDone={() => {}} />);
  const text = (on = OFF) => welcomeLines(on).join(" ");
  const bools = [true, false];
  const states = bools.flatMap((texts) =>
    bools.flatMap((replies) =>
      bools.flatMap((reminders) =>
        bools.flatMap((quotes) =>
          bools.map((testList) => ({ texts, replies, reminders, quotes, testList })),
        ),
      ),
    ),
  );
  const EMAIL =
    "The appointments system also emails customers when they book and when you confirm or move a job.";
  test("everything off: it sends nothing, and says what is not switched on", () => {
    const t = text();
    expect(t).toContain("This app sends no texts and no prices to your customers.");
    expect(t).toContain("Sending a quote isn't switched on yet.");
    expect(t).toContain("Replying to a text isn't switched on yet.");
    expect(t).toContain(EMAIL);
    expect(t).not.toMatch(/on their own to|reminder|test mode|only after your yes|listed under/i);
    expect(html()).toContain("Sending a quote isn&#x27;t switched on yet.");
  });
  test("quotes on, no test list: the quote line says it is emailed after his yes", () => {
    const t = text({ ...OFF, quotes: true });
    expect(t).toContain("It's emailed only after your yes.");
    expect(t).not.toContain("Sending a quote isn't switched on yet.");
    expect(t).toContain(
      "This app sends no texts to your customers, and no price goes without your yes.",
    );
  });
  test("texts on, no test list: which go on their own, to whom, and that prices need his yes", () => {
    const t = text({ ...OFF, texts: true });
    expect(t).toContain("Booking texts go on their own to customers who agreed to texts");
    expect(t).toContain("when you confirm, move or decline a job.");
    expect(t).toContain("No price goes out.");
    expect(text({ ...OFF, texts: true, quotes: true })).not.toContain("No price goes out.");
    expect(t).toContain("Everything sent is listed under Account.");
    // Reminders are promised only while the scheduled check is really running.
    expect(t).not.toContain("reminder");
    expect(text({ ...OFF, texts: true, reminders: true })).toContain(
      "plus a reminder the day before and that morning",
    );
  });
  test("replies on but texts off: only his own send reaches a customer", () => {
    const t = text({ ...OFF, replies: true });
    expect(t).toContain("No text goes to a customer unless you send it");
    expect(t).toContain("You can reply to a text from Waiting.");
    expect(t).not.toMatch(/on their own to|Replying to a text isn't/);
  });
  test("the test list outranks every switch: nothing is said to reach a customer", () => {
    for (const on of states.filter((s) => s.testList && (s.texts || s.replies || s.quotes))) {
      const t = text(on);
      expect(t).toContain("Sending is in test mode:");
      expect(t).toContain("no real customer gets one from this app yet");
      expect(t).toContain("Account lists anything held back.");
      expect(t).not.toMatch(
        /Booking texts go|on their own to|reminder|emailed only after your yes|You can reply/,
      );
    }
    // With nothing switched on the list changes nothing, so it is not mentioned.
    expect(text({ ...OFF, testList: true })).not.toContain("test mode");
  });
  test("in every state: five lines, the four tabs and Ask, the email that always goes, no vendor", () => {
    for (const on of states) {
      const t = text(on);
      expect(welcomeLines(on).length).toBe(5);
      for (const tab of ["Today", "Waiting", "Money", "Ask"]) expect(t).toContain(tab);
      expect(t).toContain(EMAIL);
      expect(t).not.toMatch(
        /Inbox|Requests|CRM|diary|GoHighLevel|HighLevel|LeadConnector|Lovable|Supabase/i,
      );
      expect(t.includes("sends no texts") && t.includes("on their own to")).toBe(false);
      if (!on.quotes) expect(t).toContain("Sending a quote isn't switched on yet.");
      if (!on.texts) expect(t).not.toMatch(/on their own to|reminder/);
      if (!on.replies) expect(t).not.toContain("You can reply");
    }
  });
  test("the screen reads the quote switch and the test list from where the send paths read them", () => {
    const src = readFileSync("src/lib/owner/welcome.functions.ts", "utf8");
    expect(src).toContain('quoteSendingEnabled(process.env["QUOTES_SEND_ENABLED"], host)');
    expect(src).toContain("sendListState().on");
  });
});

describe("Quotes with real estimates", () => {
  const many: SentQuote[] = Array.from({ length: 30 }, (_, i) =>
    quote({
      id: `x${i}`,
      estimateNumber: String(100 + i),
      status: i % 2 ? "EXPIRED" : "CONVERTED",
      createdAt: new Date(NOW - (40 + i) * DAY).toISOString(),
      lastSentAt: null,
      lastViewedAt: null,
    }),
  );
  const liveQ = quote({ id: "live", estimateNumber: "370", status: "VIEWED" });
  const render = (extra: Partial<Parameters<typeof QuotesView>[0]> = {}) =>
    renderToStaticMarkup(
      <QuotesView
        inquiries={[]}
        quotes={[...many, liveQ, quote({ id: "book", estimateNumber: "371", status: "ACCEPTED" })]}
        map={MAP}
        catalog={{}}
        now={NOW}
        startedAt={STARTED}
        notes={["3 drafts in Wave aren't shown here — they haven't gone to a customer."]}
        {...extra}
      />,
    );
  test("every live quote shows; invoiced and expired show the newest ten with a way to see the rest", () => {
    const h = render();
    expect(h).toContain("32 total");
    expect(h).toContain("12 shown");
    expect(h).toContain("Show the other 20 older quotes");
    expect(h).toContain("No. 370");
    expect(h).toContain("No. 100");
    expect(h).not.toContain("No. 129");
  });
  test("a quote accepted before he started is listed as history, never under Needs you", () => {
    // The ACCEPTED estimate carries no acceptance time, so it is placed by the day it was written.
    const started = render();
    expect(started).toContain("Needs you");
    expect(started).not.toContain("accepted before you");
    const notYet = render({ startedAt: new Date(NOW + 60_000).toISOString() });
    expect(notYet).not.toContain("Needs you");
    expect(notYet).not.toContain("Accepted — book it");
    expect(notYet).toContain("1 quote was accepted before you started using this app");
    expect(notYet).toContain("0 items need action");
    expect(render({ startedAt: null })).not.toContain("Needs you");
  });
  test("what Wave doesn't hold is said, and no vehicle is claimed", () => {
    const h = render();
    expect(h).toContain("3 drafts in Wave aren&#x27;t shown here");
    expect(h).not.toContain("Vehicle not given");
  });
  test("a big money bucket shows the biggest twenty with a way to see the rest", () => {
    const h = render({ bucket: "open" });
    expect(h).toContain("Open quotes — biggest first");
    expect(h).not.toContain("Show the other 0");
    const more = Array.from({ length: 25 }, (_, i) => quote({ id: `e${i}`, status: "VIEWED" }));
    expect(render({ bucket: "open", quotes: more })).toContain("Show the other 5");
  });
});
