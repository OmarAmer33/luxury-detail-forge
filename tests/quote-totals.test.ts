// The quote's sums must be Wave's sums, to the cent: what the owner says yes
// to is what the customer's document says. Every case here is one of the
// shop's own quotes as Wave holds it (read 20 Dec 2026), by its number.
import { describe, expect, test } from "bun:test";
import {
  STATE_TAX_ID,
  discountProblem,
  statedCents,
  totals,
  type QuoteDiscount,
  type QuoteLine,
} from "../src/lib/owner/quotes";

const line = (dollars: number, taxed = true, i = 0): QuoteLine => ({
  key: `l${i + 1}`,
  productId: `p${i}`,
  name: `Line ${i + 1}`,
  quantity: 1,
  unitCents: Math.round(dollars * 100),
  source: "catalog",
  taxId: taxed ? STATE_TAX_ID : null,
});
const lines = (...items: (number | [number, boolean])[]) =>
  items.map((it, i) => (typeof it === "number" ? line(it, true, i) : line(it[0], it[1], i)));
const off = (cents: number): QuoteDiscount => ({ kind: "amount", cents });
const pct = (percent: number): QuoteDiscount => ({ kind: "percent", percent });

describe("the app's sums are Wave's sums", () => {
  const WAVE: [string, QuoteLine[], QuoteDiscount | null, number, number, number][] = [
    // number, lines, discount, Wave's discount, Wave's tax, Wave's total (cents)
    ["378", lines(380), null, 0, 2518, 40518],
    ["376", lines(205, 0, 0), null, 0, 1358, 21858],
    ["362", lines(450), off(10000), 10000, 2319, 37319],
    ["357", lines(3000, 650), pct(10), 36500, 21764, 350264],
    ["355", lines(85, 500), pct(10), 5850, 3488, 56138],
    ["354", lines(430, 120, 120), pct(10), 6700, 3996, 64296],
    ["343", lines(350), off(5000), 5000, 1988, 31988],
    ["337", lines(450), pct(20), 9000, 2385, 38385],
    ["334", lines(450), off(5000), 5000, 2650, 42650],
    ["319", lines(480), pct(20), 9600, 2544, 40944],
    ["313", lines([1000, false], 450), off(20000), 20000, 2570, 127570],
    ["282", lines([255, false], [120, false]), pct(10), 3750, 0, 33750],
    ["279", lines(380), off(8000), 8000, 1988, 31988],
    ["278", lines(325, 380), off(17500), 17500, 3512, 56512],
  ];
  for (const [number, ls, discount, d, tax, total] of WAVE)
    test(`quote ${number}`, () => {
      expect(totals(ls, discount)).toMatchObject({ discount: d, tax, total });
    });

  test("tax is worked out line by line, as Wave does, not on the sum", () => {
    // 357: on the sum it would be $217.63; Wave says $217.64.
    expect(Math.round(328500 * 0.06625)).toBe(21763);
    expect(totals(lines(3000, 650), pct(10)).tax).toBe(21764);
  });
});

describe("a discount never makes a total negative", () => {
  test("more than the quote, nothing, or over 100 percent is refused and changes no sum", () => {
    const ls = lines(100);
    expect(discountProblem(ls, off(10001))).toContain("is more than the $100.00 on the quote");
    expect(discountProblem(ls, off(0))).not.toBeNull();
    expect(discountProblem(ls, pct(101))).not.toBeNull();
    expect(discountProblem(ls, pct(0))).not.toBeNull();
    expect(discountProblem(ls, off(10000))).toBeNull();
    expect(discountProblem(ls, pct(100))).toBeNull();
    for (const d of [off(10001), pct(101), off(-5)])
      expect(totals(ls, d)).toEqual(totals(ls, null));
    for (const d of [off(10000), pct(100), off(1), pct(33.33)])
      expect(totals(ls, d).total).toBeGreaterThanOrEqual(0);
  });
});

test("a figure as he says it: dollars, with or without the sign and the comma", () => {
  expect(statedCents("1200")).toBe(120000);
  expect(statedCents("$1,200")).toBe(120000);
  expect(statedCents("1,200.50")).toBe(120050);
  for (const junk of ["", "0", "about 1200", "1.2k", "-50", "12,00", "twelve hundred"])
    expect(statedCents(junk)).toBeNull();
});
