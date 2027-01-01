import { afterEach, expect, mock, test } from "bun:test";
import { endTimeFor } from "../src/lib/owner/durations";
import { nyInstant } from "../src/lib/owner/time";
import { createCrm } from "../src/server/owner/crm.server";
import { confirmRequest, declineRequest, parseTitle } from "../src/server/owner/requests.server";

// Mon 2 Nov 2026, 11:00 AM New York (EST, UTC-5)
const start = Date.parse("2026-11-02T11:00:00-05:00");
const iso = (ms: number) => new Date(ms).toISOString();

test("1h / 2h / 4h end that many hours after start", () => {
  expect(iso(endTimeFor(start, { kind: "hours", hours: 1 }))).toBe("2026-11-02T17:00:00.000Z");
  expect(iso(endTimeFor(start, { kind: "hours", hours: 2 }))).toBe("2026-11-02T18:00:00.000Z");
  expect(iso(endTimeFor(start, { kind: "hours", hours: 4 }))).toBe("2026-11-02T20:00:00.000Z");
  expect(iso(endTimeFor(start, { kind: "hours", hours: 2.5 }))).toBe("2026-11-02T18:30:00.000Z");
});

test("full day ends at 4:30 PM weekday close, 1:00 PM on Saturday", () => {
  expect(iso(endTimeFor(start, { kind: "fullDay" }))).toBe("2026-11-02T21:30:00.000Z");
  const sat = Date.parse("2026-11-07T09:30:00-05:00");
  expect(iso(endTimeFor(sat, { kind: "fullDay" }))).toBe("2026-11-07T18:00:00.000Z");
});

test("2 days ends at close of the next open day, skipping Sunday", () => {
  expect(iso(endTimeFor(start, { kind: "twoDays" }))).toBe("2026-11-03T21:30:00.000Z");
  const sat = Date.parse("2026-11-07T09:30:00-05:00");
  expect(iso(endTimeFor(sat, { kind: "twoDays" }))).toBe("2026-11-09T21:30:00.000Z");
});

test("New York wall times respect daylight saving", () => {
  expect(iso(nyInstant("2026-07-01", 570))).toBe("2026-07-01T13:30:00.000Z");
  expect(iso(nyInstant("2026-12-01", 570))).toBe("2026-12-01T14:30:00.000Z");
});

test("title parsing", () => {
  expect(parseTitle("Website request — Full Detail (approx. 3 hrs) — Jane Smith")).toEqual({
    service: "Full Detail",
    name: "Jane Smith",
  });
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function capture() {
  const calls: { url: string; method: string; body: unknown }[] = [];
  let kept: unknown = {};
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    // The read-back after a write: the calendar answers with what it was last sent.
    if (method === "GET" && String(input).includes("/calendars/events/appointments/"))
      return Response.json({ appointment: kept });
    calls.push({ url: String(input), method, body });
    if (method === "PUT") kept = body;
    return Response.json({});
  }) as unknown as typeof fetch;
  return calls;
}

test("confirm sets status confirmed with the real end time", async () => {
  const calls = capture();
  await confirmRequest(createCrm("x"), {
    id: "a1",
    startTime: iso(start),
    choice: { kind: "hours", hours: 2 },
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.method).toBe("PUT");
  expect(calls[0]?.url).toBe(
    "https://services.leadconnectorhq.com/calendars/events/appointments/a1",
  );
  expect(calls[0]?.body).toEqual({
    appointmentStatus: "confirmed",
    startTime: "2026-11-02T16:00:00.000Z",
    endTime: "2026-11-02T18:00:00.000Z",
    assignedUserId: "G6ttznE3iWPWGtSzIDID",
    ignoreFreeSlotValidation: true,
    ignoreDateRange: true,
    toNotify: false,
  });
});

test("decline deletes the appointment (never cancels)", async () => {
  const calls = capture();
  await declineRequest(createCrm("x"), "a1");
  expect(calls).toHaveLength(1);
  expect(calls[0]?.method).toBe("DELETE");
  expect(calls[0]?.url).toBe("https://services.leadconnectorhq.com/calendars/events/a1");
  expect(JSON.stringify(calls)).not.toContain("cancel");
});
