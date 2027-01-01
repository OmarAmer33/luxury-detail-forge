import { expect, test } from "bun:test";
import { waitingLists } from "../src/lib/owner/waiting";
import { renderToStaticMarkup } from "react-dom/server";
import {
  bookingProblemDetail,
  bookingProblemLine,
  bookingProblems,
  type BookingOutcomeRow,
} from "../src/lib/owner/booking-health";
import { findClashes } from "../src/lib/owner/clashes";
import { listRequests, listToday, confirmRequest } from "../src/server/owner/requests.server";
import type { Crm } from "../src/server/owner/crm.server";
import { TodayView } from "../src/components/owner/TodayView";
import {
  RequestCard,
  RequestsView,
  type RequestActions,
} from "../src/components/owner/RequestsView";
import {
  makeDemoBookingProblems,
  makeDemoJobs,
  makeDemoRequests,
} from "../src/lib/owner/demo-fixtures";
import { ownerSmsBody, ownerSmsEnabled } from "../src/server/booking/owner-sms.server";

const NOW = Date.parse("2026-12-09T15:00:00Z");
const noop: RequestActions = {
  confirm: async () => {},
  reschedule: async () => {},
  decline: async () => {},
};
const row = (over: Partial<BookingOutcomeRow>): BookingOutcomeRow => ({
  id: "b1",
  created_at: new Date(NOW - 3_600_000).toISOString(),
  name: "Jane Smith",
  phone: "2025550100",
  vehicle: "2021 BMW X5",
  service: "Full Detail",
  preferred_date: "2026-12-11",
  preferred_time: "11:00 AM",
  crm_synced: true,
  email_sent: true,
  ...over,
});

// ---- A3: bookings that didn't come through ---------------------------------
test("only a recorded failure counts; a blank outcome and a clean booking do not", () => {
  const out = bookingProblems(
    [
      row({ id: "ok" }),
      row({ id: "old-unrecorded", crm_synced: null, email_sent: null }),
      row({ id: "no-diary", crm_synced: false }),
      row({ id: "no-email", email_sent: false }),
    ],
    NOW,
    null,
  );
  expect(out.map((p) => p.id).sort()).toEqual(["no-diary", "no-email"]);
});

test("a failure older than seven days is not shown", () => {
  const eight = new Date(NOW - 8 * 86_400_000).toISOString();
  const six = new Date(NOW - 6 * 86_400_000).toISOString();
  const out = bookingProblems(
    [
      row({ id: "old", crm_synced: false, created_at: eight }),
      row({ id: "recent", crm_synced: false, created_at: six }),
    ],
    NOW,
    null,
  );
  expect(out.map((p) => p.id)).toEqual(["recent"]);
});

test("the line says what it means, counts honestly, and names the CRM he knows but never a field or another system", () => {
  expect(bookingProblemLine([])).toBeNull();
  const diary = bookingProblems(
    [row({ id: "a", crm_synced: false }), row({ id: "b", crm_synced: false })],
    NOW,
    null,
  );
  expect(bookingProblemLine(diary)).toBe(
    "2 website bookings in the last 7 days didn't reach your CRM",
  );
  const email = bookingProblems([row({ email_sent: false })], NOW, null);
  expect(bookingProblemLine(email)).toBe(
    "1 website booking in the last 7 days wasn't emailed to the shop",
  );
  const mixed = bookingProblems(
    [row({ id: "a", crm_synced: false }), row({ id: "b", email_sent: false })],
    NOW,
    null,
  );
  expect(bookingProblemLine(mixed)).toBe(
    "2 website bookings in the last 7 days didn't fully come through",
  );
  for (const p of [...diary, ...email, ...mixed]) {
    const words = `${bookingProblemLine([p])} ${bookingProblemDetail(p)}`;
    expect(words).not.toMatch(
      /crm_|synced|email_sent|gohighlevel|highlevel|leadconnector|lovable|diary/i,
    );
  }
});

const today = (problems = makeDemoBookingProblems(NOW), failed = false) =>
  renderToStaticMarkup(
    <TodayView
      allOpen
      needs={makeDemoRequests(NOW)}
      today={makeDemoJobs(NOW)}
      bookingProblems={problems}
      bookingCheckFailed={failed}
      fetchedAt={NOW}
      status="success"
      offline={false}
      onRefresh={() => undefined}
    />,
  );

test("Today shows nothing at all when no booking failed", () => {
  const html = today([]);
  expect(html).not.toContain("didn&#x27;t come through");
  expect(html).not.toContain("See which");
  expect(html).not.toContain("Couldn&#x27;t check");
});

test("Today shows one plain line with a way to see which when bookings failed", () => {
  const html = today();
  expect(html).toContain("2 website bookings in the last 7 days didn&#x27;t fully come through");
  expect(html).toContain("See which");
  expect(html).not.toMatch(/crm_synced|email_sent/);
});

test("Today says so when the check itself could not run", () => {
  expect(today([], true)).toContain(
    "Couldn&#x27;t check whether every website booking came through",
  );
});

// ---- A4: double bookings ---------------------------------------------------
const ev = (id: string, status: string, start: string, end: string, extra = {}) => ({
  id,
  appointmentStatus: status,
  startTime: start,
  endTime: end,
  contactId: `c-${id}`,
  title: `Website request — Full Detail (approx. 3 hrs) — Person ${id}`,
  ...extra,
});

test("a request clashes with any live appointment it overlaps, and with nothing else", () => {
  const clashes = findClashes([
    ev("req", "new", "2026-12-11T16:00:00Z", "2026-12-11T16:30:00Z"),
    ev("job", "confirmed", "2026-12-11T14:30:00Z", "2026-12-11T19:00:00Z"),
    ev("req2", "new", "2026-12-11T16:00:00Z", "2026-12-11T16:30:00Z"),
    ev("cancelled", "cancelled", "2026-12-11T16:00:00Z", "2026-12-11T16:30:00Z"),
    ev("deleted", "confirmed", "2026-12-11T16:00:00Z", "2026-12-11T16:30:00Z", { deleted: true }),
    ev("next", "new", "2026-12-11T16:30:00Z", "2026-12-11T17:00:00Z"),
    ev("other-day", "confirmed", "2026-12-12T16:00:00Z", "2026-12-12T18:00:00Z"),
  ]);
  expect(clashes.get("req")).toEqual(["job", "req2"]);
  expect(clashes.get("req2")).toEqual(["job", "req"]);
  // Back-to-back is not a clash, but it does sit inside the long confirmed job.
  expect(clashes.get("next")).toEqual(["job"]);
  // Confirmed jobs are never flagged themselves: overlapping jobs are normal shop work.
  expect(clashes.has("job")).toBe(false);
  expect(clashes.has("cancelled")).toBe(false);
});

test("two confirmed jobs on the same time are not a clash", () => {
  const clashes = findClashes([
    ev("a", "confirmed", "2026-12-11T14:30:00Z", "2026-12-11T19:00:00Z"),
    ev("b", "confirmed", "2026-12-11T15:00:00Z", "2026-12-11T18:00:00Z"),
  ]);
  expect(clashes.size).toBe(0);
});

const clashCrm = (calls: string[] = []) =>
  ({
    listEvents: async () => [
      ev("req", "new", "2026-12-11T16:00:00Z", "2026-12-11T16:30:00Z"),
      ev("job", "confirmed", "2026-12-11T14:30:00Z", "2026-12-11T19:00:00Z"),
      ev("free", "new", "2026-12-14T16:00:00Z", "2026-12-14T16:30:00Z"),
    ],
    getContact: async (id: string) => {
      calls.push(id);
      return { phone: "+15550100000" };
    },
    vehicleFieldId: async () => null,
  }) as unknown as Crm;

test("Requests and Today both carry the other appointment, so both can be seen", async () => {
  const requests = await listRequests(clashCrm(), NOW);
  const clash = requests.find((r) => r.id === "req");
  expect(clash?.clashesWith).toEqual([
    {
      id: "job",
      name: "Person job",
      service: "Full Detail",
      vehicle: null,
      startTime: "2026-12-11T14:30:00.000Z",
      endTime: "2026-12-11T19:00:00.000Z",
      confirmed: true,
    },
  ]);
  expect(requests.find((r) => r.id === "free")?.clashesWith).toBeUndefined();
  // The confirmed job is still not listed as a request.
  expect(requests.map((r) => r.id).sort()).toEqual(["free", "req"]);
  const t = await listToday(clashCrm(), NOW);
  expect(t.needs.find((r) => r.id === "req")?.clashesWith?.[0]?.id).toBe("job");
});

test("without a clash, no extra contact is read", async () => {
  const calls: string[] = [];
  const crm = {
    listEvents: async () => [
      ev("free", "new", "2026-12-14T16:00:00Z", "2026-12-14T16:30:00Z"),
      ev("job", "confirmed", "2026-12-11T14:30:00Z", "2026-12-11T19:00:00Z"),
    ],
    getContact: async (id: string) => {
      calls.push(id);
      return null;
    },
    vehicleFieldId: async () => null,
  } as unknown as Crm;
  await listRequests(crm, NOW);
  expect(calls).toEqual(["c-free"]);
});

test("a clashing card is marked as a clash and shows both appointments", async () => {
  const requests = await listRequests(clashCrm(), NOW);
  const r = requests.find((x) => x.id === "req")!;
  const html = renderToStaticMarkup(
    <RequestCard r={r} state="later" now={NOW} offline={false} onOpen={() => {}} />,
  );
  expect(html).toContain('data-clash="true"');
  expect(html).toContain("Clash — this time is already taken");
  expect(html).toContain("Person req");
  expect(html).toContain("Person job");
  expect(html).toContain("Already confirmed in your CRM");
  const plain = renderToStaticMarkup(
    <RequestCard
      r={requests.find((x) => x.id === "free")!}
      state="later"
      now={NOW}
      offline={false}
      onOpen={() => {}}
    />,
  );
  expect(plain).not.toContain("Clash");
});

test("the clash shows on the request, wherever it is listed", async () => {
  const requests = await listRequests(clashCrm(), NOW);
  const onRequests = renderToStaticMarkup(
    <RequestsView
      requests={requests}
      status="success"
      checkedAt={NOW}
      onRetry={() => {}}
      actions={noop}
      offline={false}
    />,
  );
  expect(onRequests).toContain("Clash — this time is already taken");
  // Today repeats nothing that is waiting on him: the clash is on Waiting.
  const lists = waitingLists({ requests, inquiries: [], conversations: [] }, NOW);
  expect([...lists.confirm, ...lists.missed].some((r) => r.clashesWith?.length)).toBe(true);
});

// ---- A5: what Confirm writes -----------------------------------------------
test("Confirm appointment moves the appointment out of new, to confirmed", async () => {
  const patches: unknown[] = [];
  const crm = {
    updateAppointment: async (_id: string, p: unknown) => void patches.push(p),
    // The read-back: the calendar shows what it was last sent.
    readAppointment: async () => ({ ...(patches.at(-1) as object), deleted: false }),
  } as unknown as Crm;
  await confirmRequest(crm, {
    id: "req",
    startTime: "2026-12-11T16:00:00Z",
    choice: { kind: "hours", hours: 3 },
  });
  expect(patches).toEqual([
    {
      appointmentStatus: "confirmed",
      startTime: "2026-12-11T16:00:00.000Z",
      endTime: "2026-12-11T19:00:00.000Z",
    },
  ]);
});

// ---- A1: the text itself ---------------------------------------------------
test("the shop text is one short line with no opt-out or sign-off", () => {
  const body = ownerSmsBody({
    name: "  Maximiliana\nWolfeschlegel-Hartenstein von und zu Example-Longname  ",
    vehicle: "2021 Mercedes-Benz GLS 580 4MATIC — obsidian black metallic, with roof box",
    service: "Ceramic Coating + Paint Correction + Interior Detail package (deluxe)",
    date: "2026-12-11",
    time: "11:00 AM",
  });
  expect(body).not.toContain("\n");
  expect(body.length).toBeLessThanOrEqual(220);
  expect(body).toContain("Fri Dec 11 at 11:00 AM");
  expect(body).toMatch(/Open the shop app to confirm or decline\.$/);
  expect(body).not.toMatch(/stop|unsubscribe|opt.?out|top elite/i);
});

test("the shop text is off unless the flag is exactly true on the real site", () => {
  expect(ownerSmsEnabled("true", "topeliteauto.com")).toBe(true);
  expect(ownerSmsEnabled("true", "www.topeliteauto.com")).toBe(true);
  for (const [flag, host] of [
    [undefined, "topeliteauto.com"],
    ["false", "topeliteauto.com"],
    ["True", "topeliteauto.com"],
    ["true", "localhost"],
    ["true", "top-elite-auto.lovable.app"],
    ["true", "id-preview--1f172757.lovable.app"],
    ["true", "topeliteauto.com.evil.example"],
    ["true", null],
  ] as const)
    expect(ownerSmsEnabled(flag, host)).toBe(false);
});
