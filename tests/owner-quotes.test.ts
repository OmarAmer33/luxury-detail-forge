import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  buildDraftLines,
  guessSize,
  QUOTE_SENDING_AVAILABLE,
  quoteState,
  sendBlockers,
  sortQuotes,
  toCents,
  totals,
  type SentQuote,
} from "../src/lib/owner/quotes";

const NOW = Date.parse("2026-12-06T17:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

test("vehicle size guess", () => {
  expect(guessSize("2022 Chevrolet Tahoe")).toBe("xl");
  expect(guessSize("2020 Ford F-150")).toBe("suv");
  expect(guessSize("2019 Honda Civic")).toBe("car");
  expect(guessSize(null)).toBeNull();
  expect(guessSize("  ")).toBeNull();
});

test("detail services price from the Wave catalogue by size", () => {
  const [l] = buildDraftLines("Full Detail", "suv");
  expect(l?.unitCents).toBe(38000);
  expect(l?.source).toBe("catalog");
  expect(buildDraftLines("Full Detail", "car")[0]?.unitCents).toBe(33000);
  expect(buildDraftLines("Interior Detail", "xl")[0]?.unitCents).toBe(25500);
});

test("work that cannot be auto-priced never gets a number", () => {
  for (const s of ["Paint Protection Film (PPF)", "Vinyl Wrap", "Ceramic Coating", "Window Tint", "Paint Correction", "Not sure — recommend something", "Something new"]) {
    const lines = buildDraftLines(s, "car");
    expect(lines.every((l) => l.unitCents === null)).toBe(true);
    expect(sendBlockers(lines, "a@example.com")).toContain("Every line needs a price.");
  }
  // No VIP product for the largest size: price needed, not a guess.
  expect(buildDraftLines("VIP Detail (Top Tier)", "xl")[0]?.unitCents).toBeNull();
});

test("money parsing and NJ tax", () => {
  expect(toCents("99.99")).toBe(9999);
  expect(toCents("350")).toBe(35000);
  expect(toCents("3.5")).toBe(350);
  expect(toCents("-1")).toBeNull();
  expect(toCents("abc")).toBeNull();
  const t = totals(buildDraftLines("Full Detail", "car"));
  expect(t).toEqual({ subtotal: 33000, tax: 2186, total: 35186 });
});

test("sending is impossible in this phase, even for a complete quote", () => {
  expect(QUOTE_SENDING_AVAILABLE).toBe(false);
  expect(sendBlockers(buildDraftLines("Full Detail", "car"), "a@example.com")).toEqual([
    "Sending from Wave is not connected yet.",
  ]);
  expect(sendBlockers(buildDraftLines("Full Detail", "car"), null)).toContain("The customer has no email address.");
});

const q = (id: string, events: SentQuote["events"], dueDays = 10): SentQuote => ({
  id, number: id, customer: "Test Person", email: "t@example.com", service: "Full Detail",
  totalCents: 100, dueDate: iso(NOW + dueDays * DAY).slice(0, 10), events,
});

test("quote states", () => {
  expect(quoteState(q("a", [{ type: "sent", at: iso(NOW - DAY) }, { type: "accepted", at: iso(NOW) }]), NOW)).toBe("accepted");
  expect(quoteState(q("b", [{ type: "sent", at: iso(NOW - DAY) }]), NOW)).toBe("sent");
  expect(quoteState(q("c", [{ type: "sent", at: iso(NOW - 2 * DAY) }, { type: "viewed", at: iso(NOW - DAY) }]), NOW)).toBe("viewed");
  expect(quoteState(q("d", [{ type: "sent", at: iso(NOW - 3 * DAY) }]), NOW)).toBe("quiet");
  expect(quoteState(q("e", [{ type: "sent", at: iso(NOW - DAY) }], -3), NOW)).toBe("lapsed");
  expect(quoteState(q("f", [{ type: "sent", at: iso(NOW - DAY) }, { type: "expired", at: iso(NOW) }]), NOW)).toBe("lapsed");
});

test("accepted and quiet quotes sort above the rest", () => {
  const list = [
    q("lapsed", [{ type: "sent", at: iso(NOW - DAY) }], -3),
    q("sent", [{ type: "sent", at: iso(NOW - DAY) }]),
    q("quiet", [{ type: "sent", at: iso(NOW - 5 * DAY) }]),
    q("accepted", [{ type: "accepted", at: iso(NOW) }]),
  ];
  expect(sortQuotes(list, NOW).map((x) => x.id)).toEqual(["accepted", "quiet", "sent", "lapsed"]);
});

test("no owner code can write to Wave yet", () => {
  const root = resolve(import.meta.dir, "..");
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n)) files.push(p);
    }
  };
  for (const d of ["src/server/owner", "src/lib/owner", "src/components/owner"]) walk(join(root, d));
  for (const f of files) {
    const s = readFileSync(f, "utf8");
    expect({ f, hit: /waveapps|gql\.waveapps|estimateSend|estimateCreate|\bmutation\s*[{(A-Za-z]/.test(s) }).toEqual({ f, hit: false });
  }
});
