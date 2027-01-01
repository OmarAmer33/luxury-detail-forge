// The one path a quote can leave by, and the one path an assistant text can
// leave by. Offline: Wave is a stand-in, the network is a stand-in, and the
// database is a stand-in. Nothing here reaches Wave or a message provider.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const noted: Record<string, unknown>[] = [];
const activity: Record<string, unknown>[] = [];
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: (_fn: string, args: Record<string, unknown>) => ({
      abortSignal: async () => {
        noted.push(args);
        return { error: null };
      },
    }),
  },
}));

import {
  buildDraftLines,
  quoteAgainHash,
  quoteHash,
  STATE_TAX_ID,
  type MapRow,
} from "../src/lib/owner/quotes";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
// eslint-disable-next-line no-restricted-imports -- test-only: exercises the locked module offline
import {
  figureMismatch,
  AGAIN_STATUSES,
  sendQuote,
  sendQuoteAgain,
  AGAIN_NOT_MARKED,
  type QuoteMail,
  type QuoteWave,
} from "../src/server/owner/quote-send.server";
import { mintSendToken, type TokenStore } from "../src/server/owner/quote-token.server";
import { WAVE_BUSINESS_ID } from "../src/server/owner/wave.server";
import { liveSends } from "../src/server/assistant/writes.server";

const ids = Object.keys(CATALOG_SNAPSHOT);
const MAP: MapRow[] = [
  {
    service: "Full Detail",
    size: "car",
    pricing_mode: "auto",
    wave_product_id: ids[0]!,
    label: null,
  },
  {
    service: "Ceramic Coating",
    size: "car",
    pricing_mode: "manual",
    wave_product_id: null,
    label: "Ceramic coating",
  },
];
// Written at 18:00 UTC on 20 Dec 2026, 1pm at the shop.
const NOW = Date.parse("2027-01-01T15:30:00Z");
const LIVE = {
  flag: "true",
  host: "topeliteauto.com",
  now: Date.UTC(2026, 11, 20, 18),
  validDays: undefined,
};
const EMAIL = "maria@example.com";

function tokens(): TokenStore & { used: Set<string> } {
  const rows = new Map<string, { ownerId: string; quoteHash: string }>();
  const used = new Set<string>();
  let n = 0;
  return {
    used,
    async insert(r) {
      const id = `t${++n}`;
      rows.set(id, r);
      return id;
    },
    async consume({ id, ownerId, quoteHash: h }) {
      const r = rows.get(id);
      if (!r || used.has(id) || r.ownerId !== ownerId || r.quoteHash !== h) return false;
      used.add(id);
      return true;
    },
  };
}

type Step = "ok" | "refused" | "unclear";
type WaveInput = {
  items: {
    productId: string;
    unitPrice: string;
    quantity: string;
    taxes: { salesTaxId?: string }[];
  }[];
  discounts?: { discountType: string; amount?: string; percentage?: string }[];
};
type WaveWrote = {
  items: {
    unitPrice: string;
    product?: { id: string };
    quantity?: string;
    subtotal: { value: string };
    total: { value: string };
    taxes: { amount: { value: string }; salesTax: { id: string; rate?: string } }[];
  }[];
  subtotal: { value: string };
  discountTotal: { value: string };
  taxTotal: { value: string };
  total: { value: string } | null;
};
/**
 * Wave's own sums, written out separately from the app's: a discount spread
 * over the lines, each line to the cent, tax per taxed line rounded half up.
 * Every figure Wave gives back for a quote it wrote, with thousands
 * separators, as Wave writes money.
 */
function waveWrote(input: WaveInput): WaveWrote {
  const money = (cents: number) => ({
    value: (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }),
  });
  const gross = input.items.map((i) => Math.round(Number(i.unitPrice) * 100) * Number(i.quantity));
  const sub = gross.reduce((a, b) => a + b, 0);
  const d = input.discounts?.[0];
  const half = (n: number, by: number) => Math.floor((2 * n + by) / (2 * by));
  const after = gross.map((g) =>
    !d
      ? g
      : d.discountType === "FIXED"
        ? half(g * (sub - Math.round(Number(d.amount) * 100)), sub)
        : half(g * (10_000 - Math.round(Number(d.percentage) * 100)), 10_000),
  );
  const taxes = input.items.map((item, i) =>
    item.taxes.length ? half((after[i] ?? 0) * 6_625, 100_000) : 0,
  );
  const net = after.reduce((a, b) => a + b, 0);
  const tax = taxes.reduce((a, b) => a + b, 0);
  return {
    items: input.items.map((item, i) => ({
      // Wave gives the price back without padding: "380", not "380.00".
      unitPrice: String(Number(item.unitPrice)),
      product: { id: item.productId },
      quantity: item.quantity,
      subtotal: money(after[i] ?? 0),
      total: money((after[i] ?? 0) + (taxes[i] ?? 0)),
      taxes: item.taxes.map((t) => ({
        amount: money(taxes[i] ?? 0),
        salesTax: { id: t.salesTaxId ?? "", rate: "0.06625" },
      })),
    })),
    subtotal: money(sub),
    discountTotal: money(sub - net),
    taxTotal: money(tax),
    total: money(net + tax),
  };
}
/** Wave's own address for a quote, in the shape its API gives for every one. */
const LINK =
  "https://next.waveapps.com/a/estimates/5bf99373-ec14-47e3-aad1-cca868ccb05d/public/2682510521327994657/269181bd9a8a42e6ac6076374ada6b62";

function wave(
  over: {
    customer?: string | null;
    read?: "down";
    create?: Step;
    write?: Step;
    email?: Awaited<ReturnType<QuoteWave["email"]>>;
    remove?: Step;
    /** What Wave gives as the quote's link once it is approved; LINK when left out. */
    link?: string | null;
    /** The link Wave gives when the quote is read again. */
    linkOnRead?: string | null;
    /** How Wave answers being told the quote was sent, one answer per try. */
    mark?: (Step | "no")[];
    /** "stays_draft": Wave says yes but the quote is still a draft. */
    approve?: Step | "stays_draft";
    /** What Wave says the quote comes to, when it is not what its own sums give. */
    total?: string | null;
    /** Changes what Wave gives back for the quote it wrote, to prove a difference is caught. */
    tamper?: (wrote: WaveWrote) => void;
    /** The quote as Wave has it when it is read again. */
    onFile?: Awaited<ReturnType<QuoteWave["readQuote"]>> | "down";
  } = {},
): QuoteWave & { log: string[]; inputs: Record<string, unknown>[]; mails: QuoteMail[] } {
  const mails: QuoteMail[] = [];
  const marks = [...(over.mark ?? [])];
  const log: string[] = [];
  const inputs: Record<string, unknown>[] = [];
  // What Wave holds, as Wave behaves: a quote is written as a draft.
  let status = "DRAFT";
  const answer = <T>(step: Step | undefined, data: T) =>
    step === "refused"
      ? ({ kind: "refused", reason: "Wave turned it down (400)." } as const)
      : step === "unclear"
        ? ({ kind: "unclear", reason: "No answer from Wave" } as const)
        : ({ kind: "ok", data } as const);
  return {
    log,
    inputs,
    mails,
    async findCustomer(email) {
      log.push(`find ${email}`);
      if (over.read === "down") throw new Error("down");
      return over.customer === undefined ? "cust-1" : over.customer;
    },
    async change<T>(document: string, variables: Record<string, unknown>) {
      const name = /\{ (\w+)\(/.exec(document)?.[1] ?? "?";
      log.push(name);
      inputs.push(variables["input"] as Record<string, unknown>);
      if (name === "customerCreate")
        return answer(over.create, {
          customerCreate: { didSucceed: true, inputErrors: null, customer: { id: "cust-new" } },
        }) as never as { kind: "ok"; data: T };
      if (name === "estimateCreate")
        return answer(over.write, {
          estimateCreate: {
            didSucceed: true,
            inputErrors: null,
            estimate: (() => {
              const wrote = waveWrote(variables["input"] as WaveInput);
              if (over.total === null) wrote.total = null;
              else if (over.total !== undefined) wrote.total = { value: over.total };
              over.tamper?.(wrote);
              return { id: "est-9", estimateNumber: "109", ...wrote };
            })(),
          },
        }) as never as { kind: "ok"; data: T };
      if (name === "estimateApprove") {
        if (over.approve === undefined || over.approve === "ok") status = "APPROVED";
        return answer(over.approve === "stays_draft" ? "ok" : over.approve, {
          estimateApprove: {
            didSucceed: true,
            inputErrors: null,
            estimate: { status, viewUrl: over.link === undefined ? LINK : over.link },
          },
        }) as never as { kind: "ok"; data: T };
      }
      if (name === "estimateMarkSent") {
        const how = marks.shift() ?? "ok";
        if (how === "ok") status = "SENT";
        return answer(how === "no" ? "ok" : how, {
          estimateMarkSent: { didSucceed: how !== "no", inputErrors: null },
        }) as never as { kind: "ok"; data: T };
      }
      return answer(over.remove, { estimateDelete: { didSucceed: true } }) as never as {
        kind: "ok";
        data: T;
      };
    },
    async readQuote(estimateId) {
      log.push(`read ${estimateId}`);
      if (over.onFile === "down") throw new Error("down");
      if (over.onFile === undefined)
        return over.linkOnRead === undefined
          ? null
          : { status, number: "109", totalCents: null, email: null, viewUrl: over.linkOnRead };
      return over.onFile;
    },
    async email(mail) {
      log.push(`email ${mail.estimateId} ${mail.to}`);
      mails.push(mail);
      return over.email ?? "sent";
    },
  };
}

async function ready(service = "Full Detail", email = EMAIL) {
  const store = tokens();
  const lines = buildDraftLines(service, "car", MAP);
  const token = await mintSendToken(store, "owner-1", await quoteHash(lines, email));
  return { store, ownerId: "owner-1", token, lines, email, customerName: "Maria Lopez", holds: [] };
}

afterEach(() => {
  delete process.env["SEND_ALLOWLIST"];
  noted.length = 0;
  activity.length = 0;
});

describe("sending a quote through Wave", () => {
  test("the whole path, in order: find the customer, write a draft with no deposit, then Wave emails it", async () => {
    const w = wave();
    const input = await ready();
    const out = await sendQuote({ ...input, ...LIVE, wave: w });
    expect(out).toEqual({ sent: true, estimateId: "est-9", number: "109", link: LINK });
    expect(w.log).toEqual([
      `find ${EMAIL}`,
      "estimateCreate",
      "estimateApprove",
      `email est-9 ${EMAIL}`,
      "estimateMarkSent",
    ]);
    const line = input.lines[0]!;
    expect(w.inputs[0]).toEqual({
      businessId: WAVE_BUSINESS_ID,
      customerId: "cust-1",
      status: "DRAFT",
      depositStatus: "DISABLED",
      estimateDate: "2026-12-20",
      dueDate: "2027-01-19",
      items: [
        {
          productId: line.productId,
          quantity: "1",
          unitPrice: (line.unitCents! / 100).toFixed(2),
          taxes: line.taxId ? [{ salesTaxId: STATE_TAX_ID }] : [],
        },
      ],
    });
    // The price is the price list's, to the cent.
    expect((w.inputs[0]!["items"] as { unitPrice: string }[])[0]!.unitPrice).toBe(
      Number(CATALOG_SNAPSHOT[ids[0]!]!.unitPrice.replace(/,/g, "")).toFixed(2),
    );
  });

  test("someone not in Wave is added first, with their name and address and nothing else", async () => {
    const w = wave({ customer: null });
    const out = await sendQuote({ ...(await ready()), ...LIVE, wave: w });
    expect(out.sent).toBe(true);
    expect(w.log).toEqual([
      `find ${EMAIL}`,
      "customerCreate",
      "estimateCreate",
      "estimateApprove",
      `email est-9 ${EMAIL}`,
      "estimateMarkSent",
    ]);
    expect(w.inputs[0]).toEqual({
      businessId: WAVE_BUSINESS_ID,
      name: "Maria Lopez",
      email: EMAIL,
    });
    expect(w.inputs[1]!["customerId"]).toBe("cust-new");
  });

  test("off, blocked or held back: Wave is not touched and the token is not used up", async () => {
    const w = wave();
    const input = await ready();
    for (const env of [
      { flag: undefined, host: "topeliteauto.com" },
      { flag: "true", host: "id-preview--x.lovable.app" },
      { flag: "true", host: "localhost" },
      { flag: "TRUE", host: "topeliteauto.com" },
    ])
      expect(await sendQuote({ ...input, ...env, wave: w })).toEqual({
        sent: false,
        reason: "disabled",
      });
    // A line with no price, and a line he typed himself: neither is from the price list.
    const unpriced = await ready("Ceramic Coating");
    expect(await sendQuote({ ...unpriced, ...LIVE, wave: w })).toEqual({
      sent: false,
      reason: "blocked",
      detail: "Every line needs a price.",
    });
    // A line with no price behind it at all never goes.
    const needed = {
      ...input,
      lines: input.lines.map((l) => ({ ...l, source: "needed" as const })),
    };
    expect(await sendQuote({ ...needed, ...LIVE, wave: w })).toEqual({
      sent: false,
      reason: "blocked",
    });
    // The yes was for the quote as shown: a line that says something else about itself voids it.
    const typed = { ...input, lines: input.lines.map((l) => ({ ...l, source: "owner" as const })) };
    expect(await sendQuote({ ...typed, ...LIVE, wave: w })).toEqual({
      sent: false,
      reason: "bad_token",
    });
    const noProduct = { ...input, lines: input.lines.map((l) => ({ ...l, productId: null })) };
    expect(await sendQuote({ ...noProduct, ...LIVE, wave: w })).toEqual({
      sent: false,
      reason: "blocked",
    });
    const otherTax = {
      ...input,
      lines: input.lines.map((l) => ({ ...l, taxId: "some-card-fee" })),
    };
    expect(await sendQuote({ ...otherTax, ...LIVE, wave: w })).toEqual({
      sent: false,
      reason: "blocked",
      detail: "A line has a tax other than State Tax.",
    });
    const held = {
      ...input,
      holds: [{ name: "Full Detail", matchWords: [], reason: "x", onHold: true, changedAt: "" }],
    };
    // The line's own name is the product's, so the hold is matched on it.
    const heldLines = { ...held, lines: held.lines.map((l) => ({ ...l, name: "Full Detail" })) };
    expect(await sendQuote({ ...heldLines, ...LIVE, wave: w })).toEqual({
      sent: false,
      reason: "blocked",
      detail: "Full Detail is on hold. x Take that line off, or switch it back on in Account.",
    });
    // The test list, with this address not on it.
    process.env["SEND_ALLOWLIST"] = "owner@example.com";
    expect(await sendQuote({ ...input, ...LIVE, wave: w })).toEqual({
      sent: false,
      reason: "held_back",
    });
    expect(noted).toHaveLength(1);
    expect(noted[0]).toMatchObject({
      p_kind: "quote",
      p_destination: EMAIL,
      p_reason: "not_listed",
    });
    expect(w.log).toEqual([]);
    expect(input.store.used.size).toBe(0);
  });

  test("a token is for one owner, one exact quote, once", async () => {
    const w = wave();
    const input = await ready();
    expect(await sendQuote({ ...input, ...LIVE, ownerId: "someone-else", wave: w })).toEqual({
      sent: false,
      reason: "bad_token",
    });
    expect(await sendQuote({ ...input, ...LIVE, email: "other@example.com", wave: w })).toEqual({
      sent: false,
      reason: "bad_token",
    });
    const dearer = {
      ...input,
      lines: input.lines.map((l) => ({ ...l, unitCents: (l.unitCents ?? 0) + 1 })),
    };
    expect(await sendQuote({ ...dearer, ...LIVE, wave: w })).toEqual({
      sent: false,
      reason: "bad_token",
    });
    expect(w.log).toEqual([]);
    expect((await sendQuote({ ...input, ...LIVE, wave: w })).sent).toBe(true);
    expect(await sendQuote({ ...input, ...LIVE, wave: wave() })).toEqual({
      sent: false,
      reason: "bad_token",
    });
  });

  test("an unclear answer is unsure, nothing further is tried, and he is told what may be left", async () => {
    const a = wave({ write: "unclear" });
    const first = await sendQuote({ ...(await ready()), ...LIVE, wave: a });
    expect(first).toMatchObject({ sent: false, reason: "unsure" });
    expect(JSON.stringify(first)).toContain("An unsent quote may be sitting in Wave");
    expect(a.log).toEqual([`find ${EMAIL}`, "estimateCreate"]);
    const b = wave({ email: "unclear" });
    const second = await sendQuote({ ...(await ready()), ...LIVE, wave: b });
    expect(second).toMatchObject({ sent: false, reason: "unsure" });
    expect(JSON.stringify(second)).toContain("may or may not have been emailed");
    // Not deleted: it may be in the customer's inbox.
    expect(b.log).toEqual([
      `find ${EMAIL}`,
      "estimateCreate",
      "estimateApprove",
      `email est-9 ${EMAIL}`,
    ]);
    const c = wave({ customer: null, create: "unclear" });
    const third = await sendQuote({ ...(await ready()), ...LIVE, wave: c });
    expect(third).toMatchObject({ sent: false, reason: "unsure" });
    expect(c.log).toEqual([`find ${EMAIL}`, "customerCreate"]);
  });

  test("written but not emailed: the unsent quote is taken out again, or he is told it is sitting there", async () => {
    const a = wave({ email: "failed" });
    expect(await sendQuote({ ...(await ready()), ...LIVE, wave: a })).toEqual({
      sent: false,
      reason: "failed",
      detail:
        "The email service would not take it, so it was not emailed. The unsent quote was taken out of Wave again.",
    });
    expect(a.log.at(-1)).toBe("estimateDelete");
    expect(a.inputs.at(-1)).toEqual({ estimateId: "est-9" });
    const b = wave({ email: "held_back", remove: "refused" });
    expect(await sendQuote({ ...(await ready()), ...LIVE, wave: b })).toEqual({
      sent: false,
      reason: "held_back",
      detail: "An unsent quote 109 is sitting in Wave. Delete it there.",
    });
  });

  test("a quote is never emailed while Wave still has it as a draft", async () => {
    // Approved first, then emailed: the fake refuses a draft the way Wave does.
    const a = wave();
    expect((await sendQuote({ ...(await ready()), ...LIVE, wave: a })).sent).toBe(true);
    expect(a.log.indexOf("estimateApprove")).toBeLessThan(a.log.indexOf(`email est-9 ${EMAIL}`));
    expect(a.inputs[a.log.indexOf("estimateApprove") - 1]).toEqual({ estimateId: "est-9" });
    // Not approved, for any reason: no email is tried and the quote comes out.
    for (const approve of ["refused", "unclear", "stays_draft"] as const) {
      const w = wave({ approve });
      expect(await sendQuote({ ...(await ready()), ...LIVE, wave: w })).toEqual({
        sent: false,
        reason: "failed",
        detail:
          "Wave would not take the quote out of draft, so it was not emailed. The unsent quote was taken out of Wave again.",
      });
      expect(w.log).toEqual([
        `find ${EMAIL}`,
        "estimateCreate",
        "estimateApprove",
        "estimateDelete",
      ]);
    }
    const stuck = wave({ approve: "refused", remove: "refused" });
    expect(await sendQuote({ ...(await ready()), ...LIVE, wave: stuck })).toMatchObject({
      reason: "failed",
      detail:
        "Wave would not take the quote out of draft, so it was not emailed. An unsent quote 109 is sitting in Wave. Delete it there.",
    });
  });

  test("a quote is dated the shop's day and stays valid 30 days unless the setting says otherwise", async () => {
    const dates = async (over: { now?: number; validDays?: string }) => {
      const w = wave();
      await sendQuote({ ...(await ready()), ...LIVE, ...over, wave: w });
      const made = w.inputs[w.log.indexOf("estimateCreate") - 1]!;
      return [made["estimateDate"], made["dueDate"]];
    };
    expect(await dates({})).toEqual(["2026-12-20", "2027-01-19"]);
    expect(await dates({ validDays: "14" })).toEqual(["2026-12-20", "2027-01-03"]);
    // Junk is not a number of days: back to 30, never zero.
    for (const validDays of ["0", "-5", "soon", "999", "1.5", ""])
      expect(await dates({ validDays })).toEqual(["2026-12-20", "2027-01-19"]);
    // 2am UTC on the 21st is still the 20th at the shop.
    expect(await dates({ now: Date.UTC(2026, 11, 21, 2) })).toEqual(["2026-12-20", "2027-01-19"]);
  });

  test("a discount goes to Wave as its own entry, named, and the yes covers it", async () => {
    const store = tokens();
    const lines = buildDraftLines("Full Detail", "car", MAP);
    const discount = { kind: "percent" as const, percent: 10 };
    const token = await mintSendToken(store, "owner-1", await quoteHash(lines, EMAIL, discount));
    const base = {
      store,
      ownerId: "owner-1",
      lines,
      email: EMAIL,
      customerName: "Maria Lopez",
      holds: [],
    };
    const w = wave();
    expect((await sendQuote({ ...base, token, discount, ...LIVE, wave: w })).sent).toBe(true);
    const made = w.inputs[w.log.indexOf("estimateCreate") - 1]!;
    expect(made["discounts"]).toEqual([
      { discountType: "PERCENTAGE", name: "Discount", percentage: "10" },
    ]);
    expect(made["depositStatus"]).toBe("DISABLED");
    // A fixed amount, in dollars.
    const fixed = { kind: "amount" as const, cents: 5000 };
    const t2 = await mintSendToken(store, "owner-1", await quoteHash(lines, EMAIL, fixed));
    const w2 = wave();
    expect((await sendQuote({ ...base, token: t2, discount: fixed, ...LIVE, wave: w2 })).sent).toBe(
      true,
    );
    expect(w2.inputs[w2.log.indexOf("estimateCreate") - 1]!["discounts"]).toEqual([
      { discountType: "FIXED", name: "Discount", amount: "50.00" },
    ]);
    // The yes was for the quote with that discount: without it, or with another, the token is no good.
    for (const other of [null, { kind: "percent" as const, percent: 15 }]) {
      const t3 = await mintSendToken(store, "owner-1", await quoteHash(lines, EMAIL, discount));
      const w3 = wave();
      expect(await sendQuote({ ...base, token: t3, discount: other, ...LIVE, wave: w3 })).toEqual({
        sent: false,
        reason: "bad_token",
      });
      expect(w3.log).toEqual([]);
    }
    // A discount bigger than the quote never reaches Wave.
    const tooMuch = { kind: "amount" as const, cents: 10_000_000 };
    const t4 = await mintSendToken(store, "owner-1", await quoteHash(lines, EMAIL, tooMuch));
    const w4 = wave();
    expect(await sendQuote({ ...base, token: t4, discount: tooMuch, ...LIVE, wave: w4 })).toEqual({
      sent: false,
      reason: "blocked",
      detail: "A discount of $100,000.00 is more than the $330.00 on the quote.",
    });
    expect(w4.log).toEqual([]);
  });

  test("a line at his own figure goes with the yes that showed it, still on a product from his list", async () => {
    const store = tokens();
    const lines = buildDraftLines("Full Detail", "car", MAP).map((l) => ({
      ...l,
      unitCents: 120000,
      source: "owner" as const,
    }));
    const token = await mintSendToken(store, "owner-1", await quoteHash(lines, EMAIL));
    const w = wave();
    const out = await sendQuote({
      store,
      ownerId: "owner-1",
      token,
      lines,
      email: EMAIL,
      customerName: "Maria Lopez",
      holds: [],
      ...LIVE,
      wave: w,
    });
    expect(out.sent).toBe(true);
    const item = (
      w.inputs[w.log.indexOf("estimateCreate") - 1]!["items"] as Record<string, unknown>[]
    )[0]!;
    expect(item).toMatchObject({ productId: lines[0]!.productId, unitPrice: "1200.00" });
    expect(item["taxes"]).toEqual(lines[0]!.taxId ? [{ salesTaxId: STATE_TAX_ID }] : []);
  });

  test("if Wave's total is not the total he was shown, to the cent, it is not emailed and comes out again", async () => {
    for (const total of ["351.87", null]) {
      const w = wave({ total });
      const out = await sendQuote({ ...(await ready()), ...LIVE, wave: w });
      expect(out).toMatchObject({ sent: false, reason: "failed" });
      expect(JSON.stringify(out)).toContain(
        "so it was not emailed. The unsent quote was taken out of Wave again.",
      );
      expect(w.log).toEqual([`find ${EMAIL}`, "estimateCreate", "estimateDelete"]);
    }
    // Wave writes thousands with a comma; that is still the same figure.
    const lines = buildDraftLines("Full Detail", "car", MAP).map((l) => ({
      ...l,
      unitCents: 500000,
    }));
    const store = tokens();
    const token = await mintSendToken(store, "owner-1", await quoteHash(lines, EMAIL));
    const w = wave();
    const out = await sendQuote({
      store,
      ownerId: "owner-1",
      token,
      lines,
      email: EMAIL,
      customerName: "Maria Lopez",
      holds: [],
      ...LIVE,
      wave: w,
    });
    expect(out.sent).toBe(true);
  });

  test("Wave refusing or unreadable changes nothing and is said plainly", async () => {
    const a = wave({ read: "down" });
    expect(await sendQuote({ ...(await ready()), ...LIVE, wave: a })).toEqual({
      sent: false,
      reason: "failed",
      detail: "Wave couldn't be read. Nothing was changed.",
    });
    const b = wave({ write: "refused" });
    expect(await sendQuote({ ...(await ready()), ...LIVE, wave: b })).toMatchObject({
      sent: false,
      reason: "failed",
    });
    expect(b.log).toEqual([`find ${EMAIL}`, "estimateCreate"]);
  });
});

describe("every line Wave wrote is checked against what he was shown, before anything is emailed", () => {
  /** Two taxed lines and 7.5% off: the quote of the live test, 20 Dec 2026 (Wave estimate 380). */
  const twoLines = () => {
    const [first] = buildDraftLines("Full Detail", "car", MAP);
    return [
      { ...first!, key: "l1", unitCents: 38000 },
      {
        ...first!,
        key: "l2",
        name: "Headlight Restoration",
        unitCents: 9999,
        source: "owner" as const,
      },
    ];
  };
  const OFF = { kind: "percent" as const, percent: 7.5 };
  const go = async (tamper?: (wrote: never) => void) => {
    const lines = twoLines();
    const store = tokens();
    const token = await mintSendToken(store, "owner-1", await quoteHash(lines, EMAIL, OFF));
    const w = wave(tamper ? { tamper: tamper as never } : {});
    const out = await sendQuote({
      store,
      ownerId: "owner-1",
      token,
      lines,
      discount: OFF,
      email: EMAIL,
      customerName: "Maria Lopez",
      holds: [],
      ...LIVE,
      wave: w,
    });
    return { out, w };
  };

  test("Wave's real figures for that quote agree with the app's on every line, to the cent", () => {
    expect(
      figureMismatch(twoLines(), OFF, {
        items: [
          {
            unitPrice: "380",
            product: { id: twoLines()[0]!.productId! },
            quantity: "1",
            subtotal: { value: "351.50" },
            total: { value: "374.79" },
            taxes: [
              { amount: { value: "23.29" }, salesTax: { id: STATE_TAX_ID, rate: "0.06625" } },
            ],
          },
          {
            unitPrice: "99.99",
            product: { id: twoLines()[1]!.productId! },
            quantity: "1",
            subtotal: { value: "92.49" },
            total: { value: "98.62" },
            taxes: [{ amount: { value: "6.13" }, salesTax: { id: STATE_TAX_ID, rate: "0.06625" } }],
          },
        ],
        subtotal: { value: "479.99" },
        discountTotal: { value: "36.00" },
        taxTotal: { value: "29.42" },
        total: { value: "473.41" },
      }),
    ).toBeNull();
  });

  test("it goes when every figure agrees", async () => {
    const { out, w } = await go();
    expect(out.sent).toBe(true);
    expect(w.log).toEqual([
      `find ${EMAIL}`,
      "estimateCreate",
      "estimateApprove",
      `email est-9 ${EMAIL}`,
      "estimateMarkSent",
    ]);
  });

  test("a cent of tax on the wrong line is caught even though every total still agrees", async () => {
    const { out, w } = await go(
      (e: { items: { total: { value: string }; taxes: { amount: { value: string } }[] }[] }) => {
        // One cent of tax moved from the second line to the first. Tax total and total are unchanged.
        e.items[0]!.taxes[0]!.amount.value = "23.30";
        e.items[0]!.total.value = "374.80";
        e.items[1]!.taxes[0]!.amount.value = "6.12";
        e.items[1]!.total.value = "98.61";
      },
    );
    expect(out).toMatchObject({ sent: false, reason: "failed" });
    expect(JSON.stringify(out)).toContain("Wave has the tax on the");
    expect(JSON.stringify(out)).toContain(
      "$23.30, not the $23.29 you were shown, so it was not emailed",
    );
    expect(JSON.stringify(out)).toContain("The unsent quote was taken out of Wave again.");
    // Written, compared, deleted. Never approved, never emailed.
    expect(w.log).toEqual([`find ${EMAIL}`, "estimateCreate", "estimateDelete"]);
  });

  type Wrote = {
    items: {
      product?: { id: string };
      quantity?: string;
      unitPrice: string;
      subtotal: { value: string };
      total: { value: string };
      taxes: { amount: { value: string }; salesTax: { id: string; rate?: string } }[];
    }[];
    discountTotal: { value: string };
    taxTotal: { value: string };
  };
  const wrongs: [string, (e: Wrote) => void, string][] = [
    ["a different product", (e) => (e.items[0]!.product = { id: "different" }), "a different item"],
    ["a different quantity", (e) => (e.items[0]!.quantity = "2"), "a different quantity"],
    [
      "a price on a line",
      (e) => (e.items[1]!.unitPrice = "120"),
      "the price on the Headlight Restoration line",
    ],
    [
      "a line after the discount",
      (e) => (e.items[0]!.subtotal.value = "351.49"),
      "after the discount",
    ],
    [
      "a line's total",
      (e) => (e.items[1]!.total.value = "98.63"),
      "the total of the Headlight Restoration line",
    ],
    ["the discount", (e) => (e.discountTotal.value = "35.99"), "the discount"],
    ["the tax", (e) => (e.taxTotal.value = "29.41"), "the tax"],
    [
      "a tax that is not State Tax",
      (e) => (e.items[0]!.taxes[0]!.salesTax.id = "card-fee"),
      "a tax other than State Tax",
    ],
    [
      "a second tax on a line",
      (e) => e.items[0]!.taxes.push({ amount: { value: "0.00" }, salesTax: { id: "amex" } }),
      "a tax other than State Tax",
    ],
    ["a line missing", (e) => e.items.pop(), "Wave wrote 1 line, not the 2 you were shown"],
    [
      "a figure Wave did not give",
      (e) => (e.items[0]!.subtotal = null as never),
      "nothing it would say",
    ],
  ];
  for (const [name, tamper, words] of wrongs)
    test(`${name}: not emailed, and the draft comes out again`, async () => {
      const { out, w } = await go(tamper as never);
      expect(out).toMatchObject({ sent: false, reason: "failed" });
      expect(JSON.stringify(out)).toContain(words);
      expect(w.log).toEqual([`find ${EMAIL}`, "estimateCreate", "estimateDelete"]);
    });
});

describe("a quote that takes the place of an earlier one", () => {
  const OLD = { id: "est-old", number: "380", sentOn: "Dec 20, 2026" };
  test("says so on the new quote, is bound into the yes, and never touches the earlier one", async () => {
    const lines = buildDraftLines("Full Detail", "car", MAP);
    const store = tokens();
    const token = await mintSendToken(store, "owner-1", await quoteHash(lines, EMAIL, null, OLD));
    const w = wave();
    const out = await sendQuote({
      store,
      ownerId: "owner-1",
      token,
      lines,
      replaces: OLD,
      email: EMAIL,
      customerName: "Maria Lopez",
      holds: [],
      ...LIVE,
      wave: w,
    });
    expect(out.sent).toBe(true);
    const written = w.inputs[w.log.indexOf("estimateCreate") - 1]!;
    expect(written["memo"]).toBe(
      "This quote replaces quote 380, sent Dec 20, 2026. Please go by this one and disregard quote 380.",
    );
    // One create, one approve, one email, all for the new quote. Nothing names the old one's id.
    expect(w.log).toEqual([
      `find ${EMAIL}`,
      "estimateCreate",
      "estimateApprove",
      `email est-9 ${EMAIL}`,
      "estimateMarkSent",
    ]);
    expect(JSON.stringify(w.inputs)).not.toContain("est-old");
  });
  test("a yes to an ordinary quote cannot send one that replaces another, or the other way round", async () => {
    const lines = buildDraftLines("Full Detail", "car", MAP);
    for (const [minted, sent] of [
      [null, OLD],
      [OLD, null],
      [OLD, { ...OLD, id: "est-other", number: "381" }],
    ] as const) {
      const store = tokens();
      const token = await mintSendToken(
        store,
        "owner-1",
        await quoteHash(lines, EMAIL, null, minted),
      );
      const w = wave();
      const out = await sendQuote({
        store,
        ownerId: "owner-1",
        token,
        lines,
        replaces: sent,
        email: EMAIL,
        customerName: "Maria Lopez",
        holds: [],
        ...LIVE,
        wave: w,
      });
      expect(out).toEqual({ sent: false, reason: "bad_token" });
      expect(w.log).toEqual([]);
    }
  });
  test("an ordinary quote carries no note and hashes as it always did", async () => {
    const lines = buildDraftLines("Full Detail", "car", MAP);
    expect(await quoteHash(lines, EMAIL)).toBe(await quoteHash(lines, EMAIL, null, null));
    const w = wave();
    await sendQuote({ ...(await ready()), ...LIVE, wave: w });
    expect("memo" in w.inputs[w.log.indexOf("estimateCreate") - 1]!).toBe(false);
  });
  test("the module still has exactly its four changes to Wave and no way to edit or delete a sent quote", () => {
    const src = readFileSync(
      join(import.meta.dir, "../src/server/owner/quote-send.server.ts"),
      "utf8",
    );
    expect(
      [...new Set([...src.matchAll(/\b(\w+)\(input:\$input\)/g)].map((m) => m[1]))].sort(),
    ).toEqual([
      "customerCreate",
      "estimateApprove",
      "estimateCreate",
      "estimateDelete",
      // Reaches nobody: it only tells Wave the quote went, after the app's own email.
      "estimateMarkSent",
    ]);
    expect(src).not.toMatch(/estimatePatch|estimateClone|estimateSend|AcceptanceCustomerEmail/);
  });
});

describe("a quote the customer already has, emailed once more", () => {
  const ID = "est-old";
  const onFile = {
    status: "SENT",
    number: "301",
    totalCents: 31988,
    email: EMAIL,
    viewUrl: LINK,
    customerName: "Maria Lopez",
    dueDate: "2027-01-30",
    items: [{ name: "Elite Full Detail (Sedan)", cents: 30000 }],
    discountCents: 0,
    taxCents: 1988,
  };
  const go = async (
    over: Parameters<typeof wave>[0] = {},
    change: Partial<{ totalCents: number; email: string; flag: string; host: string }> = {},
  ) => {
    const store = tokens();
    const token = await mintSendToken(store, "owner-1", await quoteAgainHash(ID, EMAIL, 31988));
    const w = wave({ onFile, ...over });
    const out = await sendQuoteAgain({
      store,
      ownerId: "owner-1",
      token,
      estimateId: ID,
      email: EMAIL,
      totalCents: 31988,
      flag: "true",
      host: "topeliteauto.com",
      ...change,
      wave: w,
    });
    return { out, w, store, token };
  };

  test("it is read first, then the one email goes, then only its sent time in Wave is moved to now", async () => {
    const { out, w } = await go();
    expect(out).toEqual({ sent: true, estimateId: ID, number: "301", link: LINK });
    expect(w.log).toEqual([`read ${ID}`, `email ${ID} ${EMAIL}`, "estimateMarkSent"]);
  });

  test("it goes only while Wave still has it saved, sent or seen", async () => {
    expect(AGAIN_STATUSES).toEqual(["APPROVED", "SENT", "VIEWED"]);
    for (const status of ["APPROVED", "SENT", "VIEWED"])
      expect((await go({ onFile: { ...onFile, status } })).out.sent).toBe(true);
    // A draft is the status Wave refuses to email; the rest are finished.
    for (const status of ["DRAFT", "ACCEPTED", "CONVERTED", "EXPIRED", "REJECTED", "DELETED"]) {
      const { out, w } = await go({ onFile: { ...onFile, status } });
      expect({ status, out }).toEqual({
        status,
        out: {
          sent: false,
          reason: "failed",
          detail: "Wave no longer has that quote as open, so it was not sent again.",
        },
      });
      expect(w.log).toEqual([`read ${ID}`]);
    }
  });

  test("a quote that has changed, gone, or can't be read is not sent", async () => {
    for (const over of [
      { onFile: { ...onFile, totalCents: 40000 } },
      { onFile: { ...onFile, email: "someone@else.com" } },
      { onFile: undefined },
      { onFile: "down" as const },
    ]) {
      const { out, w } = await go(over);
      expect(out).toMatchObject({ sent: false, reason: "failed" });
      expect(w.log).toEqual([`read ${ID}`]);
    }
  });

  test("the switch, the list and the single-use token come first", async () => {
    expect((await go({}, { flag: "false" })).out).toEqual({ sent: false, reason: "disabled" });
    expect((await go({}, { host: "preview.lovable.app" })).out).toEqual({
      sent: false,
      reason: "disabled",
    });
    process.env["SEND_ALLOWLIST"] = "someone@else.com";
    const held = await go();
    expect(held.out).toEqual({ sent: false, reason: "held_back" });
    expect(held.w.log).toEqual([]);
    delete process.env["SEND_ALLOWLIST"];
    // The yes was for that quote, to that address, at that total, once.
    const first = await go();
    const again = await sendQuoteAgain({
      store: first.store,
      ownerId: "owner-1",
      token: first.token,
      estimateId: ID,
      email: EMAIL,
      totalCents: 31988,
      flag: "true",
      host: "topeliteauto.com",
      wave: wave({ onFile }),
    });
    expect(again).toEqual({ sent: false, reason: "bad_token" });
    expect((await go({}, { totalCents: 99 })).out).toEqual({ sent: false, reason: "bad_token" });
  });

  test("an unclear answer is unsure and a refusal is failed: never said as sent, never tried twice", async () => {
    const unsure = await go({ email: "unclear" });
    expect(unsure.out).toMatchObject({ sent: false, reason: "unsure" });
    const failed = await go({ email: "failed" });
    expect(failed.out).toEqual({
      sent: false,
      reason: "failed",
      detail: "The email service would not take it.",
    });
    for (const { w } of [unsure, failed])
      expect(w.log.filter((l) => l.startsWith("email"))).toHaveLength(1);
  });

  test("this path's only change in Wave is the sent time, after the one email has gone", () => {
    const src = readFileSync(
      join(import.meta.dir, "../src/server/owner/quote-send.server.ts"),
      "utf8",
    );
    const fn = src.slice(
      src.indexOf("export async function sendQuoteAgain"),
      src.indexOf("/** The live link to Wave"),
    );
    expect(fn).not.toMatch(/wave\.change|mutation|findCustomer/);
    expect(fn.match(/wave\.email\(/g)?.length).toBe(1);
    // markSent is the one helper it may call, once, and only after the email went.
    expect(fn.match(/markSent\(/g)?.length).toBe(1);
    expect(fn.indexOf("wave.email(")).toBeLessThan(fn.indexOf("markSent("));
    const helper = src.slice(
      src.indexOf("async function markSent"),
      src.indexOf("export async function sendQuoteAgain"),
    );
    expect(helper.match(/mutation/g)?.length).toBe(1);
    expect(helper).toContain("estimateMarkSent");
    expect(fn.indexOf("quoteSendingEnabled(")).toBeLessThan(fn.indexOf("clearEmail("));
    expect(fn.indexOf("clearEmail(")).toBeLessThan(fn.indexOf("consumeSendToken("));
    expect(fn.indexOf("consumeSendToken(")).toBeLessThan(fn.indexOf("wave.readQuote("));
    expect(fn.indexOf("wave.readQuote(")).toBeLessThan(fn.indexOf("wave.email("));
  });
});

describe("an assistant text leaves through the gate, or not at all", () => {
  const realFetch = globalThis.fetch;
  const net = (status = 200) => {
    const calls: { url: string; body: unknown }[] = [];
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response("{}", { status });
    }) as unknown as typeof fetch;
    return calls;
  };
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const admin = {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        activity.push({ table, ...row });
        return { error: null };
      },
    }),
  };
  const env = (over: Partial<Parameters<typeof liveSends>[0]> = {}) =>
    liveSends({
      ownerId: "owner-1",
      token: () => "dash-token",
      repliesFlag: "true",
      quotesFlag: "true",
      host: "topeliteauto.com",
      admin,
      ...over,
    });
  const M = { contactId: "ct-1", phone: "(908) 555-0101", name: "Maria Lopez", body: "Hello." };

  test("off everywhere but the live site with the switch on: no request is made", async () => {
    const calls = net();
    for (const over of [
      { repliesFlag: undefined },
      { host: "id-preview--x.lovable.app" },
      { host: "localhost" },
      { host: null },
    ])
      expect(await env(over).text(M)).toEqual({
        state: "off",
        why: "texting from here is switched off",
      });
    expect(calls).toEqual([]);
    expect(activity).toEqual([]);
  });

  test("on the live site it is one request to the contact, and it goes in his sent record", async () => {
    const calls = net();
    expect(await env().text(M)).toEqual({ state: "sent" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("/conversations/messages");
    expect(calls[0]!.body).toEqual({ type: "SMS", contactId: "ct-1", message: "Hello." });
    expect(activity).toEqual([
      {
        table: "owner_sent_activity",
        owner_id: "owner-1",
        kind: "reply",
        recipient_name: "Maria Lopez",
        recipient_detail: "(908) 555-0101",
        body: "Hello.",
      },
    ]);
  });

  test("with the test list on, a number not on it is held back: no request, a refusal recorded, and never said as sent", async () => {
    const calls = net();
    process.env["SEND_ALLOWLIST"] = "+1 908 555 0999";
    const out = await env().text(M);
    expect(out.state).toBe("held");
    expect(calls).toEqual([]);
    expect(activity).toEqual([]);
    expect(noted[0]).toMatchObject({ p_kind: "assistant_text", p_reason: "not_listed" });
    // On the list, it goes, and the number was not looked up: the one request is the text itself.
    process.env["SEND_ALLOWLIST"] = "9085550101";
    expect(await env().text(M)).toEqual({ state: "sent" });
    expect(calls).toHaveLength(1);
  });

  test("a refusal by the message service, or no connection, is failed and not recorded as sent", async () => {
    net(422);
    expect((await env().text(M)).state).toBe("failed");
    expect((await env({ token: () => undefined }).text(M)).state).toBe("failed");
    expect(activity).toEqual([]);
    globalThis.fetch = (async () => {
      throw new Error("timeout");
    }) as unknown as typeof fetch;
    expect((await env().text(M)).state).toBe("unsure");
  });
});

// Until 1 Jan 2027 Wave emailed the quote, and the button in Wave's email went
// through a tracking redirect that failed: a blank page for every customer.
// The app now sends its own email with Wave's link exactly as Wave gives it.
describe("the app emails the quote itself, with Wave's own link and nothing around it", () => {
  const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  const urls = (text: string) => text.match(/https?:\/\/\S+/g) ?? [];

  test("one yes, one email: the link is Wave's, byte for byte, as a plain link, and Wave is then marked as sent", async () => {
    const w = wave();
    const input = await ready();
    const out = await sendQuote({ ...input, ...LIVE, wave: w, size: "suv", now: NOW });
    expect(out).toEqual({ sent: true, estimateId: "est-9", number: "109", link: LINK });
    expect(w.mails).toHaveLength(1);
    const mail = w.mails[0]!;
    expect(mail.to).toBe(EMAIL);
    // The only link in the email is the one Wave returned, unchanged.
    expect(hrefs(mail.html)).toEqual([LINK]);
    expect(urls(mail.text)).toEqual([LINK]);
    // Nothing that tracks, redirects or shortens, and nothing added to the address.
    expect(mail.html + mail.text).not.toMatch(
      /pstmrk|track\.|click\.|redirect|utm_|bit\.ly|link\.waveapps/i,
    );
    expect(mail.html).toContain(`<a href="${LINK}"`);
    // What it says: the amount, what it covers, the size he gave, how long it is good for.
    const line = input.lines[0]!;
    expect(mail.text).toContain(line.name);
    expect(mail.text).toContain("Total: $");
    expect(mail.text).toContain("for your SUV");
    expect(mail.text).toMatch(/good until [A-Z][a-z]+ \d{1,2}, 20\d\d\./);
    expect(mail.text).toContain("Hi Maria,");
    // Then Wave is told, so the quote shows as sent there and to every reader.
    const mark = w.inputs.at(-1)!;
    expect(mark).toEqual({
      estimateId: "est-9",
      sendMethod: "SHARED_LINK",
      sentAt: new Date(NOW).toISOString(),
    });
    expect(w.log.filter((l) => l.startsWith("email "))).toHaveLength(1);
    expect(w.log.indexOf("estimateMarkSent")).toBeGreaterThan(
      w.log.indexOf(`email est-9 ${EMAIL}`),
    );
  });

  test("no size given: the email says nothing about the vehicle at all", async () => {
    const w = wave();
    await sendQuote({ ...(await ready()), ...LIVE, wave: w });
    expect(w.mails[0]!.text).toContain("Here is your quote from Top Elite Auto Detailing.");
    expect(w.mails[0]!.text).not.toMatch(/for your|vehicle|\bcar\b|SUV|truck/);
  });

  for (const [why, link] of [
    ["no link", null],
    ["an empty link", ""],
    ["another site", "https://attacker.example/a/estimates/x/public/y/z"],
    ["a look-alike host", "https://next.waveapps.com.evil.example/a/estimates/x/public/y/z"],
    ["http", LINK.replace("https:", "http:")],
    ["a username in it", LINK.replace("https://", "https://me@")],
    ["a wrapped link", `https://track.pstmrk.it/3s/${encodeURIComponent(LINK)}`],
    ["not a quote's page", "https://next.waveapps.com/login"],
  ] as const)
    test(`${why}: nothing is emailed, he is told Wave gave no link, and the quote stays in Wave`, async () => {
      const w = wave({ link, linkOnRead: link });
      const out = await sendQuote({ ...(await ready()), ...LIVE, wave: w });
      expect(out).toEqual({
        sent: false,
        reason: "failed",
        detail:
          "Wave gave no link for quote 109, so nothing was emailed. The quote is saved in Wave.",
      });
      expect(w.mails).toEqual([]);
      // It is read once more before giving up, and it is not deleted or marked.
      expect(w.log).toEqual([`find ${EMAIL}`, "estimateCreate", "estimateApprove", "read est-9"]);
    });

  test("a link missing from the approval is read once more, and a good one then goes", async () => {
    const w = wave({ link: null, linkOnRead: LINK });
    const out = await sendQuote({ ...(await ready()), ...LIVE, wave: w });
    expect(out).toMatchObject({ sent: true, link: LINK });
    expect(w.mails).toHaveLength(1);
  });

  test("Wave will not be marked: the one email has still gone, it is said as sent, and he is told to mark it", async () => {
    const w = wave({ mark: ["refused", "no"] });
    const out = await sendQuote({ ...(await ready()), ...LIVE, wave: w });
    expect(out).toEqual({
      sent: true,
      estimateId: "est-9",
      number: "109",
      link: LINK,
      note: "It was emailed, but Wave still shows it as saved. Mark it as sent in Wave.",
    });
    expect(w.mails).toHaveLength(1);
    // Two tries at marking, the second by the plainer method, and never a second email.
    expect(w.log.filter((l) => l === "estimateMarkSent")).toHaveLength(2);
    expect(w.inputs.at(-1)).toMatchObject({ sendMethod: "MARKED_SENT" });
    const second = wave({ mark: ["unclear"] });
    expect(await sendQuote({ ...(await ready()), ...LIVE, wave: second })).not.toHaveProperty(
      "note",
    );
  });

  test("emailing it again: one email with the same link, then Wave's sent time moves to now so the gone-quiet clock starts over", async () => {
    const store = tokens();
    const w = wave({
      onFile: {
        status: "VIEWED",
        number: "301",
        totalCents: 31988,
        email: EMAIL,
        viewUrl: LINK,
        customerName: "Maria Lopez",
        dueDate: "2027-01-30",
        items: [{ name: "Elite Full Detail (Sedan)", cents: 30000 }],
        discountCents: 0,
        taxCents: 1988,
      },
    });
    const token = await mintSendToken(
      store,
      "owner-1",
      await quoteAgainHash("est-old", EMAIL, 31988),
    );
    const out = await sendQuoteAgain({
      store,
      ownerId: "owner-1",
      token,
      estimateId: "est-old",
      email: EMAIL,
      totalCents: 31988,
      ...LIVE,
      wave: w,
      now: Date.parse("2027-01-20T15:00:00.000Z"),
    });
    expect(out).toEqual({ sent: true, estimateId: "est-old", number: "301", link: LINK });
    // One email, and after it one call that reaches nobody: the time it was sent, now.
    expect(w.log).toEqual(["read est-old", `email est-old ${EMAIL}`, "estimateMarkSent"]);
    expect(w.mails).toHaveLength(1);
    expect(w.inputs.at(-1)).toEqual({
      estimateId: "est-old",
      sendMethod: "SHARED_LINK",
      sentAt: "2027-01-20T15:00:00.000Z",
    });
    const mail = w.mails[0]!;
    expect(hrefs(mail.html)).toEqual([LINK]);
    expect(mail.text).toContain("Elite Full Detail (Sedan): $300.00");
    expect(mail.text).toContain("Total: $319.88");
    expect(mail.text).toContain("good until January 30, 2027.");
  });

  test("emailing it again when Wave will not move the time: it has still gone, once, and he is told the clock did not move", async () => {
    const store = tokens();
    const w = wave({
      mark: ["refused", "no"],
      onFile: {
        status: "SENT",
        number: "301",
        totalCents: 31988,
        email: EMAIL,
        viewUrl: LINK,
        customerName: "Maria Lopez",
        dueDate: "2027-01-30",
        items: [{ name: "Elite Full Detail (Sedan)", cents: 30000 }],
        discountCents: 0,
        taxCents: 1988,
      },
    });
    const token = await mintSendToken(
      store,
      "owner-1",
      await quoteAgainHash("est-old", EMAIL, 31988),
    );
    const out = await sendQuoteAgain({
      store,
      ownerId: "owner-1",
      token,
      estimateId: "est-old",
      email: EMAIL,
      totalCents: 31988,
      ...LIVE,
      wave: w,
    });
    expect(out).toEqual({
      sent: true,
      estimateId: "est-old",
      number: "301",
      link: LINK,
      note: AGAIN_NOT_MARKED,
    });
    expect(w.mails).toHaveLength(1);
  });

  test("an email that did not go again moves nothing in Wave", async () => {
    for (const email of ["failed", "unclear", "held_back"] as const) {
      const store = tokens();
      const w = wave({
        email,
        onFile: {
          status: "SENT",
          number: "301",
          totalCents: 31988,
          email: EMAIL,
          viewUrl: LINK,
          customerName: "Maria Lopez",
          dueDate: "2027-01-30",
          items: [{ name: "Elite Full Detail (Sedan)", cents: 30000 }],
          discountCents: 0,
          taxCents: 1988,
        },
      });
      const token = await mintSendToken(
        store,
        "owner-1",
        await quoteAgainHash("est-old", EMAIL, 31988),
      );
      const out = await sendQuoteAgain({
        store,
        ownerId: "owner-1",
        token,
        estimateId: "est-old",
        email: EMAIL,
        totalCents: 31988,
        ...LIVE,
        wave: w,
      });
      expect(out.sent).toBe(false);
      expect(w.log).not.toContain("estimateMarkSent");
    }
  });

  test("emailing it again with no usable link in Wave: nothing goes", async () => {
    const store = tokens();
    const w = wave({
      onFile: { status: "SENT", number: "301", totalCents: 31988, email: EMAIL, viewUrl: null },
    });
    const token = await mintSendToken(
      store,
      "owner-1",
      await quoteAgainHash("est-old", EMAIL, 31988),
    );
    const out = await sendQuoteAgain({
      store,
      ownerId: "owner-1",
      token,
      estimateId: "est-old",
      email: EMAIL,
      totalCents: 31988,
      ...LIVE,
      wave: w,
    });
    expect(out).toEqual({
      sent: false,
      reason: "failed",
      detail:
        "Wave gave no link for quote 301, so nothing was emailed. The quote is saved in Wave.",
    });
    expect(w.mails).toEqual([]);
  });

  test("nothing under src can make Wave email anybody", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? walk(join(dir, e.name))
          : /\.(ts|tsx)$/.test(e.name)
            ? [join(dir, e.name)]
            : [],
      );
    const naming = walk(join(import.meta.dir, "../src")).filter((f) =>
      /estimateSend\b|invoiceSend\b|ReceiptSend|AcceptanceCustomerEmail|sendWaveEstimate/.test(
        readFileSync(f, "utf8"),
      ),
    );
    expect(naming).toEqual([]);
  });
});
