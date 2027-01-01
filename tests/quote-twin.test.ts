// One job, one person, one quote. On 1 Jan 2027 two quotes for $405.18 went
// out four minutes apart: 390 under "Mrs. Goode" and 391 under "vanessa good",
// two customer records for one person. The rule that stops the same quote
// being emailed twice let both through, because each was a different quote to
// a different record. These tests hold the guard for that: a recent quote that
// is probably the same job for the same person is found before a new one is
// emailed, he is told what already went, and only "send it anyway" in so many
// words sends the second. Everything here is offline.
import { describe, expect, test } from "bun:test";
import {
  ANYWAY_WORDS,
  CANT_CHECK_RECENT,
  CONFIRM_FRESH_MS,
  LEFT_AS_WAS,
  STALE_YES,
  anywayWaiting,
  answerTo,
  isQuestion,
  saysAnyway,
  twinFact,
} from "../src/lib/assistant/contract";
import {
  TWIN_WINDOW_MS,
  earlierQuotes,
  sameName,
  twinOf,
  type EarlierQuote,
} from "../src/lib/assistant/quote-twin";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import type { SentQuote } from "../src/lib/owner/quotes";
import type { AssistantReads } from "../src/server/assistant/reads.server";
import { previewOf } from "../src/lib/owner/quote-preview";
import { NOW, ask, call, fakeReads, fakeSends, memory, say, scripted } from "./assistant-kit";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** The quote he asked for that morning, for whoever is named. */
const quote = (over: Record<string, unknown> = {}) =>
  call("send_quote", {
    name: "vanessa good",
    email: "Derrickgoode@gmail.com",
    size: "suv",
    lines: [{ service: "Full detail", price: null, use: null }],
    discount: null,
    ...over,
  });
const build = (over: Record<string, unknown> = {}) => scripted(quote(over), say("ignored"));
/** A quote Wave shows as sent. */
const inWave = (over: Partial<SentQuote> & { agoMs?: number } = {}): SentQuote => {
  const { agoMs = 4 * MIN, ...rest } = over;
  return {
    id: "wave-390",
    number: "390",
    customer: "Mrs. Goode",
    email: "Vgoode916@gmail.com",
    service: "Full Detail",
    phone: null,
    totalCents: 0,
    dueDate: "2027-01-31",
    events: [{ type: "sent", at: new Date(NOW - agoMs).toISOString() }],
    ...rest,
  };
};
const reads = (quotes: SentQuote[] = [], over: Partial<AssistantReads> = {}) =>
  fakeReads({
    priceList: async () => CATALOG_SNAPSHOT,
    books: async () => ({ quotes, testQuotes: [], payments: [], moneyNotes: [], quoteNotes: [] }),
    ...over,
  });
/** What the SUV full detail comes to on the test price list, read from a question and never worked out here. */
async function suvTotal(): Promise<number> {
  const store = memory();
  await ask("quote", { store, reads: reads(), ...build() });
  return (store.questions[0]!.actions[0]!.plan as { totalCents: number }).totalCents;
}
const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

describe("which names could be one person's", () => {
  test("the real pair, and every kind of difference that is still the same name", () => {
    for (const [a, b] of [
      ["Mrs. Goode", "vanessa good"],
      ["Vanessa Good", "vanessa good"],
      ["Vanessa  Good", "vanessa good"],
      ["O'Brien, Pat", "pat obrien"],
      ["José Núñez", "jose nunez"],
      ["Mr. Sam Ortiz", "Sam Ortiz"],
      ["Ms Dana Whitfield", "dana whitfield"],
      ["Vanessa", "Vanessa Good"],
      ["Good", "Vanessa Good"],
      ["Vanessa Good", "Vanessa Goode"],
      ["Vanesa Good", "Vanessa Good"],
      ["De La Cruz", "Delacruz"],
      ["V. Good", "Vanessa Good"],
      // One character is one character: he is asked, which costs him one line to answer.
      ["Sam Ortiz", "Pam Ortiz"],
    ] as const)
      expect({ a, b, same: sameName(a, b) }).toEqual({ a, b, same: true });
  });
  test("different people are different people", () => {
    for (const [a, b] of [
      ["Mike Torres", "Dana Whitfield"],
      ["Vanessa Good", "Vanessa Hill"],
      ["Ann Lee", "Ann Li"],
      ["Maria Lopez", "Mario Gomez"],
      ["Mrs.", "Vanessa Good"],
      ["", "Vanessa Good"],
    ] as const)
      expect({ a, b, same: sameName(a, b) }).toEqual({ a, b, same: false });
  });
});

describe("which recent quote counts", () => {
  const earlier = (over: Partial<EarlierQuote> = {}): EarlierQuote => ({
    id: "w1",
    number: "390",
    names: ["Mrs. Goode"],
    email: "Vgoode916@gmail.com",
    phone: null,
    totalCents: 40_518,
    at: NOW - 4 * MIN,
    state: "sent",
    ...over,
  });
  const mine = { name: "vanessa good", email: "derrickgoode@gmail.com", totalCents: 40_518 };

  test("the real case: same total, a name that is a variant, another address", () => {
    expect(twinOf(mine, [earlier()], NOW)).toMatchObject({
      why: "name",
      number: "390",
      name: "Mrs. Goode",
      email: "Vgoode916@gmail.com",
      totalCents: 40_518,
    });
  });
  test("the same address counts whatever the name and the total, and however it is typed", () => {
    const t = twinOf(
      { name: "Somebody Else", email: " VGOODE916@gmail.com ", totalCents: 99_900 },
      [earlier()],
      NOW,
    );
    expect(t?.why).toBe("address");
  });
  test("the same total to somebody else is not a match, and neither is the same name for other money", () => {
    expect(twinOf({ ...mine, name: "Mike Torres" }, [earlier()], NOW)).toBeNull();
    expect(twinOf({ ...mine, totalCents: 31_988 }, [earlier()], NOW)).toBeNull();
  });
  test("the same phone number is the same person, however it is written", () => {
    const e = earlier({ names: ["Pat Kim"], phone: "+1 (908) 555-0101" });
    expect(twinOf({ ...mine, phones: ["908.555.0101"] }, [e], NOW)?.why).toBe("phone");
    expect(twinOf({ ...mine, phones: ["908.555.0199"] }, [e], NOW)).toBeNull();
    expect(twinOf({ ...mine, phones: [""] }, [earlier({ names: ["Pat Kim"] })], NOW)).toBeNull();
  });
  test("24 hours, and not a minute more", () => {
    expect(twinOf(mine, [earlier({ at: NOW - TWIN_WINDOW_MS })], NOW)).not.toBeNull();
    expect(twinOf(mine, [earlier({ at: NOW - TWIN_WINDOW_MS - MIN })], NOW)).toBeNull();
  });
  test("a quote written in Wave and never emailed is not one that went", () => {
    const list = earlierQuotes(
      [{ ...inWave(), events: [{ type: "written", at: new Date(NOW).toISOString() }] }],
      [],
      NOW,
      5 * MIN,
    );
    expect(list).toEqual([]);
  });
  test("a quote both records know is listed once, under both names", () => {
    const list = earlierQuotes(
      [inWave({ totalCents: 40_518 })],
      [
        {
          at: new Date(NOW - 4 * MIN).toISOString(),
          outcome: "sent",
          recipient: "Vgoode916@gmail.com",
          recipientName: "vanessa good",
          detail: { totalCents: 40_518 },
          waveId: "wave-390",
        },
      ],
      NOW,
      5 * MIN,
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ number: "390", names: ["Mrs. Goode", "vanessa good"] });
  });
});

describe("what sends a likely second quote, and what never does", () => {
  const YES = [
    "send it anyway",
    "Send it anyway.",
    "send anyway",
    "go ahead anyway",
    "do it anyway",
    "yes, send it anyway",
    "email it anyway",
    "send it regardless",
    "it's a different customer",
    "Its a different customer",
    "different customer",
    "different person",
    "no, it's a different customer",
    "that's someone else",
    "not the same person",
    "they're different people",
    "it's a different customer, send it anyway",
    "yes it's a different customer send it",
    "send it anyway please",
  ];
  const NEVER = [
    "yes",
    "send",
    "Send it",
    "ok",
    "go ahead",
    "do it",
    "👍",
    "sure",
    "looks good",
    "anyway",
    "don't send it anyway",
    "same person",
    "it's the same person",
    "yes same person",
    "not a different customer",
    "send it anyway but make it $300",
    "send it again",
    "no",
    "is it a different customer?",
    "a different customer?",
    "send it anyway?",
  ];
  for (const said of YES)
    test(`"${said}" is the go-ahead`, () => {
      expect(saysAnyway(said)).toBe(true);
      expect(answerTo(said, ["email"], true)).toBe("yes");
    });
  for (const said of NEVER)
    test(`"${said}" is not`, () => {
      expect(saysAnyway(said)).toBe(false);
      expect(answerTo(said, ["email"], true)).not.toBe("yes");
    });
  test("the words he is given are themselves the go-ahead, and a no is still a no", () => {
    expect(saysAnyway(ANYWAY_WORDS)).toBe(true);
    expect(answerTo("no", ["email"], true)).toBe("no");
    expect(answerTo("cancel", ["email"], true)).toBe("no");
  });
  test("on any other question nothing changes: a yes is a yes", () => {
    expect(answerTo("yes", ["email"])).toBe("yes");
    expect(answerTo("send", ["email"])).toBe("yes");
    expect(answerTo("no", ["email"])).toBe("no");
  });
});

describe("the real case, 1 Jan 2027", () => {
  test("$405.18 to 'vanessa good' four minutes after $405.18 to 'Mrs. Goode': held and asked about, and only 'send it anyway' sends it", async () => {
    const total = await suvTotal();
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads([inWave({ totalCents: total })]) };
    const first = await ask("Send vanessa good a quote for an suv full detail", {
      ...deps,
      ...build(),
    });
    expect(sends.log).toEqual([]);
    expect(first.asked).toBe(true);
    expect(first.text).toStartWith(
      `A quote for ${dollars(total)} went to Mrs. Goode at Vgoode916@gmail.com 4 minutes ago (quote 390). This one is for the same amount and the name looks like the same person, so I have not sent it.`,
    );
    expect(first.text).toEndWith(
      `If this is the same person, nothing more is needed. If it is a different customer, say "send it anyway". Reply no and nothing happens.`,
    );
    // He can still see exactly what has not gone, and it never reads as a yes-or-no question.
    expect(first.text).toContain("Quote for vanessa good, to Derrickgoode@gmail.com");
    expect(first.text).not.toContain("Reply yes");
    expect(isQuestion(first.text)).toBe(true);
    expect(store.calls.filter((c) => c.tool === "twin_check")).toHaveLength(1);

    const id = first.conversationId;
    // His habit: the word, again. None of these is the model's to read.
    for (const said of ["Send", "yes", "send it", "ok", "👍", "go ahead"]) {
      const r = await ask(said, { ...deps, ...scripted() }, id);
      expect({ said, text: r.text }).toEqual({ said, text: anywayWaiting(true) });
      expect(sends.log).toEqual([]);
    }
    const unsure = await ask("looks good", { ...deps, ...scripted() }, id);
    expect(unsure.text).toBe(anywayWaiting(false));
    expect(sends.log).toEqual([]);
    // The laid-out page reads the same record and knows a yes does not send this one.
    const page = previewOf(
      { ...(await store.question(store.questions[0]!.id, store.questions[0]!.ownerId))! },
      NOW,
      30,
    );
    expect(page).toMatchObject({ found: true, state: "open", anyway: true });
    // One question on the record through all of that.
    expect(store.questions.filter((q) => q.kind === "asked")).toHaveLength(1);

    const sent = await ask("send it anyway", { ...deps, ...scripted() }, id);
    expect(sent.text).toStartWith("Sent vanessa good the quote");
    expect(sends.log).toHaveLength(1);
    // And the word after it has gone sends nothing more.
    await ask("send it anyway", { ...deps, ...scripted(say("Send what?")) }, id);
    expect(sends.log).toHaveLength(1);
  });

  test("as the app recorded it that morning: both under 'vanessa good', two addresses, the second is held", async () => {
    const store = memory();
    const sends = fakeSends({
      quote: () => ({ state: "sent", waveId: "wave-390", number: "390" }),
    });
    const deps = { store, sends, reads: reads() };
    const a = await ask("quote vanessa", {
      ...deps,
      ...build({ email: "Vgoode916@gmail.com" }),
    });
    expect(a.text).toContain("Reply yes and it goes to their email.");
    await ask("Send", { ...deps, ...scripted() }, a.conversationId);
    expect(sends.log).toHaveLength(1);
    // Four minutes later, the same job to another address, in a new conversation.
    const b = await ask("quote vanessa", { ...deps, ...build(), now: NOW + 4 * MIN });
    expect(b.asked).toBe(true);
    expect(b.text).toContain("went to vanessa good at Vgoode916@gmail.com 4 minutes ago");
    expect(b.text).toContain("the name looks like the same person");
    await ask("Send", { ...deps, ...scripted(), now: NOW + 5 * MIN }, b.conversationId);
    await ask("yes", { ...deps, ...scripted(), now: NOW + 5 * MIN }, b.conversationId);
    expect(sends.log).toHaveLength(1);
  });
});

describe("the same address in the last 24 hours", () => {
  test("held even when the name and the total are both different", async () => {
    const store = memory();
    const sends = fakeSends();
    const earlier = inWave({
      customer: "Somebody Else",
      email: "derrickgoode@gmail.com",
      totalCents: 99_900,
      agoMs: 3 * HOUR,
    });
    const deps = { store, sends, reads: reads([earlier]) };
    const r = await ask("quote vanessa", { ...deps, ...build() });
    expect(r.asked).toBe(true);
    expect(r.text).toStartWith(
      "A quote for $999.00 went to Somebody Else at derrickgoode@gmail.com 3 hours ago (quote 390). This one is for the same email address, so I have not sent it.",
    );
    expect(r.text).toEndWith(
      `If this is the same job, nothing more is needed. If they do need this quote as well, say "send it anyway". Reply no and nothing happens.`,
    );
    await ask("yes", { ...deps, ...scripted() }, r.conversationId);
    await ask("Send", { ...deps, ...scripted() }, r.conversationId);
    expect(sends.log).toEqual([]);
    await ask("it's a different customer", { ...deps, ...scripted() }, r.conversationId);
    expect(sends.log).toHaveLength(1);
  });

  test("a second, different quote to someone he has just sent one to is asked about the same way", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads() };
    const a = await ask("quote vanessa", { ...deps, ...build() });
    await ask("yes", { ...deps, ...scripted() }, a.conversationId);
    store.clock = () => NOW + 10 * MIN;
    const b = await ask(
      "and one for her car",
      { ...deps, ...build({ size: "car" }), now: NOW + 10 * MIN },
      a.conversationId,
    );
    expect(b.text).toContain("This one is for the same email address, so I have not sent it.");
    await ask("yes", { ...deps, ...scripted(), now: NOW + 11 * MIN }, a.conversationId);
    expect(sends.log).toHaveLength(1);
    await ask("send it anyway", { ...deps, ...scripted(), now: NOW + 12 * MIN }, a.conversationId);
    expect(sends.log).toHaveLength(2);
  });
});

describe("real business is not blocked", () => {
  test("two different customers, the same total, the same day: both send on a plain yes", async () => {
    const total = await suvTotal();
    const store = memory();
    const sends = fakeSends();
    const earlier = inWave({
      customer: "Mike Torres",
      email: "mike@example.com",
      totalCents: total,
      phone: "(973) 555-0144",
    });
    const deps = { store, sends, reads: reads([earlier]) };
    const a = await ask("quote Dana", {
      ...deps,
      ...build({ name: "Dana Whitfield", email: "dana@example.com" }),
    });
    expect(a.text).toContain("Reply yes and it goes to their email. Reply no and nothing happens.");
    expect(a.text).not.toContain("anyway");
    await ask("Send", { ...deps, ...scripted() }, a.conversationId);
    expect(sends.log).toHaveLength(1);
    store.clock = () => NOW + HOUR;
    const b = await ask("quote Priya", {
      ...deps,
      ...build({ name: "Priya Shah", email: "priya@example.com" }),
      now: NOW + HOUR,
    });
    expect(b.text).toContain("Reply yes and it goes to their email.");
    await ask("yes", { ...deps, ...scripted(), now: NOW + HOUR }, b.conversationId);
    expect(sends.log).toHaveLength(2);
    expect(store.calls.filter((c) => c.tool === "twin_check")).toEqual([]);
  });

  test("outside 24 hours it is an ordinary quote again", async () => {
    const total = await suvTotal();
    const store = memory();
    const sends = fakeSends();
    const old = inWave({ totalCents: total, agoMs: TWIN_WINDOW_MS + MIN });
    const sameAddress = inWave({
      id: "wave-389",
      number: "389",
      email: "derrickgoode@gmail.com",
      totalCents: 1,
      agoMs: 2 * TWIN_WINDOW_MS,
    });
    const deps = { store, sends, reads: reads([old, sameAddress]) };
    const r = await ask("quote vanessa", { ...deps, ...build() });
    expect(r.text).toContain("Reply yes and it goes to their email.");
    await ask("yes", { ...deps, ...scripted() }, r.conversationId);
    expect(sends.log).toHaveLength(1);
  });

  test("a quote that replaces an earlier one is not held because of the one it replaces", async () => {
    const store = memory();
    const sends = fakeSends();
    const old = inWave({
      id: "old",
      number: "380",
      customer: "Maria Lopez",
      email: "maria@example.com",
      totalCents: 47_341,
      agoMs: HOUR,
    });
    const deps = { store, sends, reads: reads([old]) };
    const r = await ask("Replace Maria's quote 380 with a full detail on her SUV", {
      ...deps,
      ...scripted(
        call("replace_quote", {
          name: "Maria",
          email: null,
          size: "suv",
          lines: [{ service: "Full Detail", price: null, use: null }],
          discount: null,
          replaces: "380",
        }),
        say("ignored"),
      ),
    });
    expect(r.text).toContain("replacing quote 380");
    expect(r.text).toContain("Reply yes and");
    await ask("yes", { ...deps, ...scripted() }, r.conversationId);
    expect(sends.log).toHaveLength(1);
  });
});

describe("two quotes in one request", () => {
  const both = (second: Record<string, unknown>) =>
    scripted(
      {
        text: "",
        calls: [quote({ name: "Mrs. Goode", email: "Vgoode916@gmail.com" }), quote(second)].map(
          (c, i) => ({ ...c.calls[0]!, id: `c${i}` }),
        ),
      },
      say("ignored"),
    );
  test("for what looks like the same person: asked about as that, a yes sends neither, 'send it anyway' sends both", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads() };
    const r = await ask("quote them both", { ...deps, ...both({}) });
    expect(r.asked).toBe(true);
    expect(r.text).toContain("to Mrs. Goode at Vgoode916@gmail.com is in this same request.");
    expect(r.text).not.toContain("Reply yes");
    await ask("yes", { ...deps, ...scripted() }, r.conversationId);
    await ask("Send", { ...deps, ...scripted() }, r.conversationId);
    expect(sends.log).toEqual([]);
    await ask("send it anyway", { ...deps, ...scripted() }, r.conversationId);
    expect(sends.log).toHaveLength(2);
  });
  test("for two different customers: one plain yes sends both", async () => {
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads() };
    const r = await ask("quote them both", {
      ...deps,
      ...both({ name: "Mike Torres", email: "mike@example.com" }),
    });
    expect(r.text).toContain("Reply yes and all 2 go ahead.");
    await ask("yes", { ...deps, ...scripted() }, r.conversationId);
    expect(sends.log).toHaveLength(2);
  });
});

describe("the same phone number", () => {
  test("another name, another address, the same total and the same number on file: asked about", async () => {
    const total = await suvTotal();
    const store = memory();
    const sends = fakeSends();
    const earlier = inWave({
      customer: "Pat Kim",
      email: "pat@example.com",
      totalCents: total,
      phone: "+1 908 555 0101",
    });
    const deps = { store, sends, reads: reads([earlier]) };
    // Maria Lopez is on file in Wave with (908) 555-0101.
    const r = await ask("quote Maria", { ...deps, ...build({ name: "Maria Lopez", email: null }) });
    expect(r.text).toContain(
      "This one is for the same amount and the same phone number, so I have not sent it.",
    );
    await ask("yes", { ...deps, ...scripted() }, r.conversationId);
    expect(sends.log).toEqual([]);
  });
});

describe("never silently, never on a guess", () => {
  test("if the quotes in Wave can't be read, nothing is set up and he is told", async () => {
    const store = memory();
    const sends = fakeSends();
    const down = reads([], {
      books: async () => {
        throw new Error("Wave is down");
      },
    });
    const r = await ask("quote vanessa", { store, sends, reads: down, ...build() });
    expect(r.text).toBe(CANT_CHECK_RECENT);
    expect(r.asked).toBe(false);
    expect(store.questions).toEqual([]);
    expect(sends.log).toEqual([]);
  });

  test("if they can't be read at the moment of his yes, nothing is sent", async () => {
    const store = memory();
    const sends = fakeSends();
    const r = await ask("quote vanessa", { store, sends, reads: reads(), ...build() });
    expect(r.asked).toBe(true);
    const down = reads([], {
      books: async () => {
        throw new Error("Wave is down");
      },
    });
    const yes = await ask("yes", { store, sends, reads: down, ...scripted() }, r.conversationId);
    expect(yes.text).toBe(CANT_CHECK_RECENT);
    expect(sends.log).toEqual([]);
  });

  test("the app's own record unreadable: nothing is sent", async () => {
    const store = memory();
    const sends = fakeSends();
    const r = await ask("quote vanessa", { store, sends, reads: reads(), ...build() });
    store.failing.sentRead = true;
    await ask("yes", { store, sends, reads: reads(), ...scripted() }, r.conversationId);
    expect(sends.log).toEqual([]);
  });

  test("a quote that went out from somewhere else between the question and his yes stops the yes", async () => {
    const total = await suvTotal();
    const store = memory();
    const sends = fakeSends();
    const r = await ask("quote vanessa", { store, sends, reads: reads(), ...build() });
    expect(r.text).toContain("Reply yes and");
    // Two minutes on, Wave shows one for the same money to what looks like the same person.
    const after = reads([inWave({ totalCents: total, agoMs: -MIN })]);
    const yes = await ask(
      "yes",
      { store, sends, reads: after, ...scripted(), now: NOW + 2 * MIN },
      r.conversationId,
    );
    expect(sends.log).toEqual([]);
    expect(yes.text).toContain(
      "went to Mrs. Goode at Vgoode916@gmail.com 1 minute ago (quote 390)",
    );
    expect(yes.text).toEndWith("If it is a different customer, ask me for the quote again.");
  });

  test("a no drops it, and the words afterwards send nothing on their own", async () => {
    const total = await suvTotal();
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads([inWave({ totalCents: total })]) };
    const r = await ask("quote vanessa", { ...deps, ...build() });
    const no = await ask("no", { ...deps, ...scripted() }, r.conversationId);
    expect(no.text).toBe(LEFT_AS_WAS);
    await ask("send it anyway", { ...deps, ...scripted(say("Send what?")) }, r.conversationId);
    expect(sends.log).toEqual([]);
  });

  test("the ten minutes hold for this question too", async () => {
    const total = await suvTotal();
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads([inWave({ totalCents: total })]) };
    const r = await ask("quote vanessa", { ...deps, ...build() });
    const late = NOW + CONFIRM_FRESH_MS + MIN;
    const a = await ask("send it anyway", { ...deps, ...scripted(), now: late }, r.conversationId);
    expect(a.text).toBe(STALE_YES);
    expect(sends.log).toEqual([]);
  });

  test("asked something else while it waits, with a model that builds it again: not asked twice, still not sent", async () => {
    const total = await suvTotal();
    const store = memory();
    const sends = fakeSends();
    const deps = { store, sends, reads: reads([inWave({ totalCents: total })]) };
    const r = await ask("quote vanessa", { ...deps, ...build() });
    const again = await ask("well?", { ...deps, ...build() }, r.conversationId);
    expect(again.text).toBe(anywayWaiting(false));
    expect(store.questions.filter((q) => q.kind === "asked")).toHaveLength(1);
    expect(sends.log).toEqual([]);
  });

  test("one that may or may not have gone is said as that", () => {
    const line = twinFact(
      {
        why: "address",
        number: null,
        name: "vanessa good",
        email: "v@example.com",
        totalCents: 40_518,
        at: new Date(NOW - 2 * MIN).toISOString(),
        state: "unsure",
      },
      NOW,
    );
    expect(line).toBe(
      "A quote for $405.18 to vanessa good at v@example.com may already have gone 2 minutes ago: no clear answer came back at the time. This one is for the same email address, so I have not sent it.",
    );
  });
});
