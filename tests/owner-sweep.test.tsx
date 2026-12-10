// The user-testing sweep of 6 December: the rules it added, kept true.
import { describe, expect, test } from "bun:test";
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
    const heading = html.indexOf("Elapsed — still needs a new time");
    expect(heading).toBeGreaterThan(html.indexOf('data-need="demo-6"'));
    expect(heading).toBeLessThan(html.indexOf('data-need="demo-7"'));
    expect(html).toContain("9 waiting");
  });
});

describe("a button says what it sends", () => {
  const html = renderToStaticMarkup(
    <TodayView
      needs={makeDemoRequests(NOW)}
      today={makeDemoJobs(NOW)}
      conversations={makeDemoConversations(NOW)}
      inquiries={makeDemoInquiries(NOW)}
      quotes={makeDemoQuotes(NOW)}
      startedAt={NOW - 30 * 86_400_000}
      fetchedAt={NOW}
      status="success"
      offline={false}
      actions={noop}
      onRefresh={() => {}}
      onQuote={() => {}}
    />,
  );
  const cards = html.split("<article").slice(1);
  test("every card with a reply, quote, booking or chase button says underneath that nothing is sent by the tap", () => {
    const work = cards.filter((c) => c.includes('data-work="'));
    expect(work).toHaveLength(9);
    for (const c of work) expect(c).toMatch(/Nothing is sent|No customer message is sent/);
    for (const c of cards.filter((x) => x.includes("Build a quote for")))
      expect(c).toContain("Opens the quote builder. Nothing is sent until you review it.");
  });
  test("an accepted quote is not offered as a booking button: he is told to call", () => {
    expect(html).not.toContain("Book accepted job");
    expect(html).toContain("Accepted — book it");
    expect(html).toContain("No customer message is sent. Call Marcus to agree a day.");
  });
  test("every card that commits him to something names the car, or says there is none", () => {
    for (const c of cards.filter((x) => /data-(need|work|job)="/.test(x)))
      expect(c).toMatch(/\b(19|20)\d\d [A-Z]|Vehicle not given|No vehicle on file/);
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
      "Removing Hannah Okafor's request in 8 seconds. No customer message is sent.",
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
