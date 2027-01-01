// "I've booked this and put it on my calendar." On 1 Jan 2027 a booking for a
// real customer had just failed; the owner wrote that, and the assistant
// answered "Got it — you've put it on your calendar. I won't try to book it
// again." The calendar still had the request unconfirmed at 30 minutes. These
// tests hold the rule that came out of it: his word is never taken over the
// calendar, the record is said once in the app's words, and a failure is
// never softer than what is true. Offline: nothing reaches a calendar or a
// customer.
import { describe, expect, test } from "bun:test";
import {
  CANT_CHECK_CALENDAR,
  NOT_TOLD,
  STAYS_ON_WAITING,
  agreesItsHandled,
  lengthWords,
  pointsBack,
  recordShows,
  saysHandled,
  stillOpenFor,
} from "../src/lib/assistant/handled";
import { assistantInstructions } from "../src/lib/assistant/instructions";
import { MISSED_AFTER_MS, waitingLists, waitingPiles } from "../src/lib/owner/waiting";
import { requestsForDay } from "../src/lib/owner/calendar";
import { failureLine, refusalFrom } from "../src/lib/owner/appointment-failure";
import { whenText } from "../src/server/assistant/tools/when";
import type { OwnerRequest } from "../src/lib/owner/types";
import {
  NOW,
  PEOPLE,
  appt,
  ask,
  call,
  fakeCalendar,
  fakeReads,
  memory,
  say,
  scripted,
  type Memory,
} from "./assistant-kit";

/** Tom's request as the calendar holds it: Mon 4 Jan, 10:00 AM shop time, 30 minutes, unconfirmed. */
const TOM: OwnerRequest = {
  ...appt("tom", "Tom Rembish Viking Pest control", "2027-01-04T15:00:00Z", 0.5),
  service: "Interior Detail",
  vehicle: "2019 Nissan Rogue",
  createdAt: "2026-12-29T13:05:15Z",
};
/** The kit stamps its records at NOW (19 Dec 2026), so the replay runs there; the wording does not depend on it. */
const AT = NOW;
const TOM_LINE =
  "The calendar still has Tom Rembish Viking Pest control unconfirmed: Interior Detail, Mon, Jan 4, 10:00 AM, 30 minutes. The customer has not been sent a confirmation. It stays on Waiting until it's confirmed there or closed.";
const reads = (unconfirmed: OwnerRequest[] = [TOM]) =>
  fakeReads({
    unconfirmed: async () => unconfirmed,
    people: async () => [
      ...PEOPLE,
      { contactId: "ct-tom", name: "Tom Rembish Viking Pest control", phone: null, email: null },
    ],
  });
const last = async (store: Memory, id: string) => {
  const h = await store.history(id, 50);
  return h[h.length - 1]!.body;
};
const BOOK = call("book_appointment", {
  name: "tom rembish",
  service: "interior detail",
  date: "2027-01-04",
  time: "10:00",
  hours: 3.5,
});
/** A calendar that refuses every new booking, as it did that night. */
const refusing = () =>
  fakeCalendar({
    book: async () => {
      // As the live bridge words it (writes.server.ts): the calendar's own sentence.
      throw new Error(
        failureLine(
          "book",
          refusalFrom(
            422,
            JSON.stringify({
              message:
                "assignedUserId is required on a team calendar when ignoreFreeSlotValidation is true.",
            }),
          ),
        ),
      );
    },
  });

describe("reading that he says he handled it", () => {
  test("his own words that night, and the plain ways of saying the same", () => {
    for (const s of [
      "I’ve booked this and put it on my calendar",
      "I booked it",
      "I've already sorted it",
      "I took care of it",
      "it's done",
      "It’s handled",
      "done",
      "handled",
      "already booked",
      "I put him on my calendar",
      "Tom's booked",
    ])
      expect([s, saysHandled(s)]).toEqual([s, "booked"]);
    for (const s of ["I called them", "I spoke to her", "I already called Tom Rembish"])
      expect([s, saysHandled(s)]).toEqual([s, "called"]);
  });

  test("a question, a request, a not-yet and a customer's call are none of these", () => {
    for (const s of [
      "is tom booked",
      "did I book it?",
      "book tom for monday at 10",
      "I haven't booked it yet",
      "what's booked today",
      "Mike rang, wants a price on tint, I said Thursday",
      "the Honda's done",
      "send",
      "yes",
      "looks good",
    ])
      expect([s, saysHandled(s)]).toEqual([s, null]);
  });

  test("only words that name nobody are tied to what was just being talked about", () => {
    expect(pointsBack("I’ve booked this and put it on my calendar")).toBe(true);
    expect(pointsBack("it's done")).toBe(true);
    expect(pointsBack("I called them")).toBe(true);
    expect(pointsBack("I booked Mike for Thursday")).toBe(false);
    const earlier = [
      {
        body: "Not done: Book tom rembish viking pest control for interior detail, Mon, Jan 4, 10:00 AM to Mon, Jan 4, 1:30 PM.",
        at: new Date(AT - 120_000).toISOString(),
      },
    ];
    expect(stillOpenFor("I've booked this", earlier, [TOM], AT)).toEqual([TOM]);
    // Somebody else named: never pinned on Tom.
    expect(stillOpenFor("I booked Mike for Thursday", earlier, [TOM], AT)).toEqual([]);
    // Named by first name, when only one unconfirmed request has it.
    expect(stillOpenFor("I booked Tom", [], [TOM], AT)).toEqual([TOM]);
    // Talked about more than a day ago: "this" is no longer that.
    const old = [{ ...earlier[0]!, at: new Date(AT - 25 * 3_600_000).toISOString() }];
    expect(stillOpenFor("I've booked this", old, [TOM], AT)).toEqual([]);
    // Nothing unconfirmed: nothing to say.
    expect(stillOpenFor("I've booked this", earlier, [], AT)).toEqual([]);
  });
});

describe("what he is told", () => {
  test("the record, once: unconfirmed, the length the calendar holds, the customer not told, where it stays", () => {
    const line = recordShows([TOM], whenText);
    expect(line).toBe(TOM_LINE);
    expect(line).toContain(NOT_TOLD);
    expect(line).toContain(STAYS_ON_WAITING);
    expect(line.match(/unconfirmed/g)).toHaveLength(1);
    // States, does not argue or explain: no "but", no blame, no cause.
    expect(line).not.toMatch(
      /\b(but|however|actually|sorry|you should|you need|because|probably|may have|might)\b/i,
    );
    // Never softer than the truth.
    expect(line).not.toMatch(/\b(pending|in progress|almost|should be|not quite|for now)\b/i);
  });

  test("the length is the calendar's own, never rounded up to look like a job", () => {
    expect(lengthWords("2027-01-04T15:00:00Z", "2027-01-04T15:30:00Z")).toBe("30 minutes");
    expect(lengthWords("2027-01-04T15:00:00Z", "2027-01-04T16:00:00Z")).toBe("1 hour");
    expect(lengthWords("2027-01-04T15:00:00Z", "2027-01-04T18:30:00Z")).toBe("3.5 hours");
  });

  test("several are each named, and none is said to be told", () => {
    const other = { ...appt("ana", "Ana Ruiz", "2027-01-05T15:00:00Z", 0.5) };
    const line = recordShows([TOM, other], whenText);
    expect(line).toContain(
      "Tom Rembish Viking Pest control: Interior Detail, Mon, Jan 4, 10:00 AM",
    );
    expect(line).toContain("Ana Ruiz: Full Detail, Tue, Jan 5, 10:00 AM, 30 minutes");
    expect(line).toContain("None of these customers has been sent a confirmation.");
  });

  test("a reply that takes his word for it is recognised", () => {
    expect(
      agreesItsHandled(
        "Got it—you’ve put it on your calendar. I won’t try to book it again. Sorry for the runaround.",
      ),
    ).toBe(true);
    expect(agreesItsHandled("Logged the call from Tom.")).toBe(false);
  });

  test("the instructions forbid agreeing on his word", () => {
    const text = assistantInstructions(AT);
    expect(text).toContain("Never say it is booked, confirmed, handled or done on his word");
    expect(text).toContain("Say it once.");
  });
});

describe("the real conversation, 1 Jan 2027", () => {
  test("the booking fails, he says he booked it, and he is told what the calendar shows; the model is not asked", async () => {
    const store = memory();
    const calendar = refusing();
    const { model, seen } = scripted(BOOK, say("ignored"));
    const r = reads();
    const one = await ask("book tom rembish monday 10am interior detail 3.5 hours", {
      model,
      store,
      reads: r,
      calendar,
      now: AT,
    });
    expect(one.asked).toBe(true);
    const two = await ask(
      "yes",
      { model, store, reads: r, calendar, now: AT + 60_000 },
      one.conversationId,
    );
    // The failure itself: not softer than the truth, and the request is named as still there.
    expect(two.text).toContain("Not done:");
    expect(two.text).toContain("Nothing was booked and the customer has not been told.");
    expect(two.text).toContain(TOM_LINE);
    const calls = seen.length;
    const three = await ask(
      "I’ve booked this and put it on my calendar",
      { model, store, reads: r, calendar, now: AT + 180_000 },
      one.conversationId,
    );
    expect(three.text).toBe(TOM_LINE);
    expect(three.text).not.toMatch(/got it|won.t try|sorry/i);
    expect(seen.length).toBe(calls);
    expect(await last(store, one.conversationId)).toBe(TOM_LINE);
    // Said again, it is the same one sentence: no argument is built up.
    const four = await ask(
      "it's done",
      { model, store, reads: r, calendar, now: AT + 240_000 },
      one.conversationId,
    );
    expect(four.text).toBe(TOM_LINE);
  });

  test("once the calendar has it confirmed, his word is no longer contradicted", async () => {
    const store = memory();
    const { model } = scripted(say("Nothing unconfirmed on the calendar."));
    const first = await ask("tom rembish still needs confirming", {
      model: scripted(say("Tom Rembish is on the list.")).model,
      store,
      reads: reads(),
      now: AT,
    });
    const r = await ask(
      "I've booked this",
      { model, store, reads: reads([]), now: AT + 60_000 },
      first.conversationId,
    );
    expect(r.text).toBe("Nothing unconfirmed on the calendar.");
  });

  test("the calendar can't be read: he is told that, not agreed with", async () => {
    const store = memory();
    const { model, seen } = scripted(say("Got it."));
    const r = fakeReads({
      unconfirmed: async () => {
        throw new Error("down");
      },
    });
    const out = await ask("I booked it", { model, store, reads: r, now: AT });
    expect(out.text).toBe(CANT_CHECK_CALENDAR);
    expect(seen.length).toBe(0);
  });

  test("'I called them' still gets its answer, and the record after it; a bare agreement is dropped", async () => {
    const store = memory();
    const r = reads();
    const first = await ask("what about tom rembish", {
      model: scripted(say("Tom Rembish Viking Pest control asked for Monday.")).model,
      store,
      reads: r,
      now: AT,
    });
    const out = await ask(
      "I called them",
      { model: scripted(say("Got it.")).model, store, reads: r, now: AT + 60_000 },
      first.conversationId,
    );
    expect(out.text).toBe(TOM_LINE);
    const more = await ask(
      "I called them",
      {
        model: scripted(say("Want the call logged? Tell me what was said.")).model,
        store,
        reads: r,
        now: AT + 120_000,
      },
      first.conversationId,
    );
    expect(more.text).toBe(`Want the call logged? Tell me what was said.\n\n${TOM_LINE}`);
  });

  test("a job he finished is not mistaken for a booking", async () => {
    const store = memory();
    const { model, seen } = scripted(say("Which job?"));
    const out = await ask("the Honda's done", { model, store, reads: reads(), now: AT });
    expect(out.text).toBe("Which job?");
    expect(seen.length).toBe(1);
  });
});

describe("it keeps showing until the calendar says otherwise", () => {
  test("a request whose confirm failed is still under Confirm a booking, in the count, and on its calendar day", () => {
    // A failed write changes nothing in the calendar, so the request is read back as it was.
    const lists = waitingLists({ requests: [TOM], inquiries: [], conversations: [] }, AT);
    expect(lists.confirm.map((r) => r.id)).toEqual(["tom"]);
    expect(waitingPiles({ requests: [TOM], inquiries: [], conversations: [] }, AT).total).toBe(1);
    expect(requestsForDay([TOM], "2027-01-04").map((r) => r.id)).toEqual(["tom"]);
  });

  test("it never leaves every list: past its time it is still listed, under Missed", () => {
    const later = Date.parse(TOM.startTime) + MISSED_AFTER_MS + 60_000;
    const lists = waitingLists({ requests: [TOM], inquiries: [], conversations: [] }, later);
    expect([...lists.confirm, ...lists.missed].map((r) => r.id)).toEqual(["tom"]);
  });
});
