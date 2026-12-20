import { join } from "node:path";
import { readFileSync } from "node:fs";
// Phase C: the assistant can text a customer and send a quote, and only after
// his yes. Offline: a scripted model, an in-memory record, made-up shop data.
// Nothing here reaches a model, the appointments system, Wave or a provider.
import { describe, expect, test } from "bun:test";
import {
  CHANGED_SINCE_ASKED,
  FIGURE_IN_TEXT,
  MAX_SENDS_PER_YES,
  NOTHING_SENT,
  NO_RECORD,
  NO_RECORD_CHANGED,
  QUOTE_GOES,
  SENT_STAYS_SENT,
  TEXTS_CHARGED,
  claimsSent,
  textParts,
} from "../src/lib/assistant/contract";
import {
  buildDraftLines,
  chaseMessage,
  formatCents,
  totals,
  type SentQuote,
} from "../src/lib/owner/quotes";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import { isOpenQuote, stop } from "../src/server/assistant/tools/send.server";
import type { AssistantReads } from "../src/server/assistant/reads.server";
import {
  MAP,
  NOW,
  PEOPLE,
  ask,
  call,
  fakeCalendar,
  fakeReads,
  fakeSends,
  memory,
  say,
  scripted as script,
} from "./assistant-kit";

/** After a held call the model is asked once more; its words are not used. A spare step covers that. */
const scripted = (...steps: Parameters<typeof script>) => script(...steps, say(""));

const DAY = 86_400_000;
const quote = (
  id: string,
  customer: string,
  phone: string | null,
  over: Partial<SentQuote> = {},
): SentQuote => ({
  id,
  number: id,
  customer,
  email: `${id}@example.com`,
  service: "Full Detail",
  phone,
  totalCents: 31_988,
  dueDate: "2027-01-15",
  events: [
    { type: "written", at: new Date(NOW - 6 * DAY).toISOString() },
    { type: "sent", at: new Date(NOW - 6 * DAY).toISOString() },
  ],
  ...over,
});
const MARIA = quote("q1", "Maria Lopez", "(908) 555-0101");
const SAM = quote("q2", "Sam Ortiz", "908-555-0102");
const KIM = quote("q3", "Kim Tran", null);
const PAUL = quote("q4", "Paul Cho", "(908) 555-0199");
const QUOTES = [MARIA, SAM, KIM, PAUL];

const reads = (over: Partial<AssistantReads> = {}) =>
  fakeReads({
    books: async () => ({ quotes: QUOTES, payments: [], moneyNotes: [], quoteNotes: [] }),
    people: async (name) =>
      [...PEOPLE, { contactId: "ct-kim", name: "Kim Tran", phone: null }].filter((p) =>
        p.name.toLowerCase().includes(name.toLowerCase().split(" ")[0] ?? ""),
      ),
    ...over,
  });
const CHASE = { about: "their_quote", names: null, text: null };
const consentFor =
  (...phones: string[]) =>
  async () =>
    phones.map((phone) => ({
      phone,
      transactional_consent: true,
      created_at: "2026-12-01T00:00:00Z",
    }));

describe("chasing quiet quotes: one instruction, one question, one yes", () => {
  test("nothing goes when he asks; he is shown how many, to whom, on which channel, the words, and who is left out", async () => {
    const store = memory();
    const sends = fakeSends();
    const r = await ask("chase the quiet quotes", {
      model: scripted(call("send_message", CHASE)).model,
      store,
      reads: reads(),
      sends,
    });
    expect(r.asked).toBe(true);
    expect(r.changes).toBe(0);
    expect(sends.log).toEqual([]);
    expect(store.sends).toEqual([]);
    expect(r.text).toContain("Send 2 texts, by text message:");
    expect(r.text).toContain(`Maria Lopez, ends 0101: "${chaseMessage(MARIA)}"`);
    expect(r.text).toContain(`Sam Ortiz, ends 0102: "${chaseMessage(SAM)}"`);
    expect(r.text).toContain("Not sending to Kim Tran: no phone number on their quote.");
    expect(r.text).toContain(
      "Not sending to Paul Cho: nobody in your messages has the number on their quote.",
    );
    expect(r.text).toContain("These run long, so they are charged as 4 parts.");
    expect(r.text).toContain(TEXTS_CHARGED);
    expect(r.text).toContain("Say yes to go ahead.");
    // One question, not one per customer.
    expect(store.questions.filter((q) => q.kind === "asked")).toHaveLength(1);
    expect(r.text.match(/Say yes/g)).toHaveLength(1);
  });

  test("his yes sends each once, and every one is written down with who, the channel, the words and what permitted it", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, reads: reads(), sends };
    const first = await ask("chase the quiet quotes", {
      ...deps,
      model: scripted(call("send_message", CHASE)).model,
    });
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toEqual([
      `text ct-maria (908) 555-0101 ${chaseMessage(MARIA)}`,
      `text ct-sam (908) 555-0102 ${chaseMessage(SAM)}`,
    ]);
    expect(r.text).toBe(
      [
        "Sent a text to Maria Lopez and Sam Ortiz.",
        "Not sent to Kim Tran: no phone number on their quote.",
        "Not sent to Paul Cho: nobody in your messages has the number on their quote.",
      ].join("\n"),
    );
    expect(
      store.sends.map((s) => [s.recipientName, s.channel, s.recipient, s.basis, s.outcome]),
    ).toEqual([
      ["Kim Tran", "sms", "", null, "skipped"],
      ["Paul Cho", "sms", "(908) 555-0199", null, "skipped"],
      ["Maria Lopez", "sms", "(908) 555-0101", "open_quote", "sent"],
      ["Sam Ortiz", "sms", "(908) 555-0102", "open_quote", "sent"],
    ]);
    expect(store.sends[2]?.body).toBe(chaseMessage(MARIA));
    expect(store.sends.every((s) => s.conversationId === first.conversationId)).toBe(true);
    // A second yes sends nothing more: the question took its one answer.
    await ask("yes", { ...deps, model: scripted(say("Yes to what?")).model }, first.conversationId);
    expect(sends.log).toHaveLength(2);
  });

  test("a yes covers what he was shown and nothing else: if it reads differently by then, nothing goes", async () => {
    const store = memory();
    const sends = fakeSends();
    const first = await ask("chase the quiet quotes", {
      model: scripted(call("send_message", CHASE)).model,
      store,
      reads: reads(),
      sends,
    });
    // A third quote has gone quiet since: the yes was for two, so it is not used for three.
    const more = reads({
      books: async () => ({
        quotes: [...QUOTES, quote("q5", "Sam Ortega", "(908) 555-0103")],
        payments: [],
        moneyNotes: [],
        quoteNotes: [],
      }),
    });
    const r = await ask(
      "yes",
      { model: scripted().model, store, reads: more, sends },
      first.conversationId,
    );
    expect(sends.log).toEqual([]);
    expect(r.text).toContain("It has changed since you were asked. Ask again.");
    expect(store.sends).toEqual([]);
  });

  test("no is no, and a late yes is not a yes", async () => {
    for (const [word, later] of [
      ["no", 0],
      ["yes", 11 * 60_000],
    ] as const) {
      const store = memory();
      const sends = fakeSends();
      const first = await ask("chase the quiet quotes", {
        model: scripted(call("send_message", CHASE)).model,
        store,
        reads: reads(),
        sends,
      });
      await ask(
        word,
        { model: scripted().model, store, reads: reads(), sends, now: NOW + later },
        first.conversationId,
      );
      expect({ word, sent: sends.log }).toEqual({ word, sent: [] });
    }
  });

  test("an open quote is one still unanswered: accepted, expired and invoiced are not chased", () => {
    expect(isOpenQuote(MARIA, NOW)).toBe(true);
    const at = new Date(NOW - DAY).toISOString();
    expect(
      isOpenQuote({ ...MARIA, events: [...MARIA.events, { type: "accepted", at }] }, NOW),
    ).toBe(false);
    expect(
      isOpenQuote({ ...MARIA, events: [...MARIA.events, { type: "invoiced", at }] }, NOW),
    ).toBe(false);
    expect(isOpenQuote({ ...MARIA, dueDate: "2026-12-01" }, NOW)).toBe(false);
  });

  test(`more than ${MAX_SENDS_PER_YES} at once is not put forward`, async () => {
    const many = Array.from({ length: 11 }, (_, i) =>
      quote(`m${i}`, `Person ${i}`, "(908) 555-0101"),
    );
    const store = memory();
    const r = await ask("chase the quiet quotes", {
      model: scripted(call("send_message", CHASE), say("That is 11. Which ones.")).model,
      store,
      reads: reads({
        books: async () => ({ quotes: many, payments: [], moneyNotes: [], quoteNotes: [] }),
      }),
    });
    expect(r.asked).toBe(false);
    expect(store.calls[0]).toMatchObject({ tool: "send_message", outcome: "error" });
    expect(store.calls[0]?.error).toContain("At most 10 texts go at once");
  });
});

describe("permission to text: two cases, kept apart", () => {
  const own = (names: string[], text: string) => ({ about: "something_else", names, text });

  test("the open-quote permission covers the app's check-in about that quote and no other words", async () => {
    const store = memory();
    const sends = fakeSends();
    // His own words to a quote customer who never ticked the website box: not sent.
    const r = await ask("tell Maria we have a slot Friday", {
      model: scripted(
        call("send_message", own(["Maria Lopez"], "We have a slot on Friday.")),
        say("No text went."),
      ).model,
      store,
      reads: reads(),
      sends,
    });
    expect(r.asked).toBe(false);
    expect(sends.log).toEqual([]);
    expect(store.calls[0]?.error).toContain(
      "Not sending to Maria Lopez: no permission to text on file.",
    );
    // And the check-in takes no wording of his.
    const store2 = memory();
    await ask("chase Maria and say we have Friday", {
      model: scripted(
        call("send_message", {
          about: "their_quote",
          names: ["Maria Lopez"],
          text: "Friday is free",
        }),
        say("Not put forward."),
      ).model,
      store: store2,
      reads: reads(),
    });
    expect(store2.calls[0]).toMatchObject({ outcome: "error" });
    expect(store2.questions).toEqual([]);
  });

  test("any other text needs the website tick-box, is recorded as that, and names who was left out", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads({ consent: consentFor("9085550101") }) };
    const first = await ask("tell Maria and Sam Ortiz we are closed Monday", {
      ...deps,
      model: scripted(
        call("send_message", own(["Maria Lopez", "Sam Ortiz"], "We are closed Monday.")),
      ).model,
    });
    expect(first.asked).toBe(true);
    expect(first.text).toContain("Send 1 text, by text message:");
    expect(first.text).toContain('Maria Lopez, ends 0101: "We are closed Monday."');
    expect(first.text).toContain("Not sending to Sam Ortiz: no permission to text on file.");
    expect(first.text).toContain("That is 1 charged text.");
    await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toEqual(["text ct-maria (908) 555-0101 We are closed Monday."]);
    expect(store.sends.map((s) => [s.recipientName, s.basis, s.outcome, s.reason])).toEqual([
      ["Sam Ortiz", null, "skipped", "no permission to text on file"],
      ["Maria Lopez", "website_booking", "sent", null],
    ]);
  });

  test("a later booking without the tick takes the permission away", async () => {
    const store = memory();
    await ask("tell Maria we are closed Monday", {
      model: scripted(
        call("send_message", own(["Maria Lopez"], "We are closed Monday.")),
        say("Not sent."),
      ).model,
      store,
      reads: reads({
        consent: async () => [
          { phone: "9085550101", transactional_consent: true, created_at: "2026-11-01T00:00:00Z" },
          { phone: "9085550101", transactional_consent: false, created_at: "2026-12-01T00:00:00Z" },
        ],
      }),
    });
    expect(store.questions).toEqual([]);
  });

  test("a figure in his words must be one he said or one that was looked up", async () => {
    const store = memory();
    const deps = { store, reads: reads({ consent: consentFor("9085550101") }) };
    const bad = await ask("tell Maria we can fit her in", {
      ...deps,
      model: scripted(call("send_message", own(["Maria Lopez"], "We can do it for $250."))).model,
    });
    expect(bad.text).toBe(FIGURE_IN_TEXT);
    expect(bad.asked).toBe(false);
    expect(store.questions).toEqual([]);
    const ok = await ask("tell Maria we can do it for $250", {
      store: memory(),
      reads: deps.reads,
      model: scripted(call("send_message", own(["Maria Lopez"], "We can do it for $250."))).model,
    });
    expect(ok.asked).toBe(true);
  });
});

describe("a send that does not go is never reported as sent", () => {
  test("the test list: held back is said before he is asked, recorded as held, and never attempted", async () => {
    const store = memory();
    const sends = fakeSends();
    const listed = reads({
      sendCheck: async () => ({
        textsOn: true,
        quotesOn: true,
        phoneClear: (p) => p.includes("0101"),
        emailClear: () => true,
      }),
    });
    const first = await ask("chase the quiet quotes", {
      model: scripted(call("send_message", CHASE)).model,
      store,
      reads: listed,
      sends,
    });
    expect(first.text).toContain("Send 1 text, by text message:");
    expect(first.text).toContain(
      "Not sending to Sam Ortiz: held back, their number isn't on the test list.",
    );
    const r = await ask(
      "yes",
      { model: scripted().model, store, reads: listed, sends },
      first.conversationId,
    );
    expect(sends.log).toHaveLength(1);
    expect(r.text).toContain("Sent a text to Maria Lopez.");
    expect(r.text).toContain(
      "Not sent to Sam Ortiz: held back, their number isn't on the test list.",
    );
    expect(store.sends.find((s) => s.recipientName === "Sam Ortiz")).toMatchObject({
      outcome: "held",
      basis: null,
    });
  });

  test("the gate refuses at the moment of sending: he is told it was held back, and the row says held", async () => {
    const store = memory();
    const sends = fakeSends({
      text: (name) =>
        name === "Maria Lopez"
          ? { state: "held", why: "held back, not on the test list" }
          : { state: "failed", why: "the message service turned it down" },
    });
    const deps = { store, reads: reads(), sends };
    const first = await ask("chase the quiet quotes", {
      ...deps,
      model: scripted(call("send_message", CHASE)).model,
    });
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(r.text).toContain("No text was sent.");
    expect(r.text).toContain("Not sent to Maria Lopez: held back, not on the test list.");
    expect(r.text).toContain("Not sent to Sam Ortiz: the message service turned it down.");
    expect(r.text).not.toMatch(/Sent a text/);
    expect(
      store.sends.filter((s) => s.basis).map((s) => [s.recipientName, s.outcome, s.reason]),
    ).toEqual([
      ["Maria Lopez", "held", "held back, not on the test list"],
      ["Sam Ortiz", "failed", "the message service turned it down"],
    ]);
  });

  test("switched off: nothing is put forward at all", async () => {
    const store = memory();
    const r = await ask("chase the quiet quotes", {
      model: scripted(call("send_message", CHASE), say("Texting is switched off here.")).model,
      store,
      reads: reads({
        sendCheck: async () => ({
          textsOn: false,
          quotesOn: false,
          phoneClear: () => true,
          emailClear: () => true,
        }),
      }),
    });
    expect(r.asked).toBe(false);
    expect(store.calls[0]?.error).toBe(
      "Texting from here is switched off, so nothing would be sent.",
    );
  });

  test("the model saying it sent something, when nothing was, is replaced", async () => {
    for (const words of [
      "I've sent Maria a text.",
      "Done. I texted all four.",
      "I have just emailed the quote.",
    ]) {
      expect(claimsSent(words)).toBe(true);
      const store = memory();
      const sends = fakeSends();
      const r = await ask("text Maria", { model: scripted(say(words)).model, store, sends });
      expect(r.text).toBe(NOTHING_SENT);
      expect(sends.log).toEqual([]);
      expect(store.calls.at(-1)).toMatchObject({ tool: "reply_check", outcome: "refused" });
    }
    // Reporting what the records say is not a claim of its own.
    expect(claimsSent("The quote was sent on 3 December.")).toBe(false);
  });
});

describe("no record, no send", () => {
  test("if the send can't be written down first, nothing leaves", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, reads: reads(), sends };
    const first = await ask("chase Maria's quote", {
      ...deps,
      model: scripted(call("send_message", { ...CHASE, names: ["Maria Lopez"] })).model,
    });
    store.failing.send = true;
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toEqual([]);
    expect(r.text).toBe(NO_RECORD);
  });

  test("if the outcome can't be written down after it went, he is told something may have gone", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, reads: reads(), sends };
    const first = await ask("chase Maria's quote", {
      ...deps,
      model: scripted(call("send_message", { ...CHASE, names: ["Maria Lopez"] })).model,
    });
    store.failing.sendEnd = true;
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toHaveLength(1);
    expect(r.text).toBe(NO_RECORD_CHANGED);
    // The row still says it was started: an unclosed send is visible, not lost.
    expect(store.sends.map((s) => s.outcome)).toEqual(["started"]);
  });
});

describe("undo and a send", () => {
  test("a sent text is not taken back: undo says so and sends nothing", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, reads: reads(), sends };
    const first = await ask("chase Maria's quote", {
      ...deps,
      model: scripted(call("send_message", { ...CHASE, names: ["Maria Lopez"] })).model,
    });
    await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    await ask(
      "undo that",
      { ...deps, model: scripted(call("undo_last", {}), say("That one stays sent.")).model },
      first.conversationId,
    );
    const undo = store.calls.filter((c) => c.tool === "undo_last").at(-1);
    expect(JSON.stringify(undo?.result)).toContain(SENT_STAYS_SENT);
    expect((undo?.result as { undone: string[] }).undone).toEqual([]);
    expect(sends.log).toHaveLength(1);
  });
});

describe("a send that did not go is not a thing done", () => {
  test("nothing held back or failed is written as done, so undo never says it was sent and still reaches his earlier change", async () => {
    const store = memory();
    const sends = fakeSends({
      text: () => ({ state: "held", why: "held back, not on the test list" }),
    });
    const deps = { store, reads: reads(), sends };
    // First a change that can be taken back.
    const first = await ask("note that Maria likes it back by noon", {
      ...deps,
      model: scripted(
        call("add_customer_note", { name: "Maria Lopez", note: "Back by noon" }),
        say("Noted."),
      ).model,
    });
    await ask(
      "chase Maria's quote",
      {
        ...deps,
        model: scripted(call("send_message", { ...CHASE, names: ["Maria Lopez"] })).model,
      },
      first.conversationId,
    );
    const yes = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(yes.changes).toBe(0);
    expect(store.actions.map((a) => a.tool)).toEqual(["add_customer_note"]);
    await ask(
      "undo that",
      { ...deps, model: scripted(call("undo_last", {}), say("Taken back.")).model },
      first.conversationId,
    );
    const undo = store.calls.filter((c) => c.tool === "undo_last").at(-1);
    expect(JSON.stringify(undo?.result)).not.toContain(SENT_STAYS_SENT);
    expect((undo?.result as { undone: string[] }).undone).toHaveLength(1);
  });

  test("an unsure send is written as done: something may have reached a customer", async () => {
    const store = memory();
    const sends = fakeSends({ text: () => ({ state: "unsure", why: "no answer came back" }) });
    const deps = { store, reads: reads(), sends };
    const first = await ask("chase Maria's quote", {
      ...deps,
      model: scripted(call("send_message", { ...CHASE, names: ["Maria Lopez"] })).model,
    });
    await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(store.actions.map((a) => a.tool)).toEqual(["send_message"]);
  });
});

describe("sending a quote", () => {
  const Q = { name: "Maria Lopez", email: null, service: "Full Detail", size: "car" };
  const lines = buildDraftLines("Full Detail", "car", MAP, CATALOG_SNAPSHOT);
  const t = totals(lines);

  test("he is shown who, the address, each line, the tax and the total; then one yes sends it", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends };
    const first = await ask("send Maria a quote for a full detail on her car", {
      ...deps,
      model: scripted(call("send_quote", Q)).model,
    });
    expect(first.asked).toBe(true);
    expect(sends.log).toEqual([]);
    expect(first.text).toContain("Send this quote to Maria Lopez at maria@example.com, by email");
    expect(first.text).toContain(`${lines[0]!.name}: ${formatCents(lines[0]!.unitCents!)}`);
    expect(first.text).toContain(`State tax: ${formatCents(t.tax)}`);
    expect(first.text).toContain(`Total: ${formatCents(t.total)}`);
    expect(first.text).toContain("No deposit is asked for.");
    expect(first.text).not.toContain("is added to Wave");
    expect(first.text).toContain(QUOTE_GOES);
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(sends.log).toEqual([
      `quote maria@example.com ${lines[0]!.productId}:${lines[0]!.unitCents}:${lines[0]!.taxId}`,
    ]);
    expect(r.text).toBe(
      `Sent Maria Lopez the quote (107) for ${formatCents(t.total)}, to maria@example.com.`,
    );
    expect(store.sends).toHaveLength(1);
    expect(store.sends[0]).toMatchObject({
      kind: "quote",
      channel: "email",
      recipient: "maria@example.com",
      basis: "owner_sent_quote",
      outcome: "sent",
      waveId: "est-1",
    });
    expect(store.sends[0]?.body).toContain(`Total: ${formatCents(t.total)}`);
  });

  test("a service with no price on his list is refused and named, with no number and no question", async () => {
    for (const service of ["Ceramic Coating", "Window Tint", "Full Detail + Ceramic Coating"]) {
      const store = memory();
      const sends = fakeSends();
      const r = await ask(`quote Maria for ${service}`, {
        model: scripted(
          call("send_quote", { ...Q, service }),
          say("There is no price on your list for that."),
        ).model,
        store,
        sends,
      });
      expect(r.asked).toBe(false);
      expect(store.calls[0]).toMatchObject({ tool: "send_quote", outcome: "error" });
      expect(store.calls[0]?.error).toContain("There is no price on your list for");
      expect(store.calls[0]?.error).not.toMatch(/\$\d/);
      expect(sends.log).toEqual([]);
    }
    // The three-row size of a service that is priced for smaller cars.
    const store = memory();
    await ask("quote Maria a full detail, three-row", {
      model: scripted(call("send_quote", { ...Q, size: "xl" }), say("No price for that size."))
        .model,
      store,
      reads: fakeReads({
        priceMap: async () =>
          MAP.map((r) =>
            r.service === "Full Detail" && r.size === "xl"
              ? { ...r, pricing_mode: "manual", wave_product_id: null, label: "Full Detail" }
              : r,
          ),
      }),
    });
    expect(store.calls[0]?.error).toContain("There is no price on your list for Full Detail");
  });

  test("the price is the live list's, not the kept copy's: a price changed in Wave is the one he is shown", async () => {
    const id = lines[0]!.productId!;
    const live = { ...CATALOG_SNAPSHOT, [id]: { ...CATALOG_SNAPSHOT[id]!, unitPrice: "1234.56" } };
    const r = await ask("quote Maria a full detail", {
      model: scripted(call("send_quote", Q)).model,
      store: memory(),
      reads: fakeReads({ priceList: async () => live }),
    });
    expect(r.asked).toBe(true);
    expect(r.text).toContain(`${lines[0]!.name}: $1,234.56`);
    expect(r.text).not.toContain(formatCents(lines[0]!.unitCents!));
  });

  test("if his price list can't be read, nothing is quoted: there is no stand-in", async () => {
    const store = memory();
    await ask("quote Maria a full detail", {
      model: scripted(call("send_quote", Q), say("Wave could not be read.")).model,
      store,
      reads: fakeReads({
        priceList: async () => {
          throw new Error("Couldn't read Wave just now");
        },
      }),
    });
    expect(store.calls[0]).toMatchObject({
      outcome: "error",
      error: "Couldn't read Wave just now",
    });
    expect(store.questions).toEqual([]);
  });

  test("a price he says aloud has nowhere to go, and the size is never guessed", async () => {
    const store = memory();
    await ask("quote Maria ceramic at $1,200", {
      model: scripted(
        call("send_quote", { ...Q, service: "Ceramic Coating", price: "1200" }),
        call("send_quote", { name: "Maria Lopez", email: null, service: "Full Detail" }, "c2"),
        say("Which size is the car?"),
      ).model,
      store,
    });
    expect(store.calls.map((c) => c.outcome)).toEqual(["error", "refused"]);
    expect(store.questions).toEqual([]);
  });

  test("someone new to Wave needs an address from him, and he is told they will be added", async () => {
    const store = memory();
    await ask("quote Dan Reyes a full detail", {
      model: scripted(call("send_quote", { ...Q, name: "Dan Reyes" }), say("What is his email?"))
        .model,
      store,
    });
    expect(store.calls[0]?.error).toContain("no email address was given");
    const r = await ask("quote Dan Reyes a full detail, dan@example.com", {
      model: scripted(call("send_quote", { ...Q, name: "Dan Reyes", email: "dan@example.com" }))
        .model,
      store: memory(),
    });
    expect(r.asked).toBe(true);
    expect(r.text).toContain("Dan Reyes is added to Wave as a customer.");
  });

  test("held back by the test list, switched off, or on hold: nothing is put forward", async () => {
    const off = { textsOn: true, quotesOn: true, phoneClear: () => true, emailClear: () => true };
    const cases: [Partial<AssistantReads>, string][] = [
      [{ sendCheck: async () => ({ ...off, emailClear: () => false }) }, "isn't on the test list"],
      [{ sendCheck: async () => ({ ...off, quotesOn: false }) }, "switched off"],
      [
        {
          holds: async () => [
            {
              name: "Full Detail",
              matchWords: [],
              reason: "Testing.",
              onHold: true,
              changedAt: "2026-12-01T00:00:00Z",
            },
          ],
        },
        "Nothing was sent",
      ],
    ];
    for (const [over, why] of cases) {
      const store = memory();
      const sends = fakeSends();
      const r = await ask("quote Maria a full detail", {
        model: scripted(call("send_quote", Q), say("Not sent.")).model,
        store,
        sends,
        reads: fakeReads(over),
      });
      expect({ why, asked: r.asked }).toEqual({ why, asked: false });
      expect(store.calls[0]?.error).toContain(why);
      expect(sends.log).toEqual([]);
    }
  });

  test("Wave turning it down after his yes is said as not sent, with what Wave left behind", async () => {
    const store = memory();
    const sends = fakeSends({
      quote: () => ({
        state: "unsure",
        why: "Wave gave no clear answer. An unsent quote may be sitting in Wave. Nothing was emailed",
      }),
    });
    const deps = { store, sends };
    const first = await ask("quote Maria a full detail", {
      ...deps,
      model: scripted(call("send_quote", Q)).model,
    });
    const r = await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(r.text).toBe(
      "The quote was not sent to Maria Lopez: Wave gave no clear answer. An unsent quote may be sitting in Wave. Nothing was emailed.",
    );
    expect(store.sends[0]).toMatchObject({ outcome: "unsure", waveId: null });
  });
});

describe("one question for a mixed message", () => {
  test("a booking and a text asked for together are one question, each with its own warning, once", async () => {
    const store = memory();
    const sends = fakeSends();
    const calendar = fakeCalendar();
    const deps = { store, sends, calendar, reads: reads() };
    const first = await ask("book Maria Tuesday at 10 for 3 hours and chase her quote", {
      ...deps,
      model: scripted({
        text: "",
        calls: [
          {
            id: "a",
            name: "book_appointment",
            arguments: JSON.stringify({
              name: "Maria Lopez",
              service: "Full Detail",
              date: "2026-12-22",
              time: "10:00",
              hours: 3,
            }),
          },
          {
            id: "b",
            name: "send_message",
            arguments: JSON.stringify({ ...CHASE, names: ["Maria Lopez"] }),
          },
        ],
      }).model,
    });
    expect(first.text).toContain("That is 2 things:");
    expect(first.text.match(/The customer will be messaged automatically/g)).toHaveLength(1);
    expect(first.text.split(TEXTS_CHARGED)).toHaveLength(2);
    expect(first.text).toContain("Say yes to do all 2.");
    await ask("yes", { ...deps, model: scripted().model }, first.conversationId);
    expect(calendar.log).toHaveLength(1);
    expect(sends.log).toHaveLength(1);
  });
});

describe("one yes is for the whole question", () => {
  test("if any part has changed since he was asked, no part is run", async () => {
    const store = memory();
    const sends = fakeSends();
    const calendar = fakeCalendar();
    const first = await ask("book Maria Tuesday at 10 for 3 hours and chase her quote", {
      store,
      sends,
      calendar,
      reads: reads(),
      model: scripted({
        text: "",
        calls: [
          {
            id: "a",
            name: "send_message",
            arguments: JSON.stringify({ ...CHASE, names: ["Maria Lopez"] }),
          },
          {
            id: "b",
            name: "book_appointment",
            arguments: JSON.stringify({
              name: "Maria Lopez",
              service: "Full Detail",
              date: "2026-12-22",
              time: "10:00",
              hours: 3,
            }),
          },
        ],
      }).model,
    });
    expect(first.asked).toBe(true);
    // Maria is no longer on file by the time he says yes: the booking no longer reads the same.
    const r = await ask(
      "yes",
      {
        store,
        sends,
        calendar,
        model: scripted().model,
        reads: reads({ people: async () => [] }),
      },
      first.conversationId,
    );
    expect(r.text).toBe(CHANGED_SINCE_ASKED);
    expect(sends.log).toEqual([]);
    expect(calendar.log).toEqual([]);
    expect(store.sends).toEqual([]);
    expect(store.calls.at(-1)).toMatchObject({ tool: "confirm_check", outcome: "refused" });
  });
});

describe("wording and counting", () => {
  test("a text is one charged part up to 160 plain characters, and more beyond", () => {
    expect(textParts("a".repeat(160))).toBe(1);
    expect(textParts("a".repeat(161))).toBe(2);
    expect(textParts("a".repeat(306))).toBe(2);
    expect(textParts("a".repeat(307))).toBe(3);
    // One unusual character and the whole text is counted in shorter parts.
    expect(textParts(`${"a".repeat(69)}✓`)).toBe(1);
    expect(textParts(`${"a".repeat(70)}✓`)).toBe(2);
  });

  test("the new fixed sentences are plain: no exclamation marks, no banned words, no named software", () => {
    const BANNED =
      /leveraged|spearheaded|utilized|synergy|passionate|results-driven|thought leader|!/i;
    const NAMES = /\bAI\b|assistant|GPT|OpenAI|Lovable|GoHighLevel|HighLevel|chatbot|\bbot\b|CRM/i;
    for (const s of [
      TEXTS_CHARGED,
      QUOTE_GOES,
      SENT_STAYS_SENT,
      NOTHING_SENT,
      FIGURE_IN_TEXT,
      CHANGED_SINCE_ASKED,
    ]) {
      expect({ s, bad: BANNED.test(s) }).toEqual({ s, bad: false });
      expect({ s, named: NAMES.test(s) }).toEqual({ s, named: false });
    }
  });
});

test("a reason that already ends its sentence is not given a second full stop", () => {
  expect(stop("An unsent quote 378 is sitting in Wave. Delete it there.")).toBe(
    "An unsent quote 378 is sitting in Wave. Delete it there.",
  );
  expect(stop("Wave would not take it")).toBe("Wave would not take it.");
  const src = readFileSync(
    join(import.meta.dir, "../src/server/assistant/tools/send.server.ts"),
    "utf8",
  );
  // No line may glue a full stop straight onto a reason again.
  expect(src).not.toMatch(/why\}\./);
});
