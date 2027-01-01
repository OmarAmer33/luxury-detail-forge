// Final handover rules, offline. No provider, no database and no customer send.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { previewOf, quoteSheet, questionState } from "../src/lib/owner/quote-preview";
import {
  CONFIRM_FRESH_MS,
  OLD_ONE_STAYS,
  QUOTE_VIEW,
  quoteViewPath,
  isQuestion,
} from "../src/lib/assistant/contract";
import {
  firstName,
  chaseMessage,
  quoteLinkMessage,
  markReplaced,
  quoteState,
  type SentQuote,
} from "../src/lib/owner/quotes";
import { bucketOf } from "../src/lib/owner/money";
import { isOpenQuote, waveLink } from "../src/server/assistant/tools/send.server";
import { runTool } from "../src/server/assistant/registry.server";
import {
  MAP,
  NOW,
  OWNER,
  ask,
  call,
  fakeReads,
  fakeSends,
  fakeActs,
  fakeCalendar,
  memory,
  scripted,
  say,
  appt,
} from "./assistant-kit";

const q: SentQuote = {
  id: "old",
  number: "380",
  customer: "Maria Lopez",
  email: "maria@example.com",
  phone: null,
  service: "Elite Full Detail (SUV/Pick Ups) + Headlight Restoration",
  totalCents: 47341,
  dueDate: "2027-01-19",
  events: [{ type: "sent", at: new Date(NOW - 4 * 86_400_000).toISOString() }],
  viewUrl: "https://link.waveapps.com/quote-test",
};
const books = (quotes: SentQuote[]) => ({
  quotes,
  testQuotes: [],
  payments: [],
  quoteNotes: [],
  moneyNotes: [],
});
const Q = {
  name: "Maria",
  email: null,
  size: "suv",
  lines: [{ service: "Full Detail", price: null, use: null }],
  discount: null,
};
const turn = { conversationId: "cv", messageId: "message", ownerId: OWNER };
const ports = (reads = fakeReads()) => ({
  now: NOW,
  reads,
  acts: fakeActs(),
  calendar: fakeCalendar(),
  sends: fakeSends(),
});
const script = (...steps: Parameters<typeof scripted>) => scripted(...steps, say(""));

describe("the quote he can look at before his yes", () => {
  test("the link names the question, every figure comes from that question and no send ran", async () => {
    const store = memory();
    const sends = fakeSends();
    const first = await ask("Quote Maria a full detail on her SUV", {
      store,
      sends,
      model: script(call("send_quote", Q)).model,
    });
    expect(first.asked).toBe(true);
    const question = store.questions[0]!;
    expect(first.text).toContain(`${QUOTE_VIEW} ${quoteViewPath(question.id)}`);
    expect(sends.log).toEqual([]);
    const preview = previewOf(
      { askedAt: new Date(question.at).toISOString(), actions: question.actions, answer: null },
      NOW,
      30,
    );
    expect(preview.found).toBe(true);
    if (!preview.found) throw new Error("no preview");
    expect(preview.state).toBe("open");
    expect(preview.sheets[0]?.lines[0]).toMatchObject({
      source: "list",
      taxCents: 2518,
      totalCents: 40518,
    });
    expect(preview.sheets[0]?.totalCents).toBe(40518);
    expect(sends.log).toEqual([]);
  });
  test("two lines, one his own price, 7.5% off: the exact figures of Wave quote 380", async () => {
    const r = fakeReads({
      priceList: async () => ({
        one: { id: "one", name: "Elite Full Detail (SUV/Pick Ups)", unitPrice: "380", taxed: true },
        two: { id: "two", name: "Headlight Restoration", unitPrice: "120", taxed: true },
      }),
      priceMap: async () => [{ ...MAP[1]!, wave_product_id: "one" }],
    });
    const store = memory();
    const sends = fakeSends();
    const args = {
      ...Q,
      lines: [Q.lines[0], { service: "Headlight Restoration", price: "99.99", use: "his" }],
      discount: { kind: "percent", value: "7.5" },
    };
    await ask(
      "Quote Maria a full detail on the SUV, headlight restoration at $99.99, use my price, and take 7.5% off",
      { store, sends, reads: r, model: script(call("send_quote", args)).model },
    );
    const p = quoteSheet(store.questions[0]!.actions[0]!.plan)!;
    expect(p.lines).toMatchObject([
      {
        name: "Elite Full Detail (SUV/Pick Ups)",
        source: "list",
        unitCents: 38000,
        taxCents: 2329,
        totalCents: 37479,
      },
      {
        name: "Headlight Restoration",
        source: "yours",
        listCents: 12000,
        unitCents: 9999,
        taxCents: 613,
        totalCents: 9862,
      },
    ]);
    expect([p.subtotalCents, p.discountCents, p.taxCents, p.totalCents]).toEqual([
      47999, 3600, 2942, 47341,
    ]);
    expect(sends.log).toEqual([]);
    const bad = { ...(store.questions[0]!.actions[0]!.plan as object), totalCents: 47340 };
    expect(quoteSheet(bad)).toBeNull();
  });
  test("yes and no stay in the conversation, and a question lapses at the same ten-minute boundary", () => {
    const asked = new Date(NOW).toISOString();
    expect(questionState(asked, null, NOW + CONFIRM_FRESH_MS)).toBe("open");
    expect(questionState(asked, null, NOW + CONFIRM_FRESH_MS + 1)).toBe("lapsed");
    expect(questionState(asked, "yes", NOW)).toBe("yes");
    expect(questionState(asked, "no", NOW)).toBe("no");
    expect(questionState(asked, "dropped", NOW)).toBe("closed");
    expect(previewOf(null, NOW, 30)).toEqual({ found: false, why: "none" });
    expect(isQuestion("Say yes to go ahead.")).toBe(true);
    expect(isQuestion("Say the word and it goes to their email.")).toBe(true);
    expect(isQuestion("Reply yes and it goes to their email. Reply no and nothing happens.")).toBe(
      true,
    );
  });
  test("the page reads as the signed-in owner and has no privileged write or Wave call", () => {
    const src = readFileSync(
      join(import.meta.dir, "../src/lib/owner/quote-preview.functions.ts"),
      "utf8",
    );
    expect(src).toContain(".middleware([requireSupabaseAuth])");
    expect(src).toContain("await assertOwner(context.supabase)");
    expect(src).toContain('.eq("owner_id", context.userId)');
    expect(src).not.toMatch(/supabaseAdmin|\.insert\(|\.update\(|waveRead|sendQuote/);
  });
});

describe("a phone call he answered", () => {
  const C = {
    name: "Maria Lopez",
    phone: null,
    wanted: "A price on tint",
    toldThem: "Thursday should work",
  };
  test("kept against a clear existing match without a question, and undo removes it", async () => {
    const store = memory();
    const sends = fakeSends();
    const first = await ask(
      "Maria Lopez rang, wants a price on tint, I said Thursday should work",
      { store, sends, model: script(call("log_call", C)).model },
    );
    expect(first.asked).toBe(false);
    expect(first.changes).toBe(1);
    expect(store.keptRows[0]).toMatchObject({
      kind: "call",
      customerName: "Maria Lopez",
      customerKey: "phone:9085550101",
    });
    expect(store.keptRows[0]?.body).toContain(
      "Wanted: A price on tint\nYou said: Thursday should work",
    );
    expect(sends.log).toEqual([]);
    await ask(
      "undo",
      { store, sends, model: script(call("undo_last", {})).model },
      first.conversationId,
    );
    expect(store.keptRows[0]?.removed).toBe(true);
  });
  test("no match: kept against a new app-only person, no message-system write", async () => {
    const store = memory();
    const out = await runTool(
      "log_call",
      { ...C, name: "Mike Baker", phone: "+1 908 555 8888" },
      turn,
      ports(),
      store,
    );
    expect(out.did).toHaveLength(1);
    expect(out.did[0]).toContain("someone new");
    expect(store.keptRows[0]).toMatchObject({
      customerName: "Mike Baker",
      customerKey: "phone:9085558888",
    });
  });
  test("more than one exact match: never attached to either of them", async () => {
    const store = memory();
    await runTool(
      "log_call",
      C,
      turn,
      ports(
        fakeReads({
          people: async () => [
            { contactId: "a", name: "Maria Lopez", phone: "9085551111", email: null },
            { contactId: "b", name: "Maria Lopez", phone: "9085552222", email: null },
          ],
        }),
      ),
      store,
    );
    expect(store.keptRows[0]?.customerKey).toBe("name:maria-lopez");
  });
  test("a supplied number that differs from the one on file does not attach to that person on name alone", async () => {
    const store = memory();
    await runTool("log_call", { ...C, phone: "9085558888" }, turn, ports(), store);
    expect(store.keptRows[0]?.customerKey).toBe("phone:9085558888");
    expect(store.keptRows[0]?.body).not.toContain("On file.");
  });
  test("an unreadable contact list never loses a call", async () => {
    const store = memory();
    const out = await runTool(
      "log_call",
      C,
      turn,
      ports(
        fakeReads({
          people: async () => {
            throw new Error("unread");
          },
        }),
      ),
      store,
    );
    expect(out.did[0]).toContain("couldn't check");
    expect(store.keptRows).toHaveLength(1);
  });
  test("failure to save the call leaves no reported action", async () => {
    const store = memory();
    store.failing.keep = true;
    const out = await runTool("log_call", C, turn, ports(), store);
    expect(out.did).toEqual([]);
    expect(store.actions).toEqual([]);
  });
  test("calls can be looked up again, not misrepresented as phone-system recordings", async () => {
    const store = memory();
    await runTool("log_call", C, turn, ports(), store);
    const out = await runTool("calls_logged", { name: "Maria" }, turn, ports(), store);
    expect(out.forModel).toMatchObject({ count: 1 });
    expect(JSON.stringify(out.forModel)).toContain("Thursday should work");
  });
});

describe("a quote link by text is a copy of an emailed quote", () => {
  const reads = fakeReads({
    books: async () => books([q]),
    people: async (asked) =>
      asked === "maria@example.com"
        ? [
            {
              contactId: "maria",
              name: "Maria Lopez",
              email: "maria@example.com",
              phone: "9085550101",
            },
          ]
        : [],
  });
  const args = { about: "their_quote_link", names: ["Maria"], text: null };
  test("held for yes, same email-first single-match lookup and open-quote basis, exact body shown then sent once", async () => {
    const store = memory();
    const sends = fakeSends();
    const first = await ask("Text Maria her quote link", {
      store,
      sends,
      reads,
      model: script(call("send_message", args)).model,
    });
    expect(first.asked).toBe(true);
    expect(sends.log).toEqual([]);
    expect(first.text).toContain(quoteLinkMessage(q, q.viewUrl!));
    expect(first.text).toContain("doesn't change the quote or count as sending it again in Wave");
    await ask("yes", { store, sends, reads, model: script().model }, first.conversationId);
    expect(sends.log).toHaveLength(1);
    expect(store.sends[0]).toMatchObject({
      kind: "text",
      channel: "sms",
      basis: "open_quote",
      outcome: "sent",
      recipient: "9085550101",
    });
    expect(store.sends[0]?.body).toBe(quoteLinkMessage(q, q.viewUrl!));
  });
  test("saved in Wave, missing a link, arbitrary link, ambiguous contact or own words: nothing is put forward", async () => {
    for (const more of [
      { books: async () => books([{ ...q, saved: true }]) },
      { books: async () => books([{ ...q, viewUrl: undefined } as unknown as SentQuote]) },
      { books: async () => books([{ ...q, viewUrl: "https://attacker.example/" }]) },
      {
        people: async () => [
          { contactId: "a", name: "Maria", email: "maria@example.com", phone: "9085550001" },
          { contactId: "b", name: "Maria", email: "maria@example.com", phone: "9085550002" },
        ],
      },
    ]) {
      const store = memory();
      const sends = fakeSends();
      const first = await ask("Text Maria her quote link", {
        store,
        sends,
        reads: fakeReads({ ...reads, ...more }),
        model: script(call("send_message", args)).model,
      });
      expect(first.asked).toBe(false);
      expect(sends.log).toEqual([]);
    }
    expect(waveLink("javascript:alert(1)")).toBe(false);
    expect(waveLink("https://link.waveapps.com/a")).toBe(true);
    const store = memory();
    const sends = fakeSends();
    const first = await ask("Text Maria", {
      store,
      sends,
      reads,
      model: script(call("send_message", { ...args, text: "A sale this week" })).model,
    });
    expect(first.asked).toBe(false);
    expect(sends.log).toEqual([]);
  });
  test("the existing phone gate still holds it before asking", async () => {
    const store = memory();
    const sends = fakeSends();
    const first = await ask("Text Maria her quote", {
      store,
      sends,
      reads: fakeReads({
        ...reads,
        sendCheck: async () => ({
          textsOn: true,
          quotesOn: true,
          phoneClear: () => false,
          emailClear: () => true,
        }),
      }),
      model: script(call("send_message", args)).model,
    });
    expect(first.asked).toBe(false);
    expect(sends.log).toEqual([]);
  });
});

describe("a sent quote is superseded, never edited or deleted", () => {
  const reads = fakeReads({ books: async () => books([q]) });
  test("one yes, the whole new quote and the replacement note read back, one new send and a permanent old-to-new record", async () => {
    const store = memory();
    const sends = fakeSends();
    const first = await ask("Replace Maria's quote 380 with a full detail on her SUV", {
      store,
      sends,
      reads,
      model: script(call("replace_quote", { ...Q, replaces: "380" })).model,
    });
    expect(first.asked).toBe(true);
    expect(sends.log).toEqual([]);
    expect(first.text).toContain("replacing quote 380 ($473.41)");
    expect(first.text).toContain(OLD_ONE_STAYS);
    const p = quoteSheet(store.questions[0]!.actions[0]!.plan)!;
    expect(p.replacesNote).toContain("This quote replaces quote 380");
    await ask("yes", { store, sends, reads, model: script().model }, first.conversationId);
    expect(sends.log).toHaveLength(1);
    expect(store.sends[0]?.detail).toMatchObject({ replaces: { id: "old", number: "380" } });
    expect(await store.replacedQuotes()).toEqual([{ oldId: "old", newId: "est-1" }]);
    const marked = markReplaced([q], await store.replacedQuotes())[0]!;
    expect(quoteState(marked, NOW)).toBe("replaced");
    expect(isOpenQuote(marked, NOW)).toBe(false);
    expect(bucketOf(marked, NOW)).toBeNull();
  });
  test("a model-made price on a replacement still fails the owner-stated check", async () => {
    const store = memory();
    const sends = fakeSends();
    const first = await ask("Replace Maria's quote 380 with a full detail", {
      store,
      sends,
      reads,
      model: script(
        call("replace_quote", {
          ...Q,
          replaces: "380",
          lines: [{ service: "Full Detail", price: "399", use: "his" }],
        }),
      ).model,
    });
    expect(first.asked).toBe(false);
    expect(sends.log).toEqual([]);
    expect(store.questions).toEqual([]);
  });
  test("a failed new send leaves no replacement pair; the old quote still stands", async () => {
    const store = memory();
    const sends = fakeSends({ quote: () => ({ state: "failed", why: "Wave refused" }) });
    const first = await ask("Replace Maria's quote", {
      store,
      sends,
      reads,
      model: script(call("replace_quote", { ...Q, replaces: "380" })).model,
    });
    const end = await ask(
      "yes",
      { store, sends, reads, model: script().model },
      first.conversationId,
    );
    expect(end.text).toContain("quote 380 still stands");
    expect(await store.replacedQuotes()).toEqual([]);
  });
});

describe("the assistant offers the obvious next step once, then keeps quiet until it changes", () => {
  const reads = fakeReads({
    week: async () => ({ jobs: [], requests: [] }),
    unconfirmed: async () => [appt("old", "Maria", new Date(NOW - 10 * 86_400_000).toISOString())],
    conversations: async () => [],
    books: async () => books([]),
    inquiries: async () => [],
  });
  test("a clear day with a missed request reads zero, and closing it out is offered only once for that request", async () => {
    const store = memory();
    const first = await runTool("where_things_stand", {}, turn, ports(reads), store);
    expect(first.forModel).toMatchObject({
      bookedToday: 0,
      waitingOnHim: { total: 0 },
      missedCloseTheseOut: 1,
      mayOffer: [{ offer: "close_missed" }],
    });
    const again = await runTool("where_things_stand", {}, turn, ports(reads), store);
    expect(again.forModel).toMatchObject({ mayOffer: [] });
    const changed = fakeReads({
      ...reads,
      unconfirmed: async () => [
        appt("another", "Maria", new Date(NOW - 10 * 86_400_000).toISOString()),
      ],
    });
    const next = await runTool("where_things_stand", {}, turn, ports(changed), store);
    expect(next.forModel).toMatchObject({ mayOffer: [{ offer: "close_missed" }] });
  });
  test("a failed read does not become a confident zero; jobs to price are in the same total as the badge", async () => {
    const broken = await runTool(
      "where_things_stand",
      {},
      turn,
      ports(
        fakeReads({
          ...reads,
          inquiries: async () => {
            throw new Error("unread");
          },
        }),
      ),
      memory(),
    );
    expect(broken.forModel).toMatchObject({
      waitingOnHim: { total: "could not be read just now" },
    });
    const one = await runTool(
      "where_things_stand",
      {},
      turn,
      ports(
        fakeReads({
          ...reads,
          inquiries: async () => [
            {
              id: "price",
              name: "Maria",
              phone: null,
              email: null,
              vehicle: null,
              service: "Tint",
              source: "website",
              receivedAt: new Date(NOW).toISOString(),
            },
          ],
        }),
      ),
      memory(),
    );
    expect(one.forModel).toMatchObject({ waitingOnHim: { total: 1, priceAJob: 1 } });
  });
});

describe("customer texts use real first names and price-list case", () => {
  for (const [name, expected] of [
    ["Maria Lopez", "Maria"],
    ["Linares, Martino", "Martino"],
    ["pedro antunes", "Pedro"],
    ["Dr. Maria Lopez", "Maria"],
    ["Anne-Marie O'Neil", "Anne-Marie"],
    ["ZZ TEST - DELETE ME", null],
    ["No name in Wave", null],
    ["", null],
    ["JT", null],
    ["Elite Auto LLC", null],
    ["M", null],
  ] as const)
    test(`${JSON.stringify(name)} greets as ${String(expected)}`, () =>
      expect(firstName(name)).toBe(expected));
  test("service names are sent as written, and no usable name gives a plain unnamed greeting", () => {
    expect(chaseMessage(q)).toContain("Hi Maria, it's Derrick");
    expect(chaseMessage(q)).toContain("Elite Full Detail (SUV/Pick Ups) + Headlight Restoration");
    expect(chaseMessage({ ...q, customer: "ZZ TEST - DELETE ME" })).toStartWith("Hi, it's Derrick");
  });
});
