import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BOOKED_NOT_LOADED,
  BOOKED_NOTE,
  WAVE_NOT_LINKED,
  bucketQuotes,
  moneySummary,
  lastSevenDays,
  BUCKET_LABELS,
} from "../src/lib/owner/money";
import type { SentQuote } from "../src/lib/owner/quotes";

// Wednesday 9 Dec 2026, noon in New York.
const NOW = Date.parse("2026-12-09T17:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const q = (id: string, cents: number, events: SentQuote["events"], due = "2027-01-30"): SentQuote => ({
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
  const s = moneySummary({ wave: { quotes: [], payments }, bookedCount: 0 }, monday);
  expect(s.windowStart).toBe("2026-12-01");
  expect(s.collected).toEqual({ kind: "ok", cents: 39968, count: 2 });
  expect(s.collectedBefore).toEqual({ kind: "ok", cents: 9500, count: 1 });
});

test("one state, one name: gone-quiet and expired match the Quotes screen wording", () => {
  expect(BUCKET_LABELS.quiet).toBe("Gone quiet — chase");
  expect(BUCKET_LABELS.lapsed).toBe("Expired");
  expect(Object.values(BUCKET_LABELS)).not.toContain("Lapsed");
  const quotesView = readFileSync(join(import.meta.dir, "../src/components/owner/QuotesView.tsx"), "utf8");
  expect(quotesView).toContain('label: "Gone quiet — chase"');
  expect(quotesView).toContain('label: "Expired"');
});

test("without Wave every figure says what is missing, never $0", () => {
  const s = moneySummary({ wave: null, bookedCount: null }, NOW);
  for (const f of [s.quoted, s.accepted, s.collected, ...s.buckets.map((b) => b.figure)])
    expect(f).toEqual({ kind: "missing", reason: WAVE_NOT_LINKED });
  expect(s.booked).toEqual({ kind: "missing", reason: BOOKED_NOT_LOADED });
});

test("booked is a plain job count with a quiet note, never a made-up total", () => {
  const s = moneySummary({ wave: { quotes: [], payments: [] }, bookedCount: 4 }, NOW);
  expect(s.booked).toEqual({ kind: "count", count: 4, note: BOOKED_NOTE });
});

test("every windowed figure carries its count and counts only the last seven days", () => {
  const quotes = [
    q("a", 10000, [{ type: "sent", at: iso(NOW - DAY) }]),
    q("b", 400000, [{ type: "sent", at: iso(NOW - 2 * DAY) }, { type: "accepted", at: iso(NOW - DAY) }]),
    q("old", 5000, [{ type: "sent", at: iso(NOW - 10 * DAY) }]),
  ];
  const payments = [
    { id: "p1", amountCents: 2500, at: iso(NOW - DAY) },
    { id: "p2", amountCents: 9999, at: iso(NOW - 9 * DAY) },
  ];
  const s = moneySummary({ wave: { quotes, payments }, bookedCount: 0 }, NOW);
  expect(s.quoted).toEqual({ kind: "ok", cents: 410000, count: 2 });
  expect(s.accepted).toEqual({ kind: "ok", cents: 400000, count: 1 });
  expect(s.collected).toEqual({ kind: "ok", cents: 2500, count: 1 });
});

test("buckets: open, accepted-not-invoiced, gone quiet, expired — sorted by money at risk", () => {
  const quotes = [
    q("open-small", 1000, [{ type: "sent", at: iso(NOW - DAY) }]),
    q("open-big", 9000, [{ type: "sent", at: iso(NOW - DAY) }]),
    q("acc", 3000, [{ type: "sent", at: iso(NOW - 3 * DAY) }, { type: "accepted", at: iso(NOW - DAY) }]),
    q("invoiced", 7000, [
      { type: "sent", at: iso(NOW - 3 * DAY) },
      { type: "accepted", at: iso(NOW - 2 * DAY) },
      { type: "invoiced", at: iso(NOW - DAY) },
    ]),
    q("lapsed", 50000, [{ type: "sent", at: iso(NOW - 40 * DAY) }], "2026-11-01"),
    q("quiet", 20000, [{ type: "sent", at: iso(NOW - 5 * DAY) }]),
  ];
  const s = moneySummary({ wave: { quotes, payments: [] }, bookedCount: 0 }, NOW);
  expect(s.buckets).toEqual([
    { bucket: "lapsed", figure: { kind: "ok", cents: 50000, count: 1 } },
    { bucket: "quiet", figure: { kind: "ok", cents: 20000, count: 1 } },
    { bucket: "open", figure: { kind: "ok", cents: 10000, count: 2 } },
    { bucket: "accepted", figure: { kind: "ok", cents: 3000, count: 1 } },
  ]);
  expect(bucketQuotes(quotes, "open", NOW).map((x) => x.id)).toEqual(["open-big", "open-small"]);
});

test("the Money screen renders a reason, not a zero, for missing figures", () => {
  const src = readFileSync(join(import.meta.dir, "../src/components/owner/MoneyView.tsx"), "utf8");
  expect(src).toContain("figure.reason");
  expect(src).not.toContain("formatCents(0)");
});
