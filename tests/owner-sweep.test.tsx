// The user-testing sweep of 6 December: the rules it added, kept true.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { RequestsView, type RequestActions } from "../src/components/owner/RequestsView";
import { TodayView } from "../src/components/owner/TodayView";
import {
  makeDemoConversations,
  makeDemoInquiries,
  makeDemoJobs,
  makeDemoQuotes,
  makeDemoRequests,
} from "../src/lib/owner/demo-fixtures";
import {
  DECLINE_UNDO_MS,
  declineOutcome,
  declineStopLine,
  pendingDeclineLine,
  undoLabel,
} from "../src/lib/owner/decline-undo";
import { vehicleOnFile, withVehiclesOnFile } from "../src/lib/owner/customer";
import { timeOfDay } from "../src/lib/owner/time";
import { todayGaps } from "../src/lib/owner/today-work";
import { sendLockWords } from "../src/lib/owner/inbox";
import { WRITES_OFF, failureLine } from "../src/lib/owner/jobs";

const NOW = Date.parse("2026-12-10T17:07:20Z");
const noop: RequestActions = {
  confirm: async () => {},
  reschedule: async () => {},
  decline: async () => {},
};

describe("one appointment, one time", () => {
  test("two screens opened a minute apart show the same time for the same appointment", () => {
    const a = [...makeDemoRequests(NOW), ...makeDemoJobs(NOW)];
    const b = [...makeDemoRequests(NOW + 61_000), ...makeDemoJobs(NOW + 61_000)];
    expect(b.map((r) => [r.id, r.startTime, r.endTime])).toEqual(
      a.map((r) => [r.id, r.startTime, r.endTime]),
    );
  });
  test("every demo appointment sits on the half hour, as real ones do", () => {
    for (const r of [...makeDemoRequests(NOW), ...makeDemoJobs(NOW)])
      expect(timeOfDay(Date.parse(r.startTime))).toMatch(/:(00|30) [AP]M$/);
  });
});

describe("Requests: what he can still act on comes first", () => {
  test("the customer arriving soonest leads; times that have gone by come last, under their own heading", () => {
    const html = renderToStaticMarkup(
      <RequestsView
        requests={makeDemoRequests(NOW)}
        status="success"
        checkedAt={NOW}
        actions={noop}
      />,
    );
    const order = [...html.matchAll(/data-need="([^"]+)" data-state="([^"]+)"/g)].map((m) => [
      m[1],
      m[2],
    ]);
    expect(order[0]).toEqual(["demo-9", "soon"]);
    expect(order.slice(-2)).toEqual([
      ["demo-7", "past"],
      ["demo-8", "past"],
    ]);
    const heading = html.indexOf("Missed — still needs a new time");
    expect(heading).toBeGreaterThan(html.indexOf('data-need="demo-6"'));
    expect(heading).toBeLessThan(html.indexOf('data-need="demo-7"'));
    expect(html).toContain("9 waiting");
  });
});

describe("Today holds no customer buttons for what is waiting", () => {
  const html = renderToStaticMarkup(
    <TodayView
      allOpen
      needs={makeDemoRequests(NOW)}
      today={makeDemoJobs(NOW)}
      conversations={makeDemoConversations(NOW)}
      inquiries={makeDemoInquiries(NOW)}
      quotes={makeDemoQuotes(NOW)}
      startedAt={NOW - 30 * 86_400_000}
      fetchedAt={NOW}
      status="success"
      offline={false}
      onRefresh={() => {}}
    />,
  );
  test("Today offers no reply, quote, confirm or decline button: those are on Waiting", () => {
    expect(html).not.toMatch(/data-work=|data-need=|<article/);
    expect(html).not.toMatch(/Build a quote for|Reply to |Confirm appointment|Decline request/);
  });
  test("an accepted quote is not offered as a booking button: one line, pointing at Money", () => {
    expect(html).not.toContain("Book accepted job");
    expect(html).toContain("1 accepted quote to book");
  });
});

describe("the car on a message or a Wave quote", () => {
  const records = [
    { phone: "908-555-0100", email: null, vehicle: "2022 Kia Telluride — green" },
    { phone: null, email: "Sam@Example.com", vehicle: "2019 Honda Civic" },
    { phone: "(908) 555-0100", email: null, vehicle: "2015 Ford Transit" },
    { phone: "9085550199", email: null, vehicle: null },
  ];
  test("is taken from the same person's request, matched on the last ten digits or the email", () => {
    expect(vehicleOnFile({ phone: "+1 (908) 555-0100" }, records)).toBe(
      "On file: 2022 Kia Telluride — green · 2015 Ford Transit",
    );
    expect(vehicleOnFile({ email: "sam@example.com" }, records)).toBe("On file: 2019 Honda Civic");
  });
  test("is never guessed: no match, no contact details or no car on the match gives nothing", () => {
    expect(vehicleOnFile({ phone: "9085550111" }, records)).toBeNull();
    expect(vehicleOnFile({ phone: null, email: null }, records)).toBeNull();
    expect(vehicleOnFile({ phone: "9085550199" }, records)).toBeNull();
  });
  test("a car the item already carries is left alone", () => {
    const [own, filled, none] = withVehiclesOnFile(
      [
        { phone: "9085550100", vehicle: "2024 Porsche Macan" },
        { phone: "9085550100" },
        { phone: "9085550111" },
      ],
      records,
    );
    expect(own?.vehicle).toBe("2024 Porsche Macan");
    expect(filled?.vehicle).toStartWith("On file: ");
    expect(none?.vehicle).toBeUndefined();
  });
});

describe("undo on Decline", () => {
  test("there are a few seconds to stop it, and the wait says what is about to happen", () => {
    expect(DECLINE_UNDO_MS).toBeGreaterThanOrEqual(5000);
    expect(pendingDeclineLine("Hannah Okafor", "called", 7.2)).toBe(
      "Removing Hannah Okafor's request in 8 seconds. No text is sent.",
    );
    expect(pendingDeclineLine("Hannah Okafor", "text", 1)).toBe(
      "Texting Hannah and removing the request in 1 second. Nothing has been sent yet.",
    );
    expect(undoLabel("text")).toBe("Undo — don't text, keep the request");
    expect(undoLabel("called")).toBe("Undo — keep the request");
  });
  test("undoing says nothing; anything else that stopped it is said plainly", () => {
    expect(declineStopLine("Hannah Okafor", "text", "undone")).toBeNull();
    expect(declineStopLine("Hannah Okafor", "text", "left")).toContain("No text was sent.");
    expect(declineStopLine("Hannah Okafor", "called", "left")).toContain("was not declined");
    expect(declineStopLine("Hannah Okafor", "text", "text_failed")).toBe(
      "The text to Hannah didn't send, so nothing was removed. Call Hannah instead.",
    );
    expect(declineStopLine("Hannah Okafor", "called", "failed")).toContain("still here");
  });
  test("a decline that reports its text failed removed nothing", () => {
    expect(declineOutcome({ ok: false })).toBe("text_failed");
    expect(declineOutcome({ ok: true })).toBe("done");
    expect(declineOutcome(undefined)).toBe("done");
  });
});

describe("Today names the count and lists none of it", () => {
  test("no waiting rows on Today; the headline leaves out the request whose time is long gone", () => {
    const html = renderToStaticMarkup(
      <TodayView
        allOpen
        needs={makeDemoRequests(NOW)}
        today={makeDemoJobs(NOW)}
        conversations={makeDemoConversations(NOW)}
        inquiries={makeDemoInquiries(NOW)}
        quotes={makeDemoQuotes(NOW)}
        startedAt={NOW - 30 * 86_400_000}
        fetchedAt={NOW}
        status="success"
        offline={false}
        onRefresh={() => {}}
      />,
    );
    expect(html).not.toMatch(/data-need=|data-work-kind=/);
    // 8 live requests + 3 messages + 4 jobs to price; the three-day-old request is not in it.
    expect(html).toContain("15 waiting on you");
    expect(html).toContain("1 quote gone quiet");
    expect(html).not.toContain("data-today-gap");
  });
});

describe("a line about what isn't loaded is only said while it is true", () => {
  test("everything loaded: nothing is said", () => {
    expect(todayGaps({ messages: "ok", wave: "ok", start: "ok" })).toEqual([]);
  });
  test("each gap is said for the reason it actually has", () => {
    expect(
      todayGaps({
        messages: "ok",
        wave: "failed",
        waveReason: "Wave isn't linked yet",
        start: "ok",
      }),
    ).toEqual([
      "Wave isn't linked yet, so accepted quotes and quotes to chase aren't shown or counted here.",
    ]);
    expect(todayGaps({ messages: "ok", wave: "failed", start: "ok" })[0]).toStartWith(
      "Couldn't read Wave just now",
    );
    expect(todayGaps({ messages: "denied", wave: "ok", start: "ok" })[0]).toContain(
      "doesn't have access",
    );
    expect(todayGaps({ messages: "failed", wave: "loading", start: "loading" })).toHaveLength(2);
    expect(todayGaps({ messages: "ok", wave: "ok", start: "failed" })[0]).toContain("Money tab");
  });
  test("the locked reply button names the lock he actually has", () => {
    expect(sendLockWords("preview").button).toBe("Replies send only from topeliteauto.com");
    expect(sendLockWords("off").button).toBe("Replying isn't switched on yet");
    expect(sendLockWords("off").note).not.toContain("preview");
  });
  test("no screen carries a fixed sentence saying Wave isn't linked", () => {
    const files = [
      ...readdirSync("src/routes")
        .filter((f) => f.startsWith("app"))
        .map((f) => `src/routes/${f}`),
      ...readdirSync("src/components/owner")
        .filter((f) => f.endsWith(".tsx"))
        .map((f) => `src/components/owner/${f}`),
    ];
    for (const f of files)
      expect({
        f,
        stale: /Wave isn't linked|once Wave is linked|not connected yet/.test(
          readFileSync(f, "utf8"),
        ),
      }).toEqual({ f, stale: false });
  });
});

describe("lines that could outlive what they describe", () => {
  test("no gap line leans on a count that may not be on screen", () => {
    const all = [
      ...todayGaps({ messages: "loading", wave: "loading", start: "ok" }),
      ...todayGaps({ messages: "denied", wave: "failed", start: "ok" }),
      ...todayGaps({ messages: "failed", wave: "ok", start: "failed" }),
    ];
    expect(all.length).toBeGreaterThanOrEqual(5);
    for (const line of all) expect(line).not.toContain("count above");
  });
  test("a payment recorded while saving to Wave was off stops saying so once it is on", () => {
    expect(failureLine(WRITES_OFF, false)).toBe(WRITES_OFF);
    expect(failureLine(WRITES_OFF, true)).toBe(
      "Saving to Wave is switched on now. Tap Retry to save this payment.",
    );
    expect(failureLine("Wave refused the card.", true)).toBe("Wave refused the card.");
    expect(failureLine(null, true)).toBeNull();
  });
});
