import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BOOKED_NOT_READ,
  bookedInWindow,
  bookedNote,
  moneyWindow,
  BOOKED_NOTE,
  WAVE_NOT_READ,
  bucketQuotes,
  moneySummary,
  lastSevenDays,
  BUCKET_LABELS,
  BUCKETS,
  BEFORE_START_NOTE,
  NOT_STARTED,
  SINCE_START,
  isBucket,
} from "../src/lib/owner/money";
import { isHistory, needsBooking, type SentQuote } from "../src/lib/owner/quotes";
import { todayWorkItems } from "../src/lib/owner/today-work";

// The shop started using the app long before these tests' dates, unless a test says otherwise.
const STARTED = "2026-01-01T12:00:00Z";

// Wednesday 9 Dec 2026, noon in New York.
const NOW = Date.parse("2026-12-09T17:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const q = (
  id: string,
  cents: number,
  events: SentQuote["events"],
  due = "2027-01-30",
): SentQuote => ({
  id,
  number: id,
  customer: id,
  email: `${id}@example.com`,
  service: "Detail",
  totalCents: cents,
  dueDate: due,
  events,
});

test("the money window is today and the six days before, from midnight New York", () => {
  expect(lastSevenDays(NOW)).toEqual({
    date: "2026-12-03",
    ms: Date.parse("2026-12-03T05:00:00Z"),
    beforeMs: Date.parse("2026-11-26T05:00:00Z"),
  });
});

test("Monday morning still shows what came in over the last seven days, not $0", () => {
  // Monday 7 Dec 2026, 8 AM in New York: nothing collected yet this calendar week.
  const monday = Date.parse("2026-12-07T13:00:00Z");
  const payments = [
    { id: "fri", amountCents: 21318, at: "2026-12-04T18:00:00Z" },
    { id: "sat", amountCents: 18650, at: "2026-12-05T16:00:00Z" },
    { id: "prior", amountCents: 9500, at: "2026-11-27T16:00:00Z" },
    { id: "old", amountCents: 700, at: "2026-11-01T16:00:00Z" },
  ];
  const s = moneySummary(
    { wave: { quotes: [], payments }, bookedCount: 0, startedAt: STARTED },
    monday,
  );
  expect(s.windowStart).toBe("2026-12-01");
  expect(s.collected).toEqual({ kind: "ok", cents: 39968, count: 2 });
  expect(s.collectedBefore).toEqual({ kind: "ok", cents: 9500, count: 1 });
});

test("one state, one name: gone-quiet and expired match the Quotes screen wording", () => {
  expect(BUCKET_LABELS.quiet).toBe("Gone quiet — chase");
  expect(Object.values(BUCKET_LABELS)).not.toContain("Lapsed");
  const quotesView = readFileSync(
    join(import.meta.dir, "../src/components/owner/QuotesView.tsx"),
    "utf8",
  );
  expect(quotesView).toContain('label: "Gone quiet — chase"');
  expect(quotesView).toContain('label: "Expired"');
});

test("without Wave every figure says what is missing, never $0", () => {
  const s = moneySummary({ wave: null, bookedCount: null, startedAt: STARTED }, NOW);
  for (const f of [s.quoted, s.accepted, s.collected, ...s.buckets.map((b) => b.figure)])
    expect(f).toEqual({ kind: "missing", reason: WAVE_NOT_READ });
  expect(s.booked).toEqual({ kind: "missing", reason: BOOKED_NOT_READ });
});

test("booked is a plain job count with a quiet note, never a made-up total", () => {
  const s = moneySummary(
    { wave: { quotes: [], payments: [] }, bookedCount: 4, startedAt: STARTED },
    NOW,
  );
  expect(s.booked).toEqual({ kind: "count", count: 4, note: bookedNote(false) });
  expect(bookedNote(false)).toBe(`${BOOKED_NOTE} in the last 7 days`);
});

test("booked covers the same window as the figures beside it", () => {
  const job = (id: string, at: string) => ({ id, startTime: at });
  // Long-running shop: the last seven days (from Thu 3 Dec, New York), up to now.
  const week = moneyWindow(STARTED, NOW);
  expect(week.sinceStart).toBe(false);
  const jobs = [
    job("before", "2026-12-03T04:59:00Z"), // 11:59pm Wed 2 Dec in New York
    job("first", "2026-12-03T05:00:00Z"), // midnight Thu 3 Dec in New York
    job("mid", "2026-12-07T15:00:00Z"),
    job("mid", "2026-12-07T15:00:00Z"), // the same job read twice counts once
    job("later-today", new Date(NOW + 3_600_000).toISOString()), // not started yet
  ];
  expect(bookedInWindow(jobs, week.fromMs!, NOW)).toBe(2);
  // Three days in: only since the day he started, and the note says so.
  const young = moneyWindow("2026-12-07T15:00:00Z", NOW);
  expect(young.sinceStart).toBe(true);
  expect(bookedInWindow(jobs, young.fromMs!, NOW)).toBe(1);
  const s = moneySummary(
    { wave: { quotes: [], payments: [] }, bookedCount: 1, startedAt: "2026-12-07T15:00:00Z" },
    NOW,
  );
  expect(s.booked).toEqual({ kind: "count", count: 1, note: "in the diary since you started" });
  expect(s.windowStart).toBe(young.date);
});

test("booked counts nothing before he starts, and says why when the jobs can't be read", () => {
  const none = moneySummary({ wave: null, bookedCount: 5, startedAt: null }, NOW);
  expect(none.booked).toEqual({ kind: "missing", reason: NOT_STARTED });
  const refused = moneySummary(
    { wave: null, bookedCount: null, bookedReason: "No access", startedAt: STARTED },
    NOW,
  );
  expect(refused.booked).toEqual({ kind: "missing", reason: "No access" });
});

test("every windowed figure carries its count and counts only the last seven days", () => {
  const quotes = [
    q("a", 10000, [{ type: "sent", at: iso(NOW - DAY) }]),
    q("b", 400000, [
      { type: "sent", at: iso(NOW - 2 * DAY) },
      { type: "accepted", at: iso(NOW - DAY) },
    ]),
    q("old", 5000, [{ type: "sent", at: iso(NOW - 10 * DAY) }]),
  ];
  const payments = [
    { id: "p1", amountCents: 2500, at: iso(NOW - DAY) },
    { id: "p2", amountCents: 9999, at: iso(NOW - 9 * DAY) },
  ];
  const s = moneySummary({ wave: { quotes, payments }, bookedCount: 0, startedAt: STARTED }, NOW);
  expect(s.quoted).toEqual({ kind: "ok", cents: 410000, count: 2 });
  expect(s.accepted).toEqual({ kind: "ok", cents: 400000, count: 1 });
  expect(s.collected).toEqual({ kind: "ok", cents: 2500, count: 1 });
});

test("only open quotes are totalled; gone quiet is a count with no dollars. Accepted, invoiced and expired are neither", () => {
  const quotes = [
    q("open-small", 1000, [{ type: "sent", at: iso(NOW - DAY) }]),
    q("open-big", 9000, [{ type: "sent", at: iso(NOW - DAY) }]),
    q("acc", 3000, [
      { type: "sent", at: iso(NOW - 3 * DAY) },
      { type: "accepted", at: iso(NOW - DAY) },
    ]),
    q("invoiced", 7000, [
      { type: "sent", at: iso(NOW - 3 * DAY) },
      { type: "accepted", at: iso(NOW - 2 * DAY) },
      { type: "invoiced", at: iso(NOW - DAY) },
    ]),
    q("lapsed", 50000, [{ type: "sent", at: iso(NOW - 40 * DAY) }], "2026-11-01"),
    q("quiet", 20000, [{ type: "sent", at: iso(NOW - 5 * DAY) }]),
  ];
  const s = moneySummary(
    { wave: { quotes, payments: [] }, bookedCount: 0, startedAt: STARTED },
    NOW,
  );
  expect(s.buckets).toEqual([
    { bucket: "open", figure: { kind: "ok", cents: 10000, count: 2 } },
    { bucket: "quiet", figure: { kind: "count", count: 1 } },
  ]);
  expect(BUCKETS).toEqual(["open", "quiet"]);
  expect(isBucket("accepted")).toBe(false);
  expect(isBucket("lapsed")).toBe(false);
  const labels = Object.values(BUCKET_LABELS).join(" ");
  expect(labels).not.toContain("invoiced");
  expect(labels).not.toContain("Expired");
  expect(bucketQuotes(quotes, "open", NOW).map((x) => x.id)).toEqual(["open-big", "open-small"]);
});

test("the Money screen renders a reason, not a zero, for missing figures", () => {
  const src = readFileSync(join(import.meta.dir, "../src/components/owner/MoneyView.tsx"), "utf8");
  expect(src).toContain("figure.reason");
  expect(src).not.toContain("formatCents(0)");
});

// ---- The line at go-live -----------------------------------------------------

test("nothing from before the day he started is counted, whatever Wave holds", () => {
  // Started Tuesday 8 Dec at 3 PM New York; now is Wednesday noon.
  const startedAt = "2026-12-08T20:00:00Z";
  const quotes = [
    q("before", 90000, [{ type: "written", at: "2026-12-07T15:00:00Z" }]),
    q("after", 12000, [{ type: "written", at: "2026-12-08T15:00:00Z" }]),
    q("acc-before", 70000, [
      { type: "written", at: "2026-12-01T15:00:00Z" },
      { type: "accepted", at: "2026-12-07T22:00:00Z" },
    ]),
    q("acc-after", 30000, [
      { type: "written", at: "2026-12-01T15:00:00Z" },
      { type: "accepted", at: "2026-12-09T15:00:00Z" },
    ]),
  ];
  const payments = [
    { id: "before", amountCents: 50000, at: "2026-12-07T18:00:00Z" },
    // Earlier the same day counts: the line is the start of that day.
    { id: "start-day", amountCents: 2000, at: "2026-12-08T14:00:00Z" },
    { id: "after", amountCents: 300, at: "2026-12-09T15:00:00Z" },
  ];
  const s = moneySummary({ wave: { quotes, payments }, bookedCount: null, startedAt }, NOW);
  expect(s.startedOn).toBe("2026-12-08");
  expect(s.sinceStart).toBe(true);
  expect(s.windowStart).toBe("2026-12-08");
  expect(s.collected).toEqual({ kind: "ok", cents: 2300, count: 2 });
  expect(s.quoted).toEqual({ kind: "ok", cents: 12000, count: 1 });
  expect(s.accepted).toEqual({ kind: "ok", cents: 30000, count: 1 });
  // No "7 days before" while those days reach back past the line.
  expect(s.collectedBefore.kind).toBe("missing");
  expect(s.notes[0]).toBe(BEFORE_START_NOTE);
});

test("the earlier-week comparison appears only once all of it is after the line", () => {
  const payments = [{ id: "p", amountCents: 100, at: "2026-11-27T18:00:00Z" }];
  const day13 = moneySummary(
    { wave: { quotes: [], payments }, bookedCount: null, startedAt: "2026-11-27T15:00:00Z" },
    NOW,
  );
  expect(day13.sinceStart).toBe(false);
  expect(day13.collectedBefore.kind).toBe("missing");
  const day14 = moneySummary(
    { wave: { quotes: [], payments }, bookedCount: null, startedAt: "2026-11-26T15:00:00Z" },
    NOW,
  );
  expect(day14.collectedBefore).toEqual({ kind: "ok", cents: 100, count: 1 });
});

test("before he has started, no dated figure exists at all: a reason, never $0", () => {
  const payments = [{ id: "p", amountCents: 5000, at: iso(NOW - DAY) }];
  const quotes = [q("open", 1000, [{ type: "sent", at: iso(NOW - DAY) }])];
  const s = moneySummary({ wave: { quotes, payments }, bookedCount: null, startedAt: null }, NOW);
  expect(s.startedOn).toBeNull();
  for (const f of [s.collected, s.collectedBefore, s.quoted, s.accepted])
    expect(f).toEqual({ kind: "missing", reason: NOT_STARTED });
  // Work states are about customers, not history: still shown.
  expect(s.buckets[0]).toEqual({ bucket: "open", figure: { kind: "ok", cents: 1000, count: 1 } });
});

test("the go-live line reads 'Since you started using this app'", () => {
  expect(SINCE_START).toBe("Since you started using this app");
  const view = readFileSync(join(import.meta.dir, "../src/components/owner/MoneyView.tsx"), "utf8");
  expect(view).toContain("{SINCE_START}: {started}");
  // The removed figures have no wording left to come back under.
  for (const gone of ["not invoiced", "Invoice these next", "Where your money is", "Expired"])
    expect(view).not.toContain(gone);
});

test("the first-run tap that draws the line is written once and never moved", () => {
  const src = readFileSync(join(import.meta.dir, "../src/lib/owner/welcome.functions.ts"), "utf8");
  expect(src).toContain("ignoreDuplicates: true");
});

// ---- Old accepted quotes are history, never work -----------------------------

test("an accepted quote needs booking only if it was accepted since he started", () => {
  const start = Date.parse("2026-12-08T20:00:00Z");
  const acc = (id: string, writtenAt: string, acceptedAt?: string): SentQuote => ({
    ...q(id, 10000, [
      { type: "written", at: writtenAt },
      ...(acceptedAt ? [{ type: "accepted" as const, at: acceptedAt }] : []),
    ]),
    ...(acceptedAt ? {} : { undated: ["accepted" as const] }),
  });
  const before = acc("before", "2026-11-01T15:00:00Z", "2026-11-03T15:00:00Z");
  const after = acc("after", "2026-11-01T15:00:00Z", "2026-12-09T15:00:00Z");
  expect(needsBooking(before, NOW, start)).toBe(false);
  expect(isHistory(before, NOW, start)).toBe(true);
  expect(needsBooking(after, NOW, start)).toBe(true);
  expect(isHistory(after, NOW, start)).toBe(false);
  // Not started yet: nothing accepted is work.
  expect(needsBooking(after, NOW, null)).toBe(false);
  // No acceptance time from Wave: placed by the day it was written.
  expect(needsBooking(acc("undated-old", "2026-11-01T15:00:00Z"), NOW, start)).toBe(false);
  expect(needsBooking(acc("undated-new", "2026-12-09T15:00:00Z"), NOW, start)).toBe(true);
});

test("Today never lists a quote accepted before he started", () => {
  const old = q("old", 10000, [
    { type: "written", at: "2026-11-01T15:00:00Z" },
    { type: "accepted", at: "2026-11-03T15:00:00Z" },
  ]);
  const input = { requests: [], conversations: [], inquiries: [], quotes: [old] };
  expect(todayWorkItems({ ...input, startedAt: Date.parse("2026-12-08T20:00:00Z") }, NOW)).toEqual(
    [],
  );
  expect(
    todayWorkItems({ ...input, startedAt: Date.parse("2026-10-01T20:00:00Z") }, NOW),
  ).toHaveLength(1);
});
