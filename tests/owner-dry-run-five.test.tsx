// Five things that would have misled the owner on his first real day:
// the go-live line, texts the test list would hold, a take-back that Wave
// refused, a payment interrupted mid-save, and a booking for a different car.
// Offline: pure logic and static renders. Nothing is sent and Wave is a stub.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { goLiveLine, goLiveLineMs } from "../src/lib/owner/go-live";
import {
  NO_WAVE_ID,
  SAVING_STUCK_MS,
  STUCK_NOTE,
  WRITES_OFF,
  jobToAttach,
  mayCreateJob,
  removalNote,
  reversalFailureLine,
  reversalLine,
  sameVehicle,
  settleReversal,
  stuckSaving,
  unsavedFrom,
  unsavedLine,
  type Job,
  type MoneyEvent,
  type RemovalOutcome,
} from "../src/lib/owner/jobs";
import { needsBooking, type SentQuote } from "../src/lib/owner/quotes";
import { textStateFor } from "../src/lib/messaging/consent";
import { parseAllowlist } from "../src/lib/messaging/send-allowlist";
import {
  RequestCard,
  RequestSheet,
  textCaption,
  textMissed,
} from "../src/components/owner/RequestsView";
import { declineOutcome, declineStopLine } from "../src/lib/owner/decline-undo";
import { SEND_HELD_BUTTON, sendHeldAfter, sendHeldNote } from "../src/lib/owner/inbox";
import { JobView, stepTextMissed } from "../src/components/owner/JobView";
import { DEMO_SETTINGS } from "../src/components/owner/DemoJob";
import type { OwnerRequest } from "../src/lib/owner/types";

const ROOT = join(import.meta.dir, "..");
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

// ---- 1. The go-live line -------------------------------------------------------
describe("the go-live line is the start of the shop's day, not the instant of the first tap", () => {
  // He first signs in at 2:00 PM New York on Monday 14 Dec 2026 (EST, UTC-5).
  const tap = "2026-12-14T19:00:00Z";
  const line = goLiveLineMs(tap);

  test("it is midnight New York that day", () => {
    expect(iso(line)).toBe("2026-12-14T05:00:00.000Z");
    expect(goLiveLine(tap)).toBe("2026-12-14T05:00:00.000Z");
  });

  test("an appointment earlier the same local day can be opened; one the day before cannot", () => {
    const noonSameDay = Date.parse("2026-12-14T17:00:00Z"); // 12:00 PM, two hours before the tap
    const firstSlot = Date.parse("2026-12-14T14:30:00Z"); // 9:30 AM
    const dayBefore = Date.parse("2026-12-13T21:00:00Z"); // 4:00 PM Sunday
    const lastMinuteBefore = Date.parse("2026-12-14T04:59:00Z"); // 11:59 PM Sunday
    expect(mayCreateJob(line, noonSameDay)).toBe(true);
    expect(mayCreateJob(line, firstSlot)).toBe(true);
    expect(mayCreateJob(line, dayBefore)).toBe(false);
    expect(mayCreateJob(line, lastMinuteBefore)).toBe(false);
    // With the raw instant, the trap: his own noon appointment was "from before he started".
    expect(mayCreateJob(Date.parse(tap), noonSameDay)).toBe(false);
  });

  test("an evening tap that is already tomorrow in UTC still draws the line on his own day", () => {
    // 8:00 PM New York on the 14th is 01:00 UTC on the 15th.
    const late = goLiveLineMs("2026-12-15T01:00:00Z");
    expect(iso(late)).toBe("2026-12-14T05:00:00.000Z");
    // A UTC truncation would have put the line after the tap itself.
    expect(late!).toBeLessThan(Date.parse("2026-12-15T00:00:00Z"));
  });

  test("daylight saving: midnight is taken from the shop's clock on that day", () => {
    // Summer (EDT, UTC-4): midnight is 04:00 UTC.
    expect(iso(goLiveLineMs("2027-07-01T18:00:00Z"))).toBe("2027-07-01T04:00:00.000Z");
    // The day clocks go forward (14 Mar 2027): midnight is still EST, though the tap is in EDT.
    expect(iso(goLiveLineMs("2027-03-14T14:00:00Z"))).toBe("2027-03-14T05:00:00.000Z");
    // The day clocks go back (7 Nov 2027): midnight is still EDT, though the tap is in EST.
    expect(iso(goLiveLineMs("2027-11-07T15:00:00Z"))).toBe("2027-11-07T04:00:00.000Z");
  });

  test("it never moves earlier than that day, applying it twice changes nothing, and unset stays unset", () => {
    expect(goLiveLineMs(line)).toBe(line);
    expect(goLiveLine(goLiveLine(tap))).toBe(goLiveLine(tap));
    for (const none of [null, undefined, "", "not a date"]) {
      expect(goLiveLineMs(none)).toBeNull();
      expect(goLiveLine(none as string | null)).toBeNull();
    }
    expect(mayCreateJob(goLiveLineMs(null), Date.parse(tap))).toBe(false);
  });

  test("a quote accepted earlier that same day is his to book, like the appointment", () => {
    const q: SentQuote = {
      id: "q1",
      number: "101",
      customer: "Ben Allan",
      email: "ben@example.com",
      service: "Full Detail",
      totalCents: 31982,
      dueDate: "2026-12-31",
      events: [{ type: "accepted", at: "2026-12-14T15:00:00Z" }],
    };
    const now = Date.parse("2026-12-14T20:00:00Z");
    expect(needsBooking(q, now, line)).toBe(true);
    // With the raw instant it was history: accepted at 10:00 AM, he signed in at 2:00 PM.
    expect(needsBooking(q, now, Date.parse(tap))).toBe(false);
    // The day before is still history.
    const before = { ...q, events: [{ type: "accepted" as const, at: "2026-12-13T21:00:00Z" }] };
    expect(needsBooking(before, now, line)).toBe(false);
  });

  test("every reader of the stored start passes it through the line, and the support exclusion is untouched", () => {
    const readers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !path.includes("integrations")) {
          const src = readFileSync(path, "utf8");
          if (src.includes('rpc("owner_app_started_at")')) {
            readers.push(path.slice(ROOT.length + 1));
            expect(src).toMatch(/goLiveLine(Ms)?\(/);
            expect(src).not.toMatch(/Date\.parse\((start\.)?data\)/);
          }
        }
      }
    };
    walk(join(ROOT, "src"));
    expect(readers.sort()).toEqual([
      "src/lib/owner/app-start.ts",
      "src/server/nudges/nudge-run.server.ts",
      "src/server/owner/jobs.server.ts",
    ]);
    // The function that decides whose tap counts was not changed by this.
    const migrations = readdirSync(join(ROOT, "drizzle/migrations")).filter(
      (f) =>
        f.endsWith(".sql") &&
        readFileSync(join(ROOT, "drizzle/migrations", f), "utf8").includes(
          "FUNCTION public.owner_app_started_at",
        ),
    );
    expect(migrations.sort()).toEqual([
      "0011_owner_app_started_at.sql",
      "0012_owner_app_started_at_for_scheduled_run.sql",
    ]);
    expect(readFileSync(join(ROOT, "drizzle/migrations", migrations[1]!), "utf8")).toContain(
      "WHERE a.support = false",
    );
  });
});

// ---- 2. Texts the test list would hold -----------------------------------------
describe("the app never promises a text the test list will hold back", () => {
  const consent = [
    { phone: "(201) 555-0100", transactional_consent: true, created_at: "2026-12-01T10:00:00Z" },
    { phone: "2015550111", transactional_consent: true, created_at: "2026-12-01T10:00:00Z" },
    { phone: "2015550122", transactional_consent: false, created_at: "2026-12-01T10:00:00Z" },
  ];
  const list = parseAllowlist("+1 (201) 555-0100, owner@example.com");

  test("it is decided per customer, in the order the send itself checks", () => {
    expect(textStateFor("201-555-0100", true, consent, list)).toBe("ready"); // on the list
    expect(textStateFor("2015550111", true, consent, list)).toBe("held"); // agreed, not on it
    expect(textStateFor("2015550122", true, consent, list)).toBe("no_consent"); // consent comes first
    expect(textStateFor("555", true, consent, list)).toBe("no_phone");
    expect(textStateFor("2015550111", false, consent, list)).toBe("off");
    // No list set: nothing changes.
    expect(textStateFor("2015550111", true, consent, null)).toBe("ready");
    // A list nothing on which could be read allows nobody.
    expect(textStateFor("2015550100", true, consent, parseAllowlist("nonsense"))).toBe("held");
  });

  const request: OwnerRequest = {
    id: "a1",
    name: "Jeffrey Stone",
    service: "Full Detail",
    vehicle: "2021 BMW X5",
    phone: "(201) 555-0111",
    startTime: "2026-12-16T15:00:00.000Z",
    endTime: "2026-12-16T15:30:00.000Z",
    createdAt: null,
    textState: "held",
  };
  const actions = { confirm: async () => {}, reschedule: async () => {}, decline: async () => {} };
  const sheet = (kind: "confirm" | "reschedule" | "decline") =>
    renderToStaticMarkup(
      <RequestSheet
        sheet={{ kind, r: request }}
        actions={actions}
        offline={false}
        onClose={() => {}}
      />,
    );

  test("the card says no text goes, and why", () => {
    expect(textCaption(request)).toBe(
      "No text goes to Jeffrey: their number isn't on the test list. They still get an email.",
    );
    expect(textCaption({ ...request, textState: "ready" })).toBe(
      "Jeffrey gets a text and an email.",
    );
    const card = renderToStaticMarkup(
      <RequestCard
        r={request}
        state="later"
        now={Date.parse("2026-12-15T15:00:00Z")}
        offline={false}
        onOpen={() => {}}
      />,
    );
    expect(card).not.toContain("gets a text");
  });

  test("confirm and move say no text goes, name the test list, and say the email still goes", () => {
    for (const kind of ["confirm", "reschedule"] as const) {
      const html = sheet(kind);
      expect(html).toContain("No text goes to Jeffrey");
      expect(html).toContain(
        "Jeffrey still gets an email from the appointments system within seconds, saying the appointment is confirmed. That can&#x27;t be switched off from here.",
      );
      expect(html).toContain(
        "Jeffrey&#x27;s number isn&#x27;t on the test list, so the text is held back. Call if they need to know.",
      );
      expect(html).toContain("— emails Jeffrey");
      expect(html).not.toMatch(/no message sent|No text or email/);
      expect(html).not.toContain("gets this text when you");
      expect(html).not.toContain("texts Jeffrey");
      expect(html).not.toContain("Texting customers is switched off");
    }
  });

  test("decline will not offer a text it cannot send", () => {
    const html = sheet("decline");
    expect(html).toMatch(/<button disabled="" class="[^"]*">Text Jeffrey and remove the request/);
    expect(html).toContain(
      "Jeffrey&#x27;s number isn&#x27;t on the test list, so no text can go. Call instead.",
    );
  });

  test("the gate and the list themselves are not what changed", () => {
    const gate = readFileSync(join(ROOT, "src/server/outbound/send-gate.server.ts"), "utf8");
    expect(gate).toContain('reason: "not_listed"');
    // Both places that mark a customer hand the list to the one rule.
    for (const f of ["src/lib/owner/requests.functions.ts", "src/lib/owner/jobs.functions.ts"])
      expect(readFileSync(join(ROOT, f), "utf8")).toContain("sendListForPreview()");
  });
});

// ---- 3. A take-back Wave refused -------------------------------------------------
describe("taking a payment back says what Wave did, and can be tried again", () => {
  const inWave = { writeState: "saved" as const, waveId: "wave-pay-1" };
  const calls: string[] = [];
  const answer = (out: RemovalOutcome) => async (id: string) => {
    calls.push(id);
    return out;
  };

  test("Wave let go: removed, and the row is settled", async () => {
    calls.length = 0;
    const out = await settleReversal({ writeState: "saving" }, inWave, answer({ state: "saved" }));
    expect(out).toEqual({
      wave: { state: "removed" },
      patch: { write_state: "saved", failure: null },
    });
    // The one thing sent to Wave was the removal of the original payment.
    expect(calls).toEqual(["wave-pay-1"]);
    expect(removalNote(out.wave)).toBeNull();
  });

  test("Wave refused, or gave no clear answer: that is what he is told, never 'done'", async () => {
    const refused = await settleReversal(
      { writeState: "saving" },
      inWave,
      answer({ state: "not_saved", reason: "Wave turned it down (400)" }),
    );
    expect(refused.patch).toEqual({
      write_state: "not_saved",
      failure: "Wave turned it down (400)",
    });
    expect(removalNote(refused.wave)).toBe(
      "It's taken back on this job, but Wave still has the payment: Wave turned it down (400). Tap Retry on the taken-back line.",
    );
    const unsure = await settleReversal(
      { writeState: "saving" },
      inWave,
      answer({ state: "unsure", reason: "No answer from Wave" }),
    );
    expect(unsure.patch?.write_state).toBe("unsure");
    expect(removalNote(unsure.wave)).toBe(
      "It's taken back on this job, but the app can't tell whether Wave let go of the payment: No answer from Wave. Tap Check again on the taken-back line.",
    );
    const off = await settleReversal({ writeState: "saving" }, inWave, answer({ state: "off" }));
    expect(off.patch).toEqual({ write_state: "not_saved", failure: WRITES_OFF });
    expect(removalNote(off.wave)).toContain("Wave still has the payment");
  });

  test("a failed take-back is retried as a removal, and one that went through is never sent again", async () => {
    calls.length = 0;
    for (const state of ["not_saved", "unsure", "saving"] as const) {
      const again = await settleReversal({ writeState: state }, inWave, answer({ state: "saved" }));
      expect(again.wave).toEqual({ state: "removed" });
    }
    expect(calls).toEqual(["wave-pay-1", "wave-pay-1", "wave-pay-1"]);
    calls.length = 0;
    const settled = await settleReversal(
      { writeState: "saved" },
      inWave,
      answer({ state: "saved" }),
    );
    expect(settled).toEqual({ wave: { state: "removed" }, patch: null });
    expect(calls).toEqual([]);
  });

  test("a payment that never reached Wave has nothing to remove, and Wave is not asked", async () => {
    calls.length = 0;
    for (const writeState of ["not_saved", "unsure", "saving"] as const) {
      const out = await settleReversal(
        { writeState: "saved" },
        { writeState, waveId: null },
        answer({ state: "saved" }),
      );
      expect(out).toEqual({ wave: { state: "none" }, patch: null });
    }
    expect(calls).toEqual([]);
    // Wave has it but the app holds no id for it: said, not passed off as done.
    const noId = await settleReversal(
      { writeState: "saving" },
      { writeState: "saved", waveId: null },
      answer({ state: "saved" }),
    );
    expect(noId.wave).toEqual({ state: "not_saved", reason: NO_WAVE_ID });
    expect(calls).toEqual([]);
  });

  test("on the server: the real outcome is returned, a taken-back row is retried as a removal, and an undone payment is still never re-sent", () => {
    const src = readFileSync(join(ROOT, "src/lib/owner/jobs.functions.ts"), "utf8");
    const reverse = src.slice(src.indexOf("export const ownerReversePayment"));
    const handler = reverse.slice(0, reverse.indexOf("/** One text about a job"));
    expect(handler).toContain("return { ok: true as const, wave };");
    expect(handler).not.toMatch(/return \{ ok: true as const \};/);
    const push = src.slice(
      src.indexOf("async function pushPayment"),
      src.indexOf("export const ownerTakePayment"),
    );
    const toRemoval = push.indexOf(
      "if (row.reverses) return { event: (await pushReversal(ownerId, row.id)).event };",
    );
    const undoneGuard = push.indexOf("if (wasUndone(undoneRead)) return { event: toEvent(row) };");
    const firstWave = push.indexOf("saveJobPayment");
    expect(toRemoval).toBeGreaterThan(-1);
    expect(undoneGuard).toBeGreaterThan(toRemoval);
    expect(firstWave).toBeGreaterThan(undoneGuard);
    // The removal path can reach only the removal, never a payment write.
    const removal = src.slice(
      src.indexOf("async function pushReversal"),
      src.indexOf("/** Sends one recorded payment"),
    );
    expect(removal).toContain("removeJobPayment");
    expect(removal).not.toMatch(/saveJobPayment|ensureJobInvoice/);
  });

  test("the taken-back line only reads as settled when Wave has let go", () => {
    expect(reversalLine("saved")).toBe("Entered wrong, taken back");
    expect(reversalLine("not_saved")).toBe("Taken back here, but Wave still has this payment");
    expect(reversalLine("unsure")).toBe("Taken back here · not sure Wave let go of it");
    expect(reversalLine("saving")).toBe("Taken back here · taking it out of Wave…");
    expect(reversalFailureLine(WRITES_OFF)).toBe(
      "Saving to Wave isn't switched on yet, so Wave still has this payment.",
    );
    expect(reversalFailureLine("Wave turned it down (400)")).toBe("Wave turned it down (400)");
  });
});

// ---- 3 and 4 on the job screen ---------------------------------------------------
const NOW = Date.parse("2026-12-14T17:00:00Z");
const ev = (id: string, cents: number, extra: Partial<MoneyEvent> = {}): MoneyEvent => ({
  id,
  jobId: "job-1",
  amountCents: cents,
  method: "cash",
  takenAt: new Date(NOW - 3_600_000).toISOString(),
  source: "app",
  writeState: "saved",
  failure: null,
  waveId: `wave-${id}`,
  reverses: null,
  ...extra,
});
const job = (extra: Partial<Job> = {}): Job => ({
  id: "job-1",
  createdAt: new Date(NOW).toISOString(),
  origin: "confirmed_request",
  name: "Ben Allan",
  phone: "(908) 555-0142",
  email: "ben@example.com",
  vehicle: "2021 BMW X5",
  service: "Full Detail",
  scheduledStart: null,
  appointmentId: "appt-1",
  estimateId: null,
  invoiceId: null,
  status: "booked",
  readyAt: null,
  doneAt: null,
  ...extra,
});
const screen = (events: MoneyEvent[], now = NOW) =>
  renderToStaticMarkup(
    <JobView
      job={job()}
      events={events}
      totalCents={31982}
      totalNote={null}
      settings={{ ...DEMO_SETTINGS }}
      texts={{ on: false, state: "off", reviewLink: false }}
      writesOn
      photos={[]}
      offline={false}
      actions={{
        takePayment: async () => ev("x", 1),
        retry: async () => ev("x", 1),
        undo: async () => ({ ok: true as const, wave: { state: "none" as const } }),
        setStatus: async () => ({ ok: true, text: null }),
        addPhoto: async () => undefined,
      }}
      onBack={() => {}}
      now={now}
    />,
  );

describe("the job screen", () => {
  test("a take-back Wave refused shows as still in Wave, with a way to try again", () => {
    const html = screen([
      ev("pay", 5000),
      ev("back", -5000, {
        reverses: "pay",
        writeState: "not_saved",
        failure: "Wave turned it down (400)",
        waveId: null,
      }),
    ]);
    expect(html).toContain("Taken back here, but Wave still has this payment");
    expect(html).toContain("Wave turned it down (400)");
    expect(html).toContain("Retry taking it out of Wave");
    expect(html).not.toContain("Retry saving to Wave");
  });

  test("a take-back that went through shows no button and no alarm", () => {
    const html = screen([ev("pay", 5000), ev("back", -5000, { reverses: "pay", waveId: null })]);
    expect(html).toContain("Entered wrong, taken back");
    expect(html).not.toContain("Retry");
    expect(html).not.toContain("Check again");
  });

  test("a payment left 'saving' past the limit says so and offers Check again; one in flight is left alone", () => {
    const taken = new Date(NOW - SAVING_STUCK_MS - 1000).toISOString();
    const stuck = screen([ev("p", 5000, { writeState: "saving", waveId: null, takenAt: taken })]);
    expect(stuck).toContain("Didn&#x27;t finish saving");
    expect(stuck).toContain(STUCK_NOTE.replace(/'/g, "&#x27;"));
    expect(stuck).toContain("Check again");
    const flying = screen([
      ev("p", 5000, {
        writeState: "saving",
        waveId: null,
        takenAt: new Date(NOW - 30_000).toISOString(),
      }),
    ]);
    expect(flying).toContain("Saving…");
    expect(flying).not.toContain("Check again");
    expect(flying).not.toContain("finish saving");
  });
});

// ---- 4. Interrupted mid-save -----------------------------------------------------
describe("a payment interrupted mid-save is not invisible", () => {
  const at = (agoMs: number) => new Date(NOW - agoMs).toISOString();
  const r = (id: string, writeState: string, agoMs: number, reverses: string | null = null) => ({
    id,
    jobId: "job-1",
    name: "Ben Allan",
    amountCents: 5000,
    writeState,
    takenAt: at(agoMs),
    reverses,
  });

  test("the limit is five minutes: under it a save is in flight, over it it was interrupted", () => {
    expect(SAVING_STUCK_MS).toBe(300_000);
    expect(stuckSaving({ writeState: "saving", takenAt: at(SAVING_STUCK_MS - 1) }, NOW)).toBe(
      false,
    );
    expect(stuckSaving({ writeState: "saving", takenAt: at(SAVING_STUCK_MS) }, NOW)).toBe(false);
    expect(stuckSaving({ writeState: "saving", takenAt: at(SAVING_STUCK_MS + 1) }, NOW)).toBe(true);
    expect(stuckSaving({ writeState: "saved", takenAt: at(86_400_000) }, NOW)).toBe(false);
    expect(stuckSaving({ writeState: "saving", takenAt: "nonsense" }, NOW)).toBe(false);
  });

  test("Today lists the stuck one and leaves the in-flight, saved and reversed ones out", () => {
    const out = unsavedFrom(
      [
        r("stuck", "saving", 20 * 60_000),
        r("flying", "saving", 20_000),
        r("refused", "not_saved", 60_000),
        r("unsure", "unsure", 60_000),
        r("fine", "saved", 60_000),
        r("undone", "not_saved", 60_000),
        r("removal", "not_saved", 60_000, "some-payment"),
        { ...r("no-job", "saving", 20 * 60_000), jobId: null },
      ],
      new Set(["undone"]),
      NOW,
    );
    expect(out.map((u) => [u.eventId, u.state, u.removal ?? false])).toEqual([
      ["stuck", "stuck", false],
      ["refused", "not_saved", false],
      ["unsure", "unsure", false],
      ["removal", "not_saved", true],
    ]);
  });

  test("the server reads 'saving' rows too, so they can be judged by age", () => {
    const src = readFileSync(join(ROOT, "src/server/owner/jobs.server.ts"), "utf8");
    expect(src).toContain('.in("write_state", ["not_saved", "unsure", "saving"])');
    expect(src).toContain("unsavedFrom(");
  });

  test("what Today says", () => {
    const one = { eventId: "e", jobId: "j", name: "Ben", amountCents: 5000 };
    expect(unsavedLine([{ ...one, state: "stuck" }])).toBe(
      "1 payment may not have saved to Wave. Open it and tap Check again.",
    );
    expect(
      unsavedLine([
        { ...one, state: "stuck" },
        { ...one, state: "unsure" },
      ]),
    ).toBe("2 payments may not have saved to Wave. Open them and tap Check again.");
    expect(
      unsavedLine([
        { ...one, state: "stuck" },
        { ...one, state: "not_saved" },
      ]),
    ).toBe("2 payments you took aren't saved in Wave.");
    expect(unsavedLine([{ ...one, state: "not_saved", removal: true }])).toBe(
      "1 payment you took back is still in Wave.",
    );
    expect(unsavedLine([{ ...one, state: "unsure", removal: true }])).toBe(
      "1 payment you took back may still be in Wave. Open it and tap Check again.",
    );
  });
});

// ---- 5. The wrong car ------------------------------------------------------------
describe("a booking never attaches to a job for a different car", () => {
  const who = { phone: "9085550142", email: null };
  const quoteJob = (vehicle: string | null) =>
    job({ id: "from-quote", appointmentId: null, estimateId: "est-1", vehicle });

  test("quote accepted for car A, then a booking for car B: a new job, not car A's", () => {
    const a = quoteJob("2021 BMW X5");
    expect(jobToAttach([a], who, "appointmentId", "2019 Honda Civic")).toBeNull();
    expect(jobToAttach([a], who, "appointmentId", "2021 BMW X5")?.id).toBe("from-quote");
    // The other way round: an accepted quote for another car does not join the booked job.
    const booked = job({ id: "booked", estimateId: null, vehicle: "2019 Honda Civic" });
    expect(jobToAttach([booked], who, "estimateId", "BMW X5")).toBeNull();
  });

  test("either side blank or unknown: as before", () => {
    for (const blank of [null, "", "  ", "unknown", "N/A", "Not sure", "Vehicle not given"]) {
      expect(jobToAttach([quoteJob("2021 BMW X5")], who, "appointmentId", blank)?.id).toBe(
        "from-quote",
      );
      expect(jobToAttach([quoteJob(blank)], who, "appointmentId", "2019 Honda Civic")?.id).toBe(
        "from-quote",
      );
    }
  });

  test("the same car typed differently is still the same car", () => {
    for (const [a, b] of [
      ["2021 BMW X5", "bmw x5"],
      ["2021 BMW X5", "BMW X5 — black"],
      ["2020 Mazda CX-5 — blue", "Mazda CX5"],
      ["2020 Mazda CX-5", "cx-5"],
      ["On file: 2022 Honda Pilot", "Honda Pilot (silver)"],
      ["Toyota Camry 2018", "2018 toyota camery"],
      ["F-150", "Ford F150 truck"],
      ["X5 BMW", "BMW X5"],
    ] as const)
      expect([a, b, sameVehicle(a, b)]).toEqual([a, b, "same"]);
  });

  test("when in doubt it is a different car, so a new job", () => {
    for (const [a, b] of [
      ["2021 BMW X5", "2019 Honda Civic"],
      ["BMW X5", "BMW X3"],
      ["2021 BMW X5", "2018 BMW X5"], // two years: could be two cars
      ["Honda Civic", "Honda Accord"],
      ["Tesla Model 3", "Tesla Model Y"],
    ] as const)
      expect([a, b, sameVehicle(a, b)]).toEqual([a, b, "different"]);
    // A colour or a body type names no car: treated as blank, so today's behaviour.
    expect(sameVehicle("silver", "2019 Honda Civic")).toBe("unknown");
    expect(sameVehicle("black SUV", "Toyota Camry")).toBe("unknown");
    expect(sameVehicle(null, "2019 Honda Civic")).toBe("unknown");
  });

  test("two of his cars each with an open job: the booking joins the one it names", () => {
    const a = job({ id: "a", appointmentId: null, vehicle: "2021 BMW X5" });
    const b = job({ id: "b", appointmentId: null, vehicle: "2019 Honda Civic" });
    expect(jobToAttach([a, b], who, "appointmentId", "Honda Civic")?.id).toBe("b");
    // No car named: two candidates is still a new job rather than a guess.
    expect(jobToAttach([a, b], who, "appointmentId", null)).toBeNull();
  });

  test("the server hands the incoming car to the match", () => {
    const src = readFileSync(join(ROOT, "src/server/owner/jobs.server.ts"), "utf8");
    expect(src).toMatch(
      /jobToAttach\(\s*open\.map\(toJob\),\s*input\.who,[^)]*input\.vehicle,\s*\)/,
    );
  });
});

// ---- 2, everywhere else a text is promised or reported ---------------------------
describe("held back is never worded as a failure, on any screen that sends", () => {
  const request: OwnerRequest = {
    id: "a1",
    name: "Jeffrey Stone",
    service: "Full Detail",
    vehicle: "2021 BMW X5",
    phone: "(201) 555-0111",
    startTime: "2026-12-16T15:00:00.000Z",
    endTime: "2026-12-16T15:30:00.000Z",
    createdAt: null,
    textState: "ready",
  };

  test("after a tap: a text the gate held is 'held', one that was tried and failed is 'failed'", () => {
    expect(textMissed(request, { text: { sent: false, reason: "held_back" } })).toBe("held");
    expect(textMissed(request, { text: { sent: false, reason: "failed" } })).toBe("failed");
    expect(textMissed(request, { text: { sent: true } })).toBeNull();
    expect(textMissed(request, { text: { sent: false, reason: "already_sent" } })).toBeNull();
    // Nothing was promised, so nothing was missed.
    expect(
      textMissed({ ...request, textState: "held" }, { text: { sent: false, reason: "held_back" } }),
    ).toBeNull();
  });

  test("decline: a held text removes nothing and says why, apart from a failed one", () => {
    expect(declineOutcome({ ok: false, text: { sent: false, reason: "held_back" } })).toBe(
      "text_held",
    );
    expect(declineOutcome({ ok: false, text: { sent: false, reason: "failed" } })).toBe(
      "text_failed",
    );
    expect(declineStopLine("Jeffrey Stone", "text", "text_held")).toBe(
      "No text went to Jeffrey: the test list held it back, so nothing was removed. Call Jeffrey instead.",
    );
    expect(declineStopLine("Jeffrey Stone", "text", "text_failed")).toBe(
      "The text to Jeffrey didn't send, so nothing was removed. Call Jeffrey instead.",
    );
  });

  test("a job step: the note after says held back, not that it didn't go", () => {
    expect(stepTextMissed("held_back")).toBe(
      "No text went to the customer: the test list held it back. Call them instead.",
    );
    expect(stepTextMissed("failed")).toBe("The text to the customer didn't go. Call them instead.");
  });

  test("Inbox: a reply to a number off the list is marked on the server and worded as held", () => {
    expect(SEND_HELD_BUTTON).toBe("Not on the test list — nothing would be sent");
    expect(sendHeldNote("Jeffrey Stone")).toBe(
      "Jeffrey Stone's number isn't on the test list, so a reply would be held back and nothing would be sent. Call instead.",
    );
    expect(sendHeldAfter("Jeffrey Stone")).toBe(
      "Nothing was sent: the test list held back the text to Jeffrey Stone. Call instead.",
    );
    const fn = readFileSync(join(ROOT, "src/lib/owner/inbox.functions.ts"), "utf8");
    expect(fn).toContain("sendListForPreview()");
    expect(fn).toContain("sendHeld: true");
    const view = readFileSync(join(ROOT, "src/components/owner/InboxView.tsx"), "utf8");
    expect(view).toContain('r.reason === "held_back" ? "held"');
    expect(view).toContain("|| c.sendHeld) return;");
    // The reply still goes through the one send path and its gate, unchanged.
    const send = readFileSync(join(ROOT, "src/server/owner/inbox-send.server.ts"), "utf8");
    expect(send).toContain('if (isRefused(pass)) return { sent: false, reason: "held_back" };');
  });
});
