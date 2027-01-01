// Phase D: the owner runs his quoting by talking. Several lines on one quote,
// money off when he asks, a price of his own when he states one, a sent quote
// emailed once more, and the check-in finding a customer who has no number in
// Wave. Everything here is offline: nothing reaches Wave or a customer.
//
// The rule these tests hold hardest: a figure on a quote is his price list's
// or his own words. The model can never supply one, and one of his own is
// always read back to him as his before he says yes.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  AGAIN_SAME,
  FIGURE_NOT_HIS,
  NOT_READ_BACK,
  OWN_DISCOUNT,
  OWN_FIGURE,
  QUOTE_GOES,
  QUOTE_VIEW,
  quoteViewPath,
  saidAmounts,
  saidPercents,
  statedProblem,
  type Stated,
} from "../src/lib/assistant/contract";
import {
  STATE_TAX_ID,
  chaseMessage,
  quoteHash,
  type CatalogProduct,
  type QuoteLine,
  type SentQuote,
} from "../src/lib/owner/quotes";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import { TOOLS, type ConfirmTool } from "../src/server/assistant/registry.server";
import type { AssistantReads } from "../src/server/assistant/reads.server";
import { wentOut } from "../src/server/assistant/tools/send.server";
import {
  MAP,
  NOW,
  ask,
  call,
  fakeReads,
  fakeSends,
  memory,
  say,
  scripted as script,
} from "./assistant-kit";

const scripted = (...steps: Parameters<typeof script>) => script(...steps, say(""));
const ROOT = join(import.meta.dir, "..");

const product = (id: string, name: string, unitPrice: string, taxed = true): CatalogProduct => ({
  id,
  name,
  unitPrice,
  taxed,
});
/** His price list for these tests: the kept sample plus a few items found by name. */
const LIST: Record<string, CatalogProduct> = {
  ...CATALOG_SNAPSHOT,
  "p-cer": product("p-cer", "Ceramic Coating", "950"),
  "p-head": product("p-head", "Headlight Restoration", "120"),
  "p-tint1": product("p-tint1", "Window Tint (standard)", "300"),
  "p-tint2": product("p-tint2", "Window Tint (ceramic)", "500"),
  "p-mud": product("p-mud", "Mud Flap installation", "0"),
  "p-dent": product("p-dent", "Paintless Dent Removal (PDR)", "300"),
};
const reads = (over: Partial<AssistantReads> = {}) =>
  fakeReads({ priceList: async () => LIST, ...over });
const FULL = { service: "Full Detail", price: null, use: null };
const CERAMIC = { service: "Ceramic Coating", price: "1200", use: "his" };
const quoteCall = (over: Record<string, unknown> = {}) =>
  call("send_quote", {
    name: "Maria Lopez",
    email: null,
    size: "xl",
    lines: [FULL, CERAMIC],
    discount: { kind: "percent", value: "10" },
    ...over,
  });
const SAID =
  "send Maria a quote for a full detail and a ceramic coating on the Tahoe, ceramic at $1,200, my price, and take 10% off";

describe("one quote, several lines, a discount, and a price of his own", () => {
  test("he is shown every line, where his own figure came from, the discount, the tax and the total, before anything goes", async () => {
    const store = memory();
    const sends = fakeSends();
    const r = await ask(SAID, { model: scripted(quoteCall()).model, store, sends, reads: reads() });
    expect(r.asked).toBe(true);
    expect(sends.log).toEqual([]);
    expect(r.text).toBe(
      [
        "Got it. Quote for Maria Lopez, to maria@example.com (Large SUV or truck):",
        "Elite Full Detail (3 Row SUVs): $430.00",
        `Ceramic Coating: $1,200.00 — ${OWN_FIGURE}. Your price list says $950.00.`,
        `Discount, 10%: -$163.00 — ${OWN_DISCOUNT}.`,
        "State tax: $97.19",
        "Total: $1,564.19",
        "No deposit is asked for.",
        "",
        // Where he can look at it laid out. It names the question, and nothing in Wave.
        `${QUOTE_VIEW} ${quoteViewPath(store.questions[0]!.id)}`,
        "",
        QUOTE_GOES,
        "",
        "Reply yes and it goes to their email. Reply no and nothing happens.",
      ].join("\n"),
    );
  });

  test("his yes sends one document with both lines and the discount, and the record keeps each line's source", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads() };
    const first = await ask(SAID, { ...deps, model: scripted(quoteCall()).model });
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    const xl = MAP.find((m) => m.service === "Full Detail" && m.size === "xl")!.wave_product_id;
    expect(sends.log).toEqual([
      `quote maria@example.com ${xl}:43000:${STATE_TAX_ID},p-cer:120000:${STATE_TAX_ID} less 10%`,
    ]);
    expect(r.text).toBe("Sent Maria Lopez the quote (107) for $1,564.19, to maria@example.com.");
    expect(store.sends).toHaveLength(1);
    expect(store.sends[0]).toMatchObject({
      kind: "quote",
      basis: "owner_sent_quote",
      outcome: "sent",
      detail: {
        lines: [
          { name: "Elite Full Detail (3 Row SUVs)", unitCents: 43000, source: "catalog" },
          { name: "Ceramic Coating", unitCents: 120000, source: "owner", listCents: 95000 },
        ],
        discount: { kind: "percent", percent: 10 },
        totalCents: 156419,
      },
    });
    expect(store.sends[0]?.body).toContain(OWN_FIGURE);
  });

  test("a fixed amount off is its own line too", async () => {
    const r = await ask("quote Maria a full detail, xl, and take $50 off", {
      model: scripted(quoteCall({ lines: [FULL], discount: { kind: "amount", value: "50" } }))
        .model,
      store: memory(),
      reads: reads(),
    });
    expect(r.asked).toBe(true);
    expect(r.text).toContain(`Discount: -$50.00 — ${OWN_DISCOUNT}.`);
    expect(r.text).toContain("State tax: $25.18");
    expect(r.text).toContain("Total: $405.18");
  });

  test("an item on his list is found by its name, and one with no size needs none", async () => {
    const r = await ask("quote Maria a headlight restoration", {
      model: scripted(
        quoteCall({
          size: null,
          lines: [{ service: "headlight restoration", price: null, use: null }],
          discount: null,
        }),
      ).model,
      store: memory(),
      reads: reads(),
    });
    expect(r.asked).toBe(true);
    expect(r.text).toContain("Got it. Quote for Maria Lopez, to maria@example.com:");
    expect(r.text).toContain("Headlight Restoration: $120.00");
    expect(r.text).not.toContain(OWN_FIGURE);
  });

  test("the token covers the whole document: changing any line, its source or the discount makes a different quote", async () => {
    const a: QuoteLine = {
      key: "l1",
      productId: "p1",
      name: "A",
      quantity: 1,
      unitCents: 10000,
      source: "catalog",
      taxId: STATE_TAX_ID,
    };
    const b: QuoteLine = { ...a, key: "l2", productId: "p2", name: "B", unitCents: 5000 };
    const base = await quoteHash([a, b], "m@example.com", { kind: "percent", percent: 10 });
    const others = await Promise.all([
      quoteHash([a], "m@example.com", { kind: "percent", percent: 10 }),
      quoteHash([a, { ...b, unitCents: 5001 }], "m@example.com", { kind: "percent", percent: 10 }),
      quoteHash([a, { ...b, source: "owner" }], "m@example.com", { kind: "percent", percent: 10 }),
      quoteHash([b, a], "m@example.com", { kind: "percent", percent: 10 }),
      quoteHash([a, b], "m@example.com", { kind: "percent", percent: 11 }),
      quoteHash([a, b], "m@example.com", { kind: "amount", cents: 10 }),
      quoteHash([a, b], "m@example.com", null),
      quoteHash([a, b], "n@example.com", { kind: "percent", percent: 10 }),
    ]);
    expect(new Set([base, ...others]).size).toBe(9);
  });

  test("if a list price changes between the question and his yes, the old question is void and nothing goes", async () => {
    const store = memory();
    const sends = fakeSends();
    const first = await ask(SAID, {
      model: scripted(quoteCall()).model,
      store,
      sends,
      reads: reads(),
    });
    const dearer = { ...LIST, "p-cer": product("p-cer", "Ceramic Coating", "975") };
    const r = await ask(
      "yes",
      { model: scripted().model, store, sends, reads: reads({ priceList: async () => dearer }) },
      first.conversationId,
    );
    expect(sends.log).toEqual([]);
    expect(r.text).toContain("It has changed since you were asked. Ask again.");
  });
});

describe("a price is his price list's or his own words, never the model's", () => {
  const refused = async (said: string, step = quoteCall(), history: string[] = []) => {
    const store = memory();
    const sends = fakeSends();
    let conversationId: string | null = null;
    for (const earlier of history) {
      const r = await ask(
        earlier,
        { model: script(say("Which size is it?")).model, store, sends, reads: reads() },
        conversationId,
      );
      conversationId = r.conversationId;
    }
    const r = await ask(
      said,
      { model: scripted(step).model, store, sends, reads: reads() },
      conversationId,
    );
    return { r, store, sends };
  };

  test("a price the model put in, that he never said, is not put forward", async () => {
    const { r, store, sends } = await refused(
      "send Maria a quote for a full detail and a ceramic coating, xl, 10% off",
    );
    expect(r.asked).toBe(false);
    expect(r.text).toBe(FIGURE_NOT_HIS);
    expect(store.questions).toEqual([]);
    expect(sends.log).toEqual([]);
    expect(store.calls.at(-1)).toMatchObject({ tool: "reply_check", outcome: "refused" });
    expect(store.calls.at(-1)?.error).toContain("neither his price list nor in his own words");
  });

  test("a rounded figure is not his figure", async () => {
    const { r } = await refused(SAID.replace("$1,200", "$1,195"));
    expect(r.asked).toBe(false);
    expect(r.text).toBe(FIGURE_NOT_HIS);
  });

  test("a discount he did not ask for is not put forward, and neither is a different one", async () => {
    for (const said of [
      "send Maria a quote, full detail and ceramic at $1,200 my price, xl",
      "send Maria a quote, full detail and ceramic at $1,200 my price, xl, 5% off",
    ]) {
      const { r, store } = await refused(said);
      expect({ said, asked: r.asked, text: r.text }).toEqual({
        said,
        asked: false,
        text: FIGURE_NOT_HIS,
      });
      expect(store.questions).toEqual([]);
    }
  });

  test("a figure is not carried over from an earlier quote: after a question, he has to say it again", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads() };
    const first = await ask(SAID, { ...deps, model: scripted(quoteCall()).model });
    // He turns the first one down, so nothing has gone and this is not a repeat of a sent quote.
    await ask("no", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toHaveLength(0);
    const again = await ask(
      "now send Maria the same thing again with the same ceramic price and discount",
      { ...deps, model: scripted(quoteCall()).model },
      first.conversationId,
    );
    expect(again.asked).toBe(false);
    expect(again.text).toBe(FIGURE_NOT_HIS);
    expect(sends.log).toHaveLength(0);
  });

  test("his figure still counts when he answers a plain question in between, such as the size", async () => {
    const { r } = await refused("xl", quoteCall(), [SAID]);
    expect(r.asked).toBe(true);
    expect(r.text).toContain(`Ceramic Coating: $1,200.00 — ${OWN_FIGURE}.`);
  });

  test("what counts as said: plain numbers, with or without the sign; a percentage is not an amount", () => {
    expect(saidAmounts("ceramic at 1200 and $1,150.50 for the rest")).toEqual([120000, 115050]);
    expect(saidAmounts("take 10% off")).toEqual([]);
    expect(saidPercents("take 10% off, or 12.5 percent")).toEqual([10, 12.5]);
    expect(saidPercents("at $10")).toEqual([]);
  });
});

describe("his own figure is always read back as his", () => {
  const line = "Send this quote to Maria:\nCeramic Coating: $1,200.00\nTotal: $1,279.50";
  const plan = { lines: [{ source: "owner", unitCents: 120000 }], discount: null };
  const readBack = `Ceramic Coating: $1,200.00 — ${OWN_FIGURE}.`;
  const price: Stated = { what: "price", cents: 120000, percent: null, readBack };
  const his = ["ceramic at $1,200"];

  test("each way of not reading it back is caught", () => {
    const shown = `Send this quote to Maria:\n${readBack}\nTotal: $1,279.50`;
    expect(statedProblem({ line: shown, plan, stated: [price] }, his)).toBeNull();
    // An own-figure line that nothing declares.
    expect(statedProblem({ line: shown, plan }, his)).toBe("not_read_back");
    // Declared, but the question does not carry the line.
    expect(statedProblem({ line, plan, stated: [price] }, his)).toBe("not_read_back");
    // The line is there but does not say it is his.
    const quiet = "Ceramic Coating: $1,200.00";
    expect(
      statedProblem({ line: `x\n${quiet}`, plan, stated: [{ ...price, readBack: quiet }] }, his),
    ).toBe("not_read_back");
    // The line says it is his but shows another figure.
    const other = `Ceramic Coating: $950.00 — ${OWN_FIGURE}.`;
    expect(
      statedProblem({ line: `x\n${other}`, plan, stated: [{ ...price, readBack: other }] }, his),
    ).toBe("not_read_back");
    // A discount nobody declared.
    expect(
      statedProblem(
        {
          line: shown,
          plan: { ...plan, discount: { kind: "percent", percent: 10 } },
          stated: [price],
        },
        his,
      ),
    ).toBe("not_read_back");
    // A line that says it came from nowhere at all.
    expect(
      statedProblem({ line: shown, plan: { lines: [{ source: "needed", unitCents: 5 }] } }, his),
    ).toBe("not_read_back");
    // Read back properly, but he never said it.
    expect(statedProblem({ line: shown, plan, stated: [price] }, ["ceramic please"])).toBe(
      "not_his",
    );
  });

  test("a tool that put his figure on a quote without saying so is stopped before he is asked", async () => {
    const sloppy: ConfirmTool<Record<string, never>, typeof plan> = {
      name: "send_quote",
      description: "A quote tool that forgets to read his figure back.",
      permission: "confirm",
      footer: QUOTE_GOES,
      schema: z.object({}),
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
      preview: async () => ({ line, plan }),
      execute: async () => "Sent.",
    };
    const store = memory();
    const sends = fakeSends();
    const r = await ask("quote Maria ceramic at $1,200", {
      model: scripted(call("send_quote", {})).model,
      store,
      sends,
      tools: [sloppy],
    });
    expect(r.asked).toBe(false);
    expect(r.text).toBe(NOT_READ_BACK);
    expect(store.questions).toEqual([]);
    expect(store.calls.at(-1)?.error).toContain("did not read back");
  });

  test("the check runs before the question is recorded, on everything held", () => {
    const brain = readFileSync(join(ROOT, "src/server/assistant/brain.server.ts"), "utf8");
    const check = brain.indexOf("held.map((h) => statedProblem(h, ownerSaid))");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(brain.indexOf("await store.ask("));
    expect(brain.match(/store\.ask\(/g)?.length).toBe(1);
    // His words are only what he wrote: the model's messages are never added to them.
    expect(brain).toMatch(/if \(m\.role === "owner"\) ownerSaid\.push\(m\.body\);/);
    expect(brain.match(/ownerSaid\.push\(/g)?.length).toBe(1);
  });

  test("the quote tool builds every own-figure line and discount through the read-back, and nowhere else", () => {
    const tool = readFileSync(join(ROOT, "src/server/assistant/tools/send.server.ts"), "utf8");
    expect(tool.match(/OWN_FIGURE/g)?.length).toBe(2);
    expect(tool.match(/OWN_DISCOUNT/g)?.length).toBe(2);
    expect(tool).toMatch(/stated\.push\(\{ what: "price", cents: line\.unitCents/);
    // A price is only ever taken from his price list or from the price he gave for that line.
    expect(tool.match(/statedCents\(/g)?.length).toBe(3);
    expect(tool).not.toMatch(/guessSize|CATALOG_SNAPSHOT|Math\.round\(.*price/);
  });
});

describe("his price list is never replaced without him choosing", () => {
  const one = async (lines: unknown[], said = "quote Maria ceramic at $1,200, xl") => {
    const store = memory();
    const sends = fakeSends();
    const r = await ask(said, {
      model: scripted(quoteCall({ lines, discount: null }), say("Which one?")).model,
      store,
      sends,
      reads: reads(),
    });
    return { r, store, sends };
  };

  test("his figure and a different list price: both are said and he is asked which, with no question to say yes to", async () => {
    const { r, store } = await one([{ service: "Ceramic Coating", price: "1200", use: null }]);
    expect(r.asked).toBe(false);
    expect(store.questions).toEqual([]);
    expect(store.calls[0]?.error).toBe(
      "Ceramic Coating is $950.00 on his price list and he said $1,200.00. Ask him which one goes on the quote. Nothing was sent.",
    );
  });

  test("once he chooses, the question still shows both figures", async () => {
    const mine = await one([{ service: "Ceramic Coating", price: "1200", use: "his" }]);
    expect(mine.r.asked).toBe(true);
    expect(mine.r.text).toContain(
      `Ceramic Coating: $1,200.00 — ${OWN_FIGURE}. Your price list says $950.00.`,
    );
    const listed = await one([{ service: "Ceramic Coating", price: "1200", use: "list" }]);
    expect(listed.r.asked).toBe(true);
    expect(listed.r.text).toContain("Ceramic Coating: $950.00");
    expect(listed.r.text).not.toContain("$1,200.00");
  });

  test("a service with no set price for that size offers the list price and never fills it in", async () => {
    const { r, store } = await one(
      [{ service: "Ceramic Coating", price: null, use: null }],
      "quote Maria a ceramic coating, xl",
    );
    expect(r.asked).toBe(false);
    expect(store.calls[0]?.error).toContain("has no set price for that size of vehicle");
    expect(store.calls[0]?.error).toContain("His price list has it at $950.00");
  });

  test("an item on his list with no price needs his figure, and then it is read back as his", async () => {
    const none = await one([{ service: "Mud Flap installation", price: null, use: null }]);
    expect(none.store.calls[0]?.error).toContain("Ask him what to charge for it");
    const his = await one(
      [{ service: "Mud Flap installation", price: "45", use: null }],
      "quote Maria mud flaps fitted, $45",
    );
    expect(his.r.asked).toBe(true);
    expect(his.r.text).toContain(`Mud Flap installation: $45.00 — ${OWN_FIGURE}.`);
    expect(his.r.text).not.toContain("Your price list says");
  });

  test("more than one item by that name, or none, is never guessed at", async () => {
    const many = await one([{ service: "window tint", price: "400", use: "his" }]);
    expect(many.store.calls[0]?.error).toContain(
      'More than one item on his price list matches "window tint": Window Tint (standard); Window Tint (ceramic). Ask him which.',
    );
    const none = await one([{ service: "Unicorn polish", price: "400", use: "his" }]);
    expect(none.store.calls[0]?.error).toContain(
      "nothing on your price list in Wave is called that",
    );
    expect(many.store.questions).toEqual([]);
    expect(none.store.questions).toEqual([]);
  });

  test("an item marked do-not-use is never offered, never picked, and never quoted when it is all there is", async () => {
    const live = product("p-ws", "Window Tint — Windshield (Standard)", "160");
    const dup = {
      ...product("p-ws-dup", "Window Tint — Windshield (Standard) [do not use — duplicate]", "160"),
      doNotUse: true as const,
    };
    const quote = async (list: Record<string, CatalogProduct>, service: string) => {
      const store = memory();
      const r = await ask("quote Maria a windshield tint", {
        model: scripted(
          quoteCall({ lines: [{ service, price: null, use: null }], discount: null }),
          say("Can't."),
        ).model,
        store,
        sends: fakeSends(),
        reads: reads({ priceList: async () => list }),
      });
      return { r, store };
    };
    // Both on the list: only the live one is picked, with no question about which.
    const both = await quote({ "p-ws": live, "p-ws-dup": dup }, "windshield standard tint");
    expect(both.r.asked).toBe(true);
    expect(both.r.text).toContain("Window Tint — Windshield (Standard): $160.00");
    expect(both.r.text).not.toContain("do not use");
    // Several live matches: the do-not-use one is not among the choices.
    const many = await quote({ ...LIST, "p-ws-dup": dup }, "window tint");
    expect(many.store.calls[0]?.error).toContain("More than one item");
    expect(many.store.calls[0]?.error).not.toContain("do not use");
    // The only match is the do-not-use item: no line, no question, and the reason.
    const only = await quote({ "p-ws-dup": dup }, "windshield standard tint");
    expect(only.r.asked).toBe(false);
    expect(only.store.questions).toEqual([]);
    expect(only.store.calls[0]?.error).toContain("I can't price windshield standard tint");
    expect(only.store.calls[0]?.error).toContain("marked do not use");
  });

  test("a service on hold refuses, whatever price he gives for it", async () => {
    const holds = async () => [
      {
        name: "Paintless Dent Removal",
        matchWords: ["dent"],
        reason: "Nobody to do this work right now.",
        onHold: true,
        changedAt: "2026-12-01T00:00:00Z",
      },
    ];
    const store = memory();
    const sends = fakeSends();
    const r = await ask("quote Maria dent removal at $250 and a full detail, xl", {
      model: scripted(
        quoteCall({
          lines: [FULL, { service: "Paintless Dent Removal (PDR)", price: "250", use: "his" }],
          discount: null,
        }),
        say("That is on hold."),
      ).model,
      store,
      sends,
      reads: reads({ holds }),
    });
    expect(r.asked).toBe(false);
    expect(store.calls[0]?.error).toContain("Nothing was sent");
    expect(store.questions).toEqual([]);
    expect(sends.log).toEqual([]);
  });

  test("a discount bigger than the quote is refused before he is asked", async () => {
    const store = memory();
    await ask("quote Maria a headlight restoration and take $500 off", {
      model: scripted(
        quoteCall({
          size: null,
          lines: [{ service: "Headlight Restoration", price: null, use: null }],
          discount: { kind: "amount", value: "500" },
        }),
        say("That is more than the quote."),
      ).model,
      store,
      reads: reads(),
    });
    expect(store.calls[0]?.error).toContain("is more than the $120.00 on the quote");
    expect(store.questions).toEqual([]);
  });
});

const DAY = 86_400_000;
const sent = (id: string, customer: string, over: Partial<SentQuote> = {}): SentQuote => ({
  id,
  number: id.replace("q", "30"),
  customer,
  email: `${id}@example.com`,
  service: "Full Detail",
  phone: null,
  totalCents: 31_988,
  dueDate: "2027-01-15",
  events: [
    { type: "written", at: new Date(NOW - 6 * DAY).toISOString() },
    { type: "sent", at: new Date(NOW - 6 * DAY).toISOString() },
  ],
  ...over,
});
const books = (quotes: SentQuote[]) => async () => ({
  quotes,
  payments: [],
  testQuotes: [],
  moneyNotes: [],
  quoteNotes: [],
});

describe("a quote that has already gone", () => {
  const MARIA = sent("q1", "Maria Lopez");

  test("sending it again is one question with the customer and the amount, and it is the same quote", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads({ books: books([MARIA]) }) };
    const first = await ask("send Maria her quote again", {
      ...deps,
      model: scripted(call("send_quote_again", { name: "Maria", number: null })).model,
    });
    expect(first.asked).toBe(true);
    expect(sends.log).toEqual([]);
    expect(first.text).toBe(
      [
        "Quote 301 to Maria Lopez at q1@example.com, again:",
        "Full Detail",
        "Total: $319.88",
        AGAIN_SAME,
        "",
        QUOTE_GOES,
        "",
        "Reply yes and it goes to their email again. Reply no and nothing happens.",
      ].join("\n"),
    );
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toEqual(["again q1 q1@example.com 31988"]);
    expect(r.text).toBe("Sent quote 301 for $319.88 to Maria Lopez again, at q1@example.com.");
    expect(store.sends[0]).toMatchObject({
      kind: "quote",
      channel: "email",
      recipient: "q1@example.com",
      basis: "owner_resent_quote",
      outcome: "sent",
    });
  });

  test("after it has gone again, a bare 'Send' does not send it a third time; 'send it again' asks first", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads({ books: books([MARIA]) }) };
    const again = () => scripted(call("send_quote_again", { name: "Maria", number: null })).model;
    const first = await ask("send Maria her quote again", { ...deps, model: again() });
    await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toHaveLength(1);
    // He types the word again. Even if the model reaches for the again tool, nothing is set up.
    for (const word of ["Send", "yes", "send it", "go ahead"]) {
      const r = await ask(
        word,
        { ...deps, model: again(), now: NOW + 120_000 },
        first.conversationId,
      );
      expect({ word, asked: r.asked, text: r.text }).toEqual({
        word,
        asked: false,
        text: 'That quote already went to Maria Lopez at q1@example.com, 2 minutes ago. Nothing was sent again. To send it again, say "send it again".',
      });
    }
    // Within the day, any wording that does not ask for it again is turned down the same way.
    const chase = await ask(
      "email Maria her quote",
      { ...deps, model: again(), now: NOW + 120_000 },
      first.conversationId,
    );
    expect(chase.asked).toBe(false);
    expect(sends.log).toHaveLength(1);
    // Asking for it in so many words is a new question, and still needs its own yes.
    store.clock = () => NOW + 180_000;
    const asked = await ask(
      "send it again",
      { ...deps, model: again(), now: NOW + 180_000 },
      first.conversationId,
    );
    expect(asked.asked).toBe(true);
    expect(sends.log).toHaveLength(1);
    await ask(
      "yes",
      { ...deps, model: scripted().model, now: NOW + 190_000 },
      first.conversationId,
    );
    expect(sends.log).toHaveLength(2);
  });

  test("a bare word never starts an 'again', even for a quote this app has no record of sending", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads({ books: books([MARIA]) }) };
    const r = await ask("send", {
      ...deps,
      model: scripted(call("send_quote_again", { name: "Maria", number: null })).model,
    });
    expect(r.asked).toBe(false);
    expect(r.text).toBe(
      'That quote already went to Maria Lopez at q1@example.com. Nothing was sent again. To send it again, say "send it again".',
    );
    expect(sends.log).toEqual([]);
    // Said in full, an old quote is chased as before: one question, then his yes.
    const chase = await ask("email Maria her quote, she has gone quiet", {
      ...deps,
      model: scripted(call("send_quote_again", { name: "Maria", number: null })).model,
    });
    expect(chase.asked).toBe(true);
  });

  test("only a quote that went out and is still unanswered is offered", async () => {
    const accepted = sent("q2", "Sam Ortiz", {
      events: [...MARIA.events, { type: "accepted", at: new Date(NOW - DAY).toISOString() }],
    });
    const expired = sent("q3", "Kim Tran", { dueDate: "2026-12-01" });
    const written = sent("q4", "Paul Cho", { events: [MARIA.events[0]!] });
    expect([MARIA, accepted, expired, written].map((q) => wentOut(q, NOW))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    for (const who of ["Sam", "Kim", "Paul"]) {
      const store = memory();
      const r = await ask(`send ${who} the quote again`, {
        model: scripted(call("send_quote_again", { name: who, number: null }), say("None open."))
          .model,
        store,
        reads: reads({ books: books([MARIA, accepted, expired, written]) }),
      });
      expect(r.asked).toBe(false);
      expect(store.calls[0]?.error).toContain("No quote that was sent and is still open matches");
    }
  });

  test("two open quotes for the same name are never chosen between", async () => {
    const store = memory();
    await ask("send Maria her quote again", {
      model: scripted(call("send_quote_again", { name: "Maria", number: null }), say("Which?"))
        .model,
      store,
      reads: reads({ books: books([MARIA, sent("q5", "Maria Lopez", { totalCents: 50_000 })]) }),
    });
    expect(store.calls[0]?.error).toContain("quote 301 for $319.88");
    expect(store.calls[0]?.error).toContain("quote 305 for $500.00");
    expect(store.questions).toEqual([]);
  });

  test("held back or failed is said as not sent, and is not written down as done", async () => {
    const store = memory();
    const sends = fakeSends({
      again: () => ({
        state: "failed",
        why: "Wave no longer has that quote as open, so it was not sent again.",
      }),
    });
    const deps = { store, sends, reads: reads({ books: books([MARIA]) }) };
    const first = await ask("send Maria her quote again", {
      ...deps,
      model: scripted(call("send_quote_again", { name: "Maria", number: null })).model,
    });
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(r.text).toBe(
      "Quote 301 was not sent to Maria Lopez again: Wave no longer has that quote as open, so it was not sent again.",
    );
    expect(store.sends[0]).toMatchObject({ outcome: "failed" });
    expect(store.actions).toEqual([]);
  });

  test("voiding a sent quote is never done, and he is told why", async () => {
    const tool = TOOLS.find((t) => t.name === "void_quote");
    expect(tool?.permission).toBe("never");
    const store = memory();
    const sends = fakeSends();
    const r = await ask("void Maria's quote", {
      model: scripted(call("void_quote", {})).model,
      store,
      sends,
    });
    expect(r.asked).toBe(false);
    expect(r.text).toContain("Wave has no way to void a quote");
    expect(sends.log).toEqual([]);
  });
});

describe("a check-in for a customer with no number in Wave", () => {
  const CHASE = { about: "their_quote", names: null, text: null };
  const person = (contactId: string, name: string, phone: string | null, email: string | null) => ({
    contactId,
    name,
    phone,
    email,
  });
  const run = async (quotes: SentQuote[], people: ReturnType<typeof person>[]) => {
    const store = memory();
    const sends = fakeSends();
    const asked: string[] = [];
    const deps = {
      store,
      sends,
      reads: reads({
        books: books(quotes),
        people: async (q) => {
          asked.push(q);
          const want = q.toLowerCase();
          return people.filter(
            (p) =>
              p.email?.toLowerCase() === want ||
              p.name.toLowerCase().includes(want.split(" ")[0] ?? ""),
          );
        },
      }),
    };
    const first = await ask("chase the quiet quotes", {
      ...deps,
      model: scripted(call("send_message", CHASE), say("Nobody to text.")).model,
    });
    return { first, store, sends, deps, asked };
  };
  const DAN = sent("q1", "Dan Reyes", { email: "dan@example.com" });

  test("their email address finds exactly one person: that number is used, under the open-quote permission", async () => {
    const { first, store, sends, deps } = await run(
      [DAN],
      [
        person("ct-dan", "D. Reyes", "(908) 555-0142", "Dan@Example.com"),
        person("ct-other", "Dan Reyes", "(908) 555-0199", null),
      ],
    );
    expect(first.asked).toBe(true);
    expect(first.text).toContain(`Dan Reyes, ends 0142: "${chaseMessage(DAN)}"`);
    await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toEqual([`text ct-dan (908) 555-0142 ${chaseMessage(DAN)}`]);
    expect(store.sends[0]).toMatchObject({ basis: "open_quote", outcome: "sent" });
  });

  test("no email match, and exactly one person by their whole name: that number is used", async () => {
    const { first } = await run(
      [DAN],
      [
        person("ct-dan", "Dan Reyes", "(908) 555-0142", "other@example.com"),
        person("ct-danny", "Danny Reyes-Lopez", "(908) 555-0188", null),
      ],
    );
    expect(first.asked).toBe(true);
    expect(first.text).toContain("Dan Reyes, ends 0142");
    expect(first.text).not.toContain("0188");
  });

  test("two matches, no match, a part match or no number: skipped and named, never guessed at", async () => {
    const cases: [ReturnType<typeof person>[], string][] = [
      [
        [
          person("a", "Dan Reyes", "(908) 555-0142", "dan@example.com"),
          person("b", "Daniel R", "(908) 555-0143", "dan@example.com"),
        ],
        "more than one person in your messages has their email address",
      ],
      [
        [
          person("a", "Dan Reyes", "(908) 555-0142", null),
          person("b", "Dan Reyes", "(908) 555-0143", null),
        ],
        "more than one person in your messages has that name",
      ],
      [
        [person("a", "Dan Reyes Jr", "(908) 555-0142", null)],
        "no phone number on their quote, and nobody in your messages matches their email address or name",
      ],
      [
        [],
        "no phone number on their quote, and nobody in your messages matches their email address or name",
      ],
      [
        [person("a", "Dan Reyes", null, "dan@example.com")],
        "the person in your messages with their email address has no phone number",
      ],
    ];
    for (const [people, why] of cases) {
      const { first, store, sends } = await run([DAN], people);
      expect({ why, asked: first.asked }).toEqual({ why, asked: false });
      expect(store.calls[0]?.error).toBe(
        `Nothing would be sent. Not sending to Dan Reyes: ${why}.`,
      );
      expect(sends.log).toEqual([]);
    }
  });

  test("one found and one not: the found one is asked about and the other is named in the same question", async () => {
    const eve = sent("q2", "Eve Park", { email: "eve@example.com" });
    const { first } = await run(
      [DAN, eve],
      [person("ct-dan", "Dan Reyes", "(908) 555-0142", "dan@example.com")],
    );
    expect(first.asked).toBe(true);
    expect(first.text).toContain("One text to send:");
    expect(first.text).toContain(
      "Not sending to Eve Park: no phone number on their quote, and nobody in your messages matches their email address or name.",
    );
  });

  test("the look-up only looks: by email address first, then by name, and nothing is written anywhere", async () => {
    const { asked, store } = await run([DAN], []);
    expect(asked).toEqual(["dan@example.com", "Dan Reyes"]);
    expect(store.sends).toEqual([]);
    const tool = readFileSync(join(ROOT, "src/server/assistant/tools/send.server.ts"), "utf8");
    const lookup = tool.slice(
      tool.indexOf("async function contactFor"),
      tool.indexOf("const textArgs"),
    );
    expect(lookup).toMatch(/reads\.people\(email\)[\s\S]*reads\.people\(q\.customer\)/);
    expect(lookup).not.toMatch(/ctx\.sends|waveCustomers|\.insert\(|\.update\(/);
    // A part of a name is never enough: the whole name, or nothing.
    expect(lookup).toMatch(/sameName\(p\.name, q\.customer\)/);
    expect(lookup).not.toMatch(/nameMatches|pickOne|includes\(/);
  });
});
