// Answering a question the app asked. On 1 Jan 2027 the owner built a real
// quote, was told "Say the word and it goes to their email", typed "Send"
// three times and never got out: "Send" was not taken as a yes, so each one
// was read as a new request and the same $405.18 quote was built and asked
// again. These tests hold the two fixes: the question names its answer, and a
// reply to an open question never gets the same thing asked a second time.
// Everything here is offline: nothing reaches Wave or a customer.
import { describe, expect, test } from "bun:test";
import {
  AGAIN_WORDS,
  CANT_CHECK_SENT,
  CONFIRM_FRESH_MS,
  LEFT_AS_WAS,
  REPEAT_WINDOW_MS,
  agoWords,
  alreadyWent,
  asksAgain,
  bareGoAhead,
  STALE_YES,
  answerTo,
  askOnce,
  isNo,
  isYes,
  stillWaiting,
} from "../src/lib/assistant/contract";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import { TOOLS, sameHeld } from "../src/server/assistant/registry.server";
import {
  MAP,
  NOW,
  ask,
  call,
  fakeCalendar,
  fakeReads,
  fakeSends,
  memory,
  say,
  scripted,
  type Memory,
} from "./assistant-kit";

const reads = () => fakeReads({ priceList: async () => CATALOG_SNAPSHOT });
/** The call the model made for him that morning. */
const quote = (service = "Full detail", over: Record<string, unknown> = {}) =>
  call("send_quote", {
    name: "vanessa",
    email: "Vgoode916@gmail.com",
    size: "suv",
    lines: [{ service, price: null, use: null }],
    discount: null,
    ...over,
  });
const FIRST = "Send vanessa, good a estimate for a suv Full detail. Vgoode916@gmail.com";
const SUV = MAP.find((m) => m.service === "Full Detail" && m.size === "suv")!.wave_product_id!;
const SUV_NAME = CATALOG_SNAPSHOT[SUV]!.name;
/** A model that builds the same quote every time it is asked anything, as it did that morning. */
const rebuilds = (times: number) =>
  scripted(...Array.from({ length: times }, () => [quote(), say("ignored")]).flat());
/** The app's replies in a conversation, oldest first. */
const replies = (store: Memory) =>
  store.messages.filter((m) => m.role === "assistant").map((m) => m.body);
const asked = (store: Memory) => store.questions.filter((q) => q.kind === "asked");

/** A conversation with his quote built and the question open. */
async function open() {
  const store = memory();
  const sends = fakeSends();
  const deps = { store, sends, reads: reads() };
  const first = await ask(FIRST, { ...deps, ...scripted(quote(), say("ignored")) });
  expect(first.asked).toBe(true);
  return { store, sends, deps, first, id: first.conversationId };
}

describe("the question names its answer", () => {
  test("a quote's question says what to reply to send it and what to reply to drop it", async () => {
    const { first } = await open();
    expect(first.text).toContain(`${SUV_NAME}: `);
    expect(first.text.split("\n").at(-1)).toBe(
      "Reply yes and it goes to their email. Reply no and nothing happens.",
    );
  });

  test("no question of any kind asks for 'the word'", () => {
    const confirm = TOOLS.flatMap((t) => (t.permission === "confirm" ? [t] : []));
    expect(confirm.length).toBeGreaterThan(0);
    const questions = [
      ...confirm.map((t) => askOnce(["One thing."], [t.footer], t.closing)),
      askOnce(["One thing."]),
      askOnce(["One thing.", "Another."]),
      stillWaiting(),
      stillWaiting("it's booked"),
      stillWaiting(undefined, 2),
    ];
    for (const q of questions) {
      expect(q).not.toMatch(/the word|say so|magic/i);
      expect(q).toMatch(/Reply yes and [^.]+\. Reply no and nothing happens\.$/);
    }
    // Every confirm tool says what its yes does, in its own words.
    for (const t of confirm) expect(t.closing).toBeTruthy();
  });
});

describe("his own conversation, 1 Jan 2027", () => {
  test("his messages in order: the quote goes on the first 'Send', once, and the model is not asked", async () => {
    const { store, sends, deps, id } = await open();
    const unused = scripted(say("never"));
    const sent = await ask("Send", { ...deps, ...unused }, id);
    expect(unused.seen).toHaveLength(0);
    expect(sends.log[0]).toStartWith(`quote Vgoode916@gmail.com ${SUV}:38000:`);
    expect(sends.log).toHaveLength(1);
    expect(sent.text).toStartWith("Sent vanessa the quote");
    expect(sent.text).toContain("Vgoode916@gmail.com");
    expect(asked(store)).toHaveLength(1);
    expect(store.questions.at(-1)).toMatchObject({ kind: "yes" });
  });

  test("from where he was stuck: after the in-shop answer, the first 'Send' sends it", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads() };
    // 14:46:15, the app asked him which full detail. Nothing was held.
    const which = await ask(FIRST, {
      ...deps,
      ...scripted(say("Is this an in-shop detail or a mobile detail?")),
    });
    expect(which.asked).toBe(false);
    // 14:46:31 "In shop": the quote is built and he is asked.
    const built = await ask(
      "In shop",
      { ...deps, ...scripted(quote(SUV_NAME), say("ignored")) },
      which.conversationId,
    );
    expect(built.asked).toBe(true);
    expect(sends.log).toEqual([]);
    // 14:46:49 "Send".
    const unused = scripted(say("never"));
    const sent = await ask("Send", { ...deps, ...unused }, which.conversationId);
    expect(unused.seen).toHaveLength(0);
    expect(sends.log).toHaveLength(1);
    expect(sends.log[0]).toStartWith(`quote Vgoode916@gmail.com ${SUV}:`);
    expect(sent.text).toStartWith("Sent vanessa the quote");
    expect(replies(store).filter((r) => r.includes(`${SUV_NAME}: `))).toHaveLength(1);
  });
});

describe("the same thing is never asked twice in a row", () => {
  const ODD = [
    "Sned",
    "fire away then lol",
    "the word",
    "what word",
    "abracadabra",
    "please",
    "send vanessa the estimate",
    "hmm",
    "looks good",
    "ok wait",
    "?",
    "yes no",
  ];
  test("whatever he replies, and even if the same quote is built again, no two replies running are the same question", async () => {
    const { store, sends, deps, first, id } = await open();
    const model = rebuilds(ODD.length);
    for (const said of ODD) {
      const r = await ask(said, { ...deps, model: model.model }, id);
      // Nothing goes on a reply that was not a yes.
      expect({ said, sent: sends.log }).toEqual({ said, sent: [] });
      // The quote is not laid out again: he gets one short line saying how to answer.
      expect({ said, text: r.text }).toEqual({
        said,
        text: stillWaiting("it goes to their email"),
      });
      expect(r.asked).toBe(true);
    }
    const said = replies(store);
    expect(said[0]).toBe(first.text);
    // The invariant that would have caught it: the built quote appears once,
    // and no reply repeats a question that lays out the same held thing.
    expect(said.filter((r) => r.includes(`${SUV_NAME}: `))).toHaveLength(1);
    for (let i = 1; i < said.length; i++)
      expect(said[i]!.includes("Total:") && said[i - 1]!.includes("Total:")).toBe(false);
    // One question on record, still open, never re-recorded.
    expect(asked(store)).toHaveLength(1);
    expect(store.questions).toHaveLength(1);
    // And it is still his to answer: one plain word sends it, once.
    const sent = await ask("send it", { ...deps, ...scripted(say("never")) }, id);
    expect(sends.log).toHaveLength(1);
    expect(sent.text).toStartWith("Sent vanessa the quote");
  });

  test("recorded questions: two running for one conversation are never the same held thing", async () => {
    const { store, deps, id } = await open();
    const model = rebuilds(3);
    for (const said of ["Sned", "send vanessa the estimate", "again"])
      await ask(said, { ...deps, model: model.model }, id);
    const rows = asked(store);
    for (let i = 1; i < rows.length; i++)
      expect(sameHeld(rows[i - 1]!.actions, rows[i]!.actions)).toBe(false);
    expect(rows).toHaveLength(1);
  });

  test("a reaction is asked about in one line without building anything", async () => {
    const { sends, deps, id } = await open();
    for (const said of ["looks good", "cool", "Perfect!", "hmm", "ok wait", "yes no"]) {
      const unused = scripted(say("never"));
      const r = await ask(said, { ...deps, ...unused }, id);
      expect({ said, model: unused.seen.length }).toEqual({ said, model: 0 });
      expect(r.text).toBe(stillWaiting("it goes to their email"));
    }
    expect(sends.log).toEqual([]);
  });

  test("a different quote takes the place of the first: the old question is closed and the yes sends the new one", async () => {
    const { store, sends, deps, id } = await open();
    const other = await ask(
      "make it for a car instead",
      { ...deps, ...scripted(quote("Full detail", { size: "car" }), say("ignored")) },
      id,
    );
    expect(other.asked).toBe(true);
    expect(other.text).toContain("Total:");
    expect(store.questions.map((q) => q.kind)).toEqual(["asked", "dropped", "asked"]);
    await ask("Send", { ...deps, ...scripted(say("never")) }, id);
    const car = MAP.find((m) => m.service === "Full Detail" && m.size === "car")!.wave_product_id!;
    expect(sends.log).toHaveLength(1);
    expect(sends.log[0]).toStartWith(`quote Vgoode916@gmail.com ${car}:`);
  });

  test("a new request that holds nothing closes the question, so a later yes sends nothing", async () => {
    const { store, sends, deps, id } = await open();
    await ask("what's on tomorrow", { ...deps, ...scripted(say("Nothing booked.")) }, id);
    expect(store.questions.map((q) => q.kind)).toEqual(["asked", "dropped"]);
    await ask("yes", { ...deps, ...scripted(say("Yes to what?")) }, id);
    expect(sends.log).toEqual([]);
  });
});

describe("what counts as a yes and what counts as a no", () => {
  const YES = [
    "yes",
    "yep",
    "yeah",
    "yup",
    "send",
    "send it",
    "go",
    "go ahead",
    "do it",
    "ok",
    "okay",
    "sure",
    "confirm",
    "fire it away",
    "ship it",
    "Send",
    "SEND",
    "Send.",
    "send it!",
    "Yes!!",
    "OK.",
    "Okay, send it",
    "yes please",
    "yeah go ahead",
    "yes, send it",
    "ok send it now",
    "send it out",
    "send it off",
    "fire away",
    "go for it",
    "confirmed",
    "yessir",
    "y",
    "k",
    "Go ahead and send it",
    "send it to her",
    "email it",
    "SEND IT TO HER EMAIL",
    "send it thanks",
    "👍",
    "Yes 👍",
    "let’s go",
    "do it bro",
    "please do",
  ];
  const NO = [
    "no",
    "nope",
    "stop",
    "cancel",
    "don't",
    "wait",
    "hold on",
    "No.",
    "NO",
    "nah",
    "Don’t",
    "dont",
    "do not",
    "don't send it",
    "cancel it",
    "cancel that",
    "hold up",
    "hang on",
    "not yet",
    "not now",
    "never mind",
    "nvm",
    "forget it",
    "scrap it",
    "drop it",
    "no thanks",
    "no, wait",
    "Wait!",
    "stop stop",
    "👎",
    "no don't",
  ];
  /** A new request, not an answer: it must never send and never cancel by itself. */
  const NEITHER = [
    "yes but only Maria",
    "yes tomorrow",
    "yes and refund him",
    "send it to Sam instead",
    "send vanessa a quote",
    "cancel Maria",
    "no, make it $350",
    "ok but take 10% off",
    "book it",
    "move it",
    "text them",
    "what's the total",
    "in shop",
    "",
  ];

  for (const said of YES)
    test(`"${said}" sends it`, async () => {
      const { sends, deps, id } = await open();
      const unused = scripted(say("never"));
      const r = await ask(said, { ...deps, ...unused }, id);
      expect(unused.seen).toHaveLength(0);
      expect(sends.log).toHaveLength(1);
      expect(r.text).toStartWith("Sent vanessa the quote");
    });

  for (const said of NO)
    test(`"${said}" drops it`, async () => {
      const { store, sends, deps, id } = await open();
      const unused = scripted(say("never"));
      const r = await ask(said, { ...deps, ...unused }, id);
      expect(unused.seen).toHaveLength(0);
      expect(r.text).toBe(LEFT_AS_WAS);
      expect(sends.log).toEqual([]);
      expect(store.questions.at(-1)).toMatchObject({ kind: "no" });
      // And it stays dropped: a yes afterwards has nothing to send.
      await ask("yes", { ...deps, ...scripted(say("Yes to what?")) }, id);
      expect(sends.log).toEqual([]);
    });

  test("a new request is neither, and on its own sends nothing", () => {
    for (const said of NEITHER) {
      expect({ said, yes: isYes(said), no: isNo(said) }).toEqual({ said, yes: false, no: false });
      expect({ said, is: answerTo(said, ["email"]) }).toEqual({ said, is: "other" });
    }
  });

  test("no reply is both a yes and a no", () => {
    for (const said of [...YES, ...NO, ...NEITHER]) expect(isYes(said) && isNo(said)).toBe(false);
  });

  test("a thing's own verb is a yes to that thing only", () => {
    expect(answerTo("book it", ["book"])).toBe("yes");
    expect(answerTo("ok book it in", ["book"])).toBe("yes");
    expect(answerTo("move it", ["move"])).toBe("yes");
    expect(answerTo("text them", ["text"])).toBe("yes");
    expect(answerTo("email it", ["email"])).toBe("yes");
    expect(answerTo("take it off", ["remove"])).toBe("yes");
    // Not to another kind of thing, and not when two kinds are held together.
    expect(answerTo("book it", ["email"])).toBe("other");
    expect(answerTo("email it", ["text"])).toBe("other");
    expect(answerTo("book it", ["book", "text"])).toBe("other");
    expect(answerTo("book it", [])).toBe("other");
    // "Cancel it" about a cancellation could mean either: he is asked which.
    expect(answerTo("cancel it", ["remove"])).toBe("unclear");
    expect(answerTo("cancel", ["remove"])).toBe("unclear");
    expect(answerTo("cancel it", ["email"])).toBe("no");
    expect(answerTo("no", ["remove"])).toBe("no");
    expect(answerTo("yes", ["remove"])).toBe("yes");
  });

  test("'cancel it' about a held cancellation neither cancels the appointment nor drops the question", async () => {
    const store = memory();
    const calendar = fakeCalendar();
    const first = await ask("Cancel Maria", {
      store,
      calendar,
      ...scripted(call("cancel_appointment", { name: "Maria Lopez", date: null }), say("ignored")),
    });
    expect(first.asked).toBe(true);
    const r = await ask(
      "cancel it",
      { store, calendar, ...scripted(say("never")) },
      first.conversationId,
    );
    expect(r.text).toBe(stillWaiting("it comes off the calendar"));
    expect(calendar.log).toEqual([]);
    await ask("yes", { store, calendar, ...scripted(say("never")) }, first.conversationId);
    expect(calendar.log).toHaveLength(1);
  });

  test("the ten minutes still hold: a 'send' after that sends nothing", async () => {
    const { sends, deps, id } = await open();
    const late = await ask(
      "Send",
      { ...deps, now: NOW + CONFIRM_FRESH_MS + 1, ...scripted(say("never")) },
      id,
    );
    expect(late.text).toBe(STALE_YES);
    expect(sends.log).toEqual([]);
  });

  test("not being sure does not buy more time: the question keeps the clock it started on", async () => {
    const { sends, deps, id } = await open();
    await ask(
      "hmm",
      { ...deps, now: NOW + CONFIRM_FRESH_MS - 1000, ...scripted(say("never")) },
      id,
    );
    const late = await ask(
      "yes",
      { ...deps, now: NOW + CONFIRM_FRESH_MS + 1, ...scripted(say("never")) },
      id,
    );
    expect(late.text).toBe(STALE_YES);
    expect(sends.log).toEqual([]);
  });
});

// One quote is one email. The morning's fix made "Send", "go" and "do it" count
// as a yes. His habit when he thinks nothing happened is to type the word
// again, and he did it three times on 1 Jan 2027. Once the word is understood,
// a second "Send" must not become a second email to a customer.
describe("a quote that has gone is not sent again on a bare word", () => {
  const MIN = 60_000;
  const went = (agoMs: number) =>
    alreadyWent({ name: "vanessa", email: "Vgoode916@gmail.com", agoMs, state: "sent" });

  test("his own shape: the quote, a yes, then 'Send' twice more: exactly one email", async () => {
    const { store, sends, deps, id } = await open();
    const sent = await ask("Send", { ...deps, ...scripted(say("never")) }, id);
    expect(sent.text).toStartWith("Sent vanessa the quote");
    expect(sends.log).toHaveLength(1);
    // He types it again. The model does what it did that morning: builds the same quote.
    const second = await ask("Send", { ...deps, ...rebuilds(1), now: NOW + 2 * MIN }, id);
    expect(second.text).toBe(went(2 * MIN));
    expect(second.text).toBe(
      `That quote already went to vanessa at Vgoode916@gmail.com, 2 minutes ago. Nothing was sent again. To send it again, say "send it again".`,
    );
    expect(second.asked).toBe(false);
    const third = await ask("Send", { ...deps, ...rebuilds(1), now: NOW + 3 * MIN }, id);
    expect(third.text).toBe(went(3 * MIN));
    expect(third.asked).toBe(false);
    // One email, one question ever asked, and nothing left open for a later yes to run.
    expect(sends.log).toHaveLength(1);
    expect(asked(store)).toHaveLength(1);
    expect(await store.openQuestion(id, store.conversations[0]!.ownerId)).toBeNull();
    const fourth = await ask("yes", { ...deps, ...scripted(say("Yes to what?")) }, id);
    expect(fourth.asked).toBe(false);
    expect(sends.log).toHaveLength(1);
    // Each refusal is on the record.
    expect(store.calls.filter((c) => c.tool === "repeat_check")).toHaveLength(2);
  });

  test("every go-ahead word, typed after it has gone, with a model that rebuilds it every time: still one email", async () => {
    const words = [
      "yes",
      "yep",
      "yeah",
      "yup",
      "send",
      "Send",
      "SEND IT",
      "send it",
      "go",
      "go ahead",
      "do it",
      "ok",
      "okay",
      "sure",
      "confirm",
      "fire it away",
      "ship it",
      "👍",
      "send it to her",
      "email it",
      "looks good",
      "send the quote",
      "did it go? send it",
      FIRST,
    ];
    for (const word of words) {
      const { sends, deps, id } = await open();
      await ask("yes", { ...deps, ...scripted(say("never")) }, id);
      for (let i = 1; i <= 3; i++) {
        const r = await ask(word, { ...deps, ...rebuilds(1), now: NOW + i * MIN }, id);
        expect({ word, text: r.text, asked: r.asked }).toEqual({
          word,
          text: went(i * MIN),
          asked: false,
        });
      }
      expect({ word, emails: sends.log.length }).toEqual({ word, emails: 1 });
    }
  });

  test("the same quote asked for in a new conversation is caught too: the record is the shop's, not the chat's", async () => {
    const { sends, deps, id } = await open();
    await ask("Send", { ...deps, ...scripted(say("never")) }, id);
    const fresh = await ask(FIRST, { ...deps, ...rebuilds(1), now: NOW + 5 * MIN });
    expect(fresh.conversationId).not.toBe(id);
    expect(fresh.text).toBe(went(5 * MIN));
    expect(sends.log).toHaveLength(1);
  });

  test("asked in two conversations, sent from one: the yes still waiting in the other does not send it twice", async () => {
    const a = await open();
    const b = await ask(FIRST, { ...a.deps, ...rebuilds(1) });
    expect(b.asked).toBe(true);
    await ask("yes", { ...a.deps, ...scripted(say("never")) }, b.conversationId);
    expect(a.sends.log).toHaveLength(1);
    const late = await ask("yes", { ...a.deps, ...scripted(say("never")), now: NOW + MIN }, a.id);
    expect(late.text).toBe(went(MIN));
    expect(a.sends.log).toHaveLength(1);
  });

  test("an email that may or may not have gone is not tried again on a bare word either", async () => {
    const store = memory();
    const sends = fakeSends({ quote: () => ({ state: "unsure", why: "no clear answer" }) });
    const deps = { store, sends, reads: reads() };
    const first = await ask(FIRST, { ...deps, ...scripted(quote(), say("ignored")) });
    await ask("Send", { ...deps, ...scripted(say("never")) }, first.conversationId);
    expect(sends.log).toHaveLength(1);
    const r = await ask("Send", { ...deps, ...rebuilds(1), now: NOW + MIN }, first.conversationId);
    expect(r.text).toBe(
      `That quote to vanessa at Vgoode916@gmail.com may already have gone, 1 minute ago: no clear answer came back at the time. Nothing was sent again. Check with them first; to send it again anyway, say "send it again".`,
    );
    expect(sends.log).toHaveLength(1);
  });

  test("one that may not have gone can be sent when he asks for it again in so many words, with its own yes", async () => {
    const store = memory();
    let n = 0;
    const sends = fakeSends({
      quote: () =>
        n++ === 0
          ? { state: "unsure", why: "no clear answer" }
          : { state: "sent", waveId: "e", number: "1" },
    });
    const deps = { store, sends, reads: reads() };
    const first = await ask(FIRST, { ...deps, ...scripted(quote(), say("x")) });
    const id = first.conversationId;
    await ask("Send", { ...deps, ...scripted(say("never")) }, id);
    // A bare word is still refused.
    expect((await ask("Send", { ...deps, ...rebuilds(1) }, id)).asked).toBe(false);
    // The words he was told to say get the quote built and asked about, not sent.
    store.clock = () => NOW + 60_000;
    const again = await ask("send it again", { ...deps, ...rebuilds(1), now: NOW + 60_000 }, id);
    expect(again.asked).toBe(true);
    expect(sends.log).toHaveLength(1);
    await ask("yes", { ...deps, ...scripted(say("never")), now: NOW + 70_000 }, id);
    expect(sends.log).toHaveLength(2);
  });

  test("a send left unfinished on the record stops a bare word, but not him asking for it again", async () => {
    const { store, sends, deps, id } = await open();
    await ask("no", { ...deps, ...scripted(say("never")) }, id);
    await store.startSend({
      conversationId: id,
      messageId: null,
      ownerId: store.conversations[0]!.ownerId,
      kind: "quote",
      channel: "email",
      recipientName: "vanessa",
      recipient: "Vgoode916@gmail.com",
      body: "",
      basis: "owner_sent_quote",
      detail: (asked(store)[0]!.actions[0]!.plan as { detail: unknown }).detail,
      outcome: "started",
      reason: null,
    });
    const later = NOW + 10 * MIN;
    const bare = await ask("Send", { ...deps, ...rebuilds(1), now: later }, id);
    expect(bare.asked).toBe(false);
    expect(bare.text).toContain("may already have gone, 10 minutes ago");
    const again = await ask("send it again", { ...deps, ...rebuilds(1), now: later }, id);
    expect(again.asked).toBe(true);
    expect(sends.log).toEqual([]);
  });

  test("a bare word never rebuilds a quote that went, however long ago the record shows it", async () => {
    const { sends, deps, id } = await open();
    await ask("Send", { ...deps, ...scripted(say("never")) }, id);
    const days = NOW + 3 * REPEAT_WINDOW_MS;
    const r = await ask("send", { ...deps, ...rebuilds(1), now: days }, id);
    expect(r.asked).toBe(false);
    expect(r.text).toContain("already went to vanessa at Vgoode916@gmail.com, 3 days ago");
    expect(sends.log).toHaveLength(1);
  });

  test("one still going out (two taps a second apart) is not started a second time", async () => {
    const { store, sends, deps, id } = await open();
    // The first yes has been recorded and its send is in flight: started, not finished.
    await store.startSend({
      conversationId: id,
      messageId: null,
      ownerId: store.conversations[0]!.ownerId,
      kind: "quote",
      channel: "email",
      recipientName: "vanessa",
      recipient: "vgoode916@GMAIL.com",
      body: "",
      basis: "owner_sent_quote",
      detail: (asked(store)[0]!.actions[0]!.plan as { detail: unknown }).detail,
      outcome: "started",
      reason: null,
    });
    const r = await ask("yes", { ...deps, ...scripted(say("never")) }, id);
    expect(r.text).toBe(
      "That quote to vanessa at Vgoode916@gmail.com is going out right now. Nothing was sent twice.",
    );
    expect(sends.log).toEqual([]);
  });

  test("a quote that did not go is not 'already sent': held back or failed, he can send it", async () => {
    for (const state of ["held", "failed", "off"] as const) {
      const store = memory();
      let n = 0;
      const sends = fakeSends({
        quote: () =>
          n++ === 0 ? { state, why: "it did not go" } : { state: "sent", waveId: "e", number: "1" },
      });
      const deps = { store, sends, reads: reads() };
      const first = await ask(FIRST, { ...deps, ...scripted(quote(), say("x")) });
      await ask("Send", { ...deps, ...scripted(say("never")) }, first.conversationId);
      const again = await ask(FIRST, { ...deps, ...rebuilds(1) }, first.conversationId);
      expect({ state, asked: again.asked }).toEqual({ state, asked: true });
      await ask("Send", { ...deps, ...scripted(say("never")) }, first.conversationId);
      expect(sends.log).toHaveLength(2);
    }
  });

  test("a different quote to the same address the same day is asked about as a likely second one; a day later it is an ordinary quote", async () => {
    const { sends, deps, id } = await open();
    await ask("Send", { ...deps, ...scripted(say("never")) }, id);
    const other = await ask(
      "and the same for a car",
      { ...deps, ...scripted(quote("Full detail", { size: "car" }), say("x")) },
      id,
    );
    // Since 1 Jan 2027 (tests/quote-twin.test.ts): held, and a bare yes does not send it.
    expect(other.asked).toBe(true);
    expect(other.text).toContain("This one is for the same email address, so I have not sent it.");
    expect(other.text).not.toContain("Reply yes");
    await ask("no", { ...deps, ...scripted(say("never")) }, id);
    const nextDay = await ask(
      FIRST,
      { ...deps, ...rebuilds(1), now: NOW + REPEAT_WINDOW_MS + MIN },
      id,
    );
    expect(nextDay.asked).toBe(true);
    expect(nextDay.text).toContain("Reply yes and it goes to their email.");
    expect(sends.log).toHaveLength(1);
  });

  test("if the record of what went can't be read, nothing is sent", async () => {
    const { store, sends, deps, id } = await open();
    store.failing.sentRead = true;
    const r = await ask("Send", { ...deps, ...scripted(say("never")) }, id);
    expect(r.text).toBe(CANT_CHECK_SENT);
    expect(sends.log).toEqual([]);
    const rebuilt = await ask(FIRST, { ...deps, ...rebuilds(1) }, id);
    expect(rebuilt.asked).toBe(false);
    expect(sends.log).toEqual([]);
  });

  test("what counts as asking for it again, and what never does", () => {
    expect(AGAIN_WORDS).toBe("send it again");
    for (const yes of [
      "send it again",
      "Send it again.",
      "SEND IT AGAIN",
      "resend",
      "resend it",
      "re-send it",
      "Re send it please",
      "send it once more",
      "send vanessa her quote again",
      "one more time",
      "email it again",
      "send another copy",
    ])
      expect({ said: yes, again: asksAgain(yes) }).toEqual({ said: yes, again: true });
    for (const no of [
      "send",
      "Send",
      "send it",
      "yes",
      "go",
      "ok",
      "do it",
      "👍",
      "don't send it again",
      "do not resend it",
      "never send that again",
      "not again",
      "send it to her",
    ])
      expect({ said: no, again: asksAgain(no) }).toEqual({ said: no, again: false });
    for (const bare of ["send", "Send it", "yes", "ok", "go ahead", "👍", "looks good", "email it"])
      expect({ said: bare, bare: bareGoAhead(bare) }).toEqual({ said: bare, bare: true });
    for (const more of ["send it again", "chase Maria's quote", "email Maria her quote"])
      expect({ said: more, bare: bareGoAhead(more) }).toEqual({ said: more, bare: false });
    expect(
      [0, 59_000, MIN, 59 * MIN, 60 * MIN, 25 * 60 * MIN, 49 * 60 * MIN].map(agoWords),
    ).toEqual([
      "just now",
      "just now",
      "1 minute ago",
      "59 minutes ago",
      "1 hour ago",
      "1 day ago",
      "2 days ago",
    ]);
  });
});
