// Every job length the owner app offers must reach the calendar exactly as
// chosen, and a calendar that says no must never be reported as done.
//
// Proven on this account on 1 Jan 2027: the calendar lists one length, 30
// minutes, and answered every other one with "Selected slot duration is not a
// valid duration option for this calendar" (400), and a new appointment with
// "assignedUserId is required on a team calendar when
// ignoreFreeSlotValidation is true." (422). These are those two answers.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASSIGNED_USER_ID, createCrm } from "../src/server/owner/crm.server";
import { confirmRequest, rescheduleRequest } from "../src/server/owner/requests.server";
import { AppointmentNotDone, failureOf } from "../src/server/owner/appointment-check.server";
import { liveCalendar } from "../src/server/assistant/writes.server";
import {
  DURATION_CHIPS,
  endTimeFor,
  parseCustomHours,
  type DurationChoice,
} from "../src/lib/owner/durations";
import {
  CalendarActFailed,
  calendarSaid,
  failureLine,
  orFail,
  refusalFrom,
  shownFailure,
} from "../src/lib/owner/appointment-failure";
import { recordBookingStatus, type BookingRows } from "../src/server/owner/booking-status.server";
import { nyInstant } from "../src/lib/owner/time";

const DURATION_400 =
  '{"message":"Selected slot duration is not a valid duration option for this calendar","error":"Bad Request","statusCode":400,"traceId":"x"}';
const TEAM_422 =
  '{"message":"assignedUserId is required on a team calendar when ignoreFreeSlotValidation is true.","error":"Unprocessable Entity","statusCode":422,"traceId":"x"}';

type Call = { method: string; url: string; body: Record<string, unknown> | undefined };
type Calendar = {
  calls: Call[];
  /** What a read-back answers. Default: exactly what was last written. */
  shows?: (kept: Record<string, unknown>) => unknown;
  /** Answer to a write. Default: taken. */
  write?: (c: Call) => Response | null;
  readFails?: boolean;
};

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function calendar(over: Partial<Calendar> = {}): Calendar {
  const cal: Calendar = { calls: [], ...over };
  let kept: Record<string, unknown> = {};
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(input),
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
    };
    cal.calls.push(call);
    if (call.method === "GET") {
      // For the read-back test, let the update's pre-read succeed and fail
      // only once there has been a write to check.
      if (cal.readFails && Object.keys(kept).length > 0)
        return new Response("down", { status: 502 });
      return Response.json({ appointment: cal.shows ? cal.shows(kept) : kept });
    }
    const refused = cal.write?.(call);
    if (refused) return refused;
    kept = call.body ?? {};
    return Response.json({ id: "new-1" });
  }) as unknown as typeof fetch;
  return cal;
}
const writes = (c: Calendar) => c.calls.filter((x) => x.method !== "GET");

const START = nyInstant("2027-01-04", 10 * 60);
const startIso = new Date(START).toISOString();

/** Every length the Confirm and Move sheets can send: the five chips and every custom half hour. */
const EVERY_LENGTH: { label: string; choice: DurationChoice }[] = [
  ...DURATION_CHIPS,
  ...Array.from({ length: 144 }, (_, i) => (i + 1) / 2).map((h) => ({
    label: `custom ${h}h`,
    choice: { kind: "hours" as const, hours: parseCustomHours(String(h)) ?? -1 },
  })),
];

describe("every length he can pick goes to the calendar exactly as chosen", () => {
  test("the list really is the five chips and every half hour to 72", () => {
    expect(DURATION_CHIPS.map((c) => c.label)).toEqual(["1h", "2h", "4h", "Full day", "2 days"]);
    expect(EVERY_LENGTH).toHaveLength(149);
    expect(parseCustomHours("72.5")).toBeNull();
    expect(parseCustomHours("0")).toBeNull();
  });

  test("confirm: the override is sent, and the end is the chosen end to the millisecond", async () => {
    for (const { label, choice } of EVERY_LENGTH) {
      const cal = calendar();
      const done = await confirmRequest(createCrm("x"), { id: "a1", startTime: startIso, choice });
      const want = new Date(endTimeFor(START, choice)).toISOString();
      expect({ label, end: done.endTime }).toEqual({ label, end: want });
      expect(writes(cal)).toHaveLength(1);
      expect(writes(cal)[0]?.body).toEqual({
        appointmentStatus: "confirmed",
        startTime: startIso,
        endTime: want,
        assignedUserId: ASSIGNED_USER_ID,
        ignoreFreeSlotValidation: true,
        ignoreDateRange: true,
        toNotify: false,
      });
      // and it was read back before being called done
      expect(cal.calls.at(-1)?.method).toBe("GET");
    }
  });

  test("move: the same, at the new time", async () => {
    for (const { label, choice } of EVERY_LENGTH) {
      const cal = calendar();
      const done = await rescheduleRequest(createCrm("x"), {
        id: "a1",
        date: "2027-01-07",
        minutes: 9 * 60 + 30,
        choice,
      });
      const from = nyInstant("2027-01-07", 9 * 60 + 30);
      expect({ label, ...done }).toEqual({
        label,
        startTime: new Date(from).toISOString(),
        endTime: new Date(endTimeFor(from, choice)).toISOString(),
      });
      expect(writes(cal)[0]?.body?.["ignoreFreeSlotValidation"]).toBe(true);
      expect(writes(cal)[0]?.body?.["assignedUserId"]).toBe(ASSIGNED_USER_ID);
      expect(writes(cal)[0]?.body?.["endTime"]).toBe(done.endTime);
    }
  });

  test("Ask books with the team member named and the override, at the length he said", async () => {
    const cal = calendar();
    const end = new Date(START + 3.5 * 3_600_000).toISOString();
    await liveCalendar(() => createCrm("x")).book({
      contactId: "c1",
      startIso,
      endIso: end,
      title: "interior detail",
    });
    expect(writes(cal)[0]?.body).toMatchObject({
      assignedUserId: ASSIGNED_USER_ID,
      ignoreFreeSlotValidation: true,
      ignoreDateRange: true,
      startTime: startIso,
      endTime: end,
      appointmentStatus: "confirmed",
    });
  });

  test("Ask moves a long job with the override and keeps its status", async () => {
    const cal = calendar();
    const end = new Date(START + 6 * 3_600_000).toISOString();
    await liveCalendar(() => createCrm("x")).move("a1", startIso, end, "new");
    expect(writes(cal)[0]?.body).toMatchObject({
      ignoreFreeSlotValidation: true,
      assignedUserId: ASSIGNED_USER_ID,
      startTime: startIso,
      endTime: end,
      appointmentStatus: "new",
    });
  });

  test("an update keeps the appointment's existing team member", async () => {
    const cal = calendar({
      shows: (k) => ({
        ...k,
        startTime: typeof k["startTime"] === "string" ? k["startTime"] : startIso,
        endTime:
          typeof k["endTime"] === "string"
            ? k["endTime"]
            : new Date(START + 1_800_000).toISOString(),
        assignedUserId: "the-person-already-on-the-job",
      }),
    });
    await confirmRequest(createCrm("x"), {
      id: "a1",
      startTime: startIso,
      choice: { kind: "hours", hours: 3.5 },
    });
    expect(writes(cal)[0]?.body?.["assignedUserId"]).toBe("the-person-already-on-the-job");
  });

  test("nothing in the write path shortens, rounds or snaps a time", () => {
    for (const f of [
      "src/server/owner/appointment-writes.server.ts",
      "src/server/owner/appointment-check.server.ts",
    ]) {
      const src = readFileSync(join(import.meta.dir, "..", f), "utf8")
        .replace(/\/\/.*$/gm, "")
        .replace(/\/\*[\s\S]*?\*\//g, "");
      expect(src).not.toMatch(/Math\.(round|floor|ceil|min|max)|slotDuration|% ?\d/);
    }
  });
});

describe("a calendar that says no is never reported as done", () => {
  test("the refusal from 1 Jan: confirm throws, with the calendar's own sentence", async () => {
    calendar({ write: () => new Response(DURATION_400, { status: 400 }) });
    let thrown: unknown;
    try {
      await confirmRequest(createCrm("x"), {
        id: "a1",
        startTime: startIso,
        choice: { kind: "hours", hours: 4 },
      });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(AppointmentNotDone);
    const line = failureLine("confirm", failureOf(thrown));
    expect(line).toBe(
      'The calendar refused this. It answered: "Selected slot duration is not a valid duration option for this calendar" It is still unconfirmed and the customer has not been told. You can try another length, or call them.',
    );
  });

  test("a move that is refused says it has not moved, and guesses nothing about the time being taken", async () => {
    calendar({ write: () => new Response(DURATION_400, { status: 400 }) });
    const e = await rescheduleRequest(createCrm("x"), {
      id: "a1",
      date: "2027-01-07",
      minutes: 600,
      choice: { kind: "fullDay" },
    }).catch((x: unknown) => x);
    const line = failureLine("move", failureOf(e));
    expect(line).toContain("It has not moved and the customer has not been told a new time.");
    expect(line).not.toMatch(/taken|busy|clash|full/i);
  });

  test("Ask is told the calendar's answer, not a status number", async () => {
    calendar({ write: () => new Response(TEAM_422, { status: 422 }) });
    const e = await liveCalendar(() => createCrm("x"))
      .book({
        contactId: "c1",
        startIso,
        endIso: new Date(START + 3_600_000).toISOString(),
        title: "t",
      })
      .catch((x: unknown) => x);
    expect((e as Error).message).toBe(
      'The calendar refused this. It answered: "assignedUserId is required on a team calendar when ignoreFreeSlotValidation is true." Nothing was booked and the customer has not been told. You can try another time.',
    );
    expect((e as Error).message).not.toMatch(/service error|422/);
  });

  test("a refusal with no sentence says so, and states no cause", () => {
    for (const body of ["", "<html>", "{}", '{"message":42}', `{"message":"${"x".repeat(300)}"}`])
      expect(failureLine("confirm", refusalFrom(400, body))).toBe(
        "The calendar refused this and did not say why. It is still unconfirmed and the customer has not been told. You can call them.",
      );
    expect(calendarSaid('{"message":["a","b"]}')).toBe("a; b");
  });

  test("a team-member refusal does not suggest changing the length", () => {
    const line = failureLine(
      "confirm",
      refusalFrom(
        400,
        '{"message":"No team member is free at this time. Send assignedUserId to choose one."}',
      ),
    );
    expect(line).toBe(
      'The calendar refused this. It answered: "No team member is free at this time. Send assignedUserId to choose one." It is still unconfirmed and the customer has not been told. You can call them.',
    );
    expect(line).not.toContain("another length");
    expect(failureLine("confirm", refusalFrom(400, DURATION_400))).toContain("another length");
  });

  test("the calendar takes the write but shows something else: not done", async () => {
    // It kept the 30-minute placeholder.
    const short = (k: Record<string, unknown>) => ({
      ...k,
      endTime: new Date(START + 1_800_000).toISOString(),
    });
    calendar({ shows: short });
    const e = await confirmRequest(createCrm("x"), {
      id: "a1",
      startTime: startIso,
      choice: { kind: "hours", hours: 2 },
    }).catch((x: unknown) => x);
    expect(failureOf(e)).toEqual({ kind: "differs" });
    for (const shows of [
      (k: Record<string, unknown>) => ({ ...k, appointmentStatus: "new" }),
      (k: Record<string, unknown>) => ({ ...k, startTime: new Date(START + 60_000).toISOString() }),
      (k: Record<string, unknown>) => ({ ...k, deleted: true }),
      () => ({}),
    ]) {
      calendar({ shows });
      const x = await confirmRequest(createCrm("x"), {
        id: "a1",
        startTime: startIso,
        choice: { kind: "hours", hours: 2 },
      }).catch((y: unknown) => y);
      expect(failureOf(x)).toEqual({ kind: "differs" });
    }
  });

  test("the same instant written another way is the same time", async () => {
    calendar({
      shows: (k) => ({
        ...k,
        startTime: "2027-01-04T10:00:00-05:00",
        endTime: "2027-01-04T12:00:00-05:00",
      }),
    });
    await confirmRequest(createCrm("x"), {
      id: "a1",
      startTime: startIso,
      choice: { kind: "hours", hours: 2 },
    });
  });

  test("a read-back that fails is not called confirmed", async () => {
    calendar({ readFails: true });
    const e = await confirmRequest(createCrm("x"), {
      id: "a1",
      startTime: startIso,
      choice: { kind: "hours", hours: 2 },
    }).catch((x: unknown) => x);
    expect(failureOf(e)).toEqual({ kind: "unchecked" });
    expect(failureLine("confirm", failureOf(e))).toContain(
      "Look at the calendar before trying again.",
    );
  });

  test("no access, a fault at the calendar's end, and the unknown are each said as what they are", () => {
    expect(refusalFrom(401, "")).toEqual({ kind: "no_access" });
    expect(refusalFrom(403, "")).toEqual({ kind: "no_access" });
    expect(refusalFrom(503, DURATION_400)).toEqual({ kind: "no_answer" });
    expect(failureOf(new Error("anything"))).toEqual({ kind: "unknown" });
    expect(failureLine("move", { kind: "unknown" })).toBe(
      "That did not go through, and the app does not know why. Look at the calendar before trying again.",
    );
  });

  test("the screen: a refused answer is thrown with its sentence, so the sheet stays open and shows it", () => {
    expect(() => orFail({ ok: false as const, failure: "The calendar refused this." })).toThrow(
      CalendarActFailed,
    );
    expect(orFail({ ok: true as const, endTime: "x" })).toEqual({ ok: true, endTime: "x" });
    expect(shownFailure("confirm", new CalendarActFailed("said"))).toBe("said");
    expect(shownFailure("move", new Error("boom"))).toBe(failureLine("move", { kind: "unknown" }));
  });

  test("the server answers ok:false with the sentence, before any job or customer text", () => {
    const src = readFileSync(
      join(import.meta.dir, "../src/lib/owner/requests.functions.ts"),
      "utf8",
    );
    const confirm = src.slice(
      src.indexOf("export const ownerConfirmRequest"),
      src.indexOf("export const ownerRescheduleRequest"),
    );
    expect(confirm.indexOf("return { ok: false as const, failure: failureLine(")).toBeGreaterThan(
      0,
    );
    expect(confirm.indexOf("return { ok: false as const")).toBeLessThan(
      confirm.indexOf("jobForConfirmed("),
    );
    expect(confirm.indexOf("return { ok: false as const")).toBeLessThan(
      confirm.indexOf("textCustomer("),
    );
    const move = src.slice(
      src.indexOf("export const ownerRescheduleRequest"),
      src.indexOf("export const ownerDeclineRequest"),
    );
    expect(move.indexOf("return { ok: false as const")).toBeLessThan(move.indexOf("textCustomer("));
  });

  test("no screen says a time 'may be taken' or tells him to just try again after a refusal", () => {
    const view = readFileSync(
      join(import.meta.dir, "../src/components/owner/RequestsView.tsx"),
      "utf8",
    );
    expect(view).not.toMatch(/may be taken/);
    expect(view).not.toMatch(/Couldn't confirm\. Try again\./);
  });
});

describe("the website booking row says what he did, from now on", () => {
  const rowsOf = (found: { id: string; phone: string | null; email: string | null }[]) => {
    const set: unknown[] = [];
    const days: string[] = [];
    const rows: BookingRows = {
      find: async (day) => (days.push(day), found),
      set: async (...a) => void set.push(a),
    };
    return { rows, set, days };
  };
  const appt = { phone: "+1 (973) 902-9738", email: "T@Example.com", startTime: startIso };

  test("one match on the day asked for and the number's last ten digits is recorded, with when and who", async () => {
    const { rows, set, days } = rowsOf([
      { id: "r1", phone: "9739029738", email: "other@example.com" },
      { id: "r2", phone: "2015550000", email: "someone@example.com" },
    ]);
    expect(
      await recordBookingStatus(
        rows,
        appt,
        "booked",
        "owner-1",
        Date.parse("2027-01-02T15:00:00Z"),
      ),
    ).toBe("recorded");
    expect(days).toEqual(["2027-01-04"]);
    expect(set).toEqual([["r1", "booked", "2027-01-02T15:00:00.000Z", "owner-1"]]);
  });

  test("no match, or more than one, records nothing: never the wrong customer's row", async () => {
    const none = rowsOf([{ id: "r2", phone: "2015550000", email: null }]);
    expect(await recordBookingStatus(none.rows, appt, "closed", "o")).toBe("no_row");
    const two = rowsOf([
      { id: "r1", phone: "9739029738", email: null },
      { id: "r3", phone: null, email: "t@example.com" },
    ]);
    expect(await recordBookingStatus(two.rows, appt, "booked", "o")).toBe("unclear");
    expect([...none.set, ...two.set]).toEqual([]);
    expect(await recordBookingStatus(none.rows, null, "booked", "o")).toBe("no_row");
  });

  test("it never throws: a record that cannot be written does not fail what he did", async () => {
    const rows: BookingRows = {
      find: async () => {
        throw new Error("db down");
      },
      set: async () => {},
    };
    expect(await recordBookingStatus(rows, appt, "booked", "o")).toBe("failed");
  });
});
