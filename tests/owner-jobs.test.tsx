// Jobs, the money ledger, Wave's payment notices and the one module that can
// change Wave. Everything here is offline: Wave is a stand-in that records
// every call, and no test contacts Wave, the CRM or a customer.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  JOB_STATUSES,
  REVIEW_REPEAT_DAYS,
  askFor,
  askLine,
  depositFor,
  jobTextKey,
  jobToAttach,
  ledgerOf,
  mayCreateJob,
  mayMoveTo,
  mayTextAboutJob,
  nextStatus,
  parseAmount,
  reversalOf,
  unsavedLine,
  type CollectionSettings,
  type Job,
  type MoneyEvent,
  wasUndone,
} from "../src/lib/owner/jobs";
import {
  NOTICE_MAX_AGE_MS,
  WAVE_BUSINESS_UUID,
  noticeLine,
  placePayment,
  readNotice,
  signNotice,
  signatureProblem,
  waveApiId,
  type LedgerRowLite,
  type NoticeHealth,
} from "../src/lib/owner/wave-events";
import { bodyProblem, readyMessage, reviewMessage } from "../src/lib/messaging/customer-messages";
import { receiveNotice, type Filed, type NoticeStore } from "../src/server/wave/notices.server";
import {
  ensureJobInvoice,
  paymentMemo,
  runWrite,
  saveJobPayment,
  removeJobPayment,
  type Mutated,
  type WaveLink,
  type WriteRow,
  type WriteStore,
} from "../src/server/owner/wave-write.server";
import { waveWritesEnabled } from "../src/server/owner/wave-write-switch.server";
import { assertReadOnly } from "../src/server/owner/wave.server";
import { sendCustomerText, type TextStore } from "../src/server/messaging/customer-sms.server";
import { JobView } from "../src/components/owner/JobView";
import { DEMO_SETTINGS } from "../src/components/owner/DemoJob";

const ROOT = join(import.meta.dir, "..");
const NOW = Date.parse("2026-12-10T17:00:00Z"); // Thursday noon, New York
const LIVE = { flag: "true", host: "topeliteauto.com" };
const SETTINGS: CollectionSettings = { ...DEMO_SETTINGS };

const ev = (id: string, cents: number, extra: Partial<MoneyEvent> = {}): MoneyEvent => ({
  id,
  jobId: "job-1",
  amountCents: cents,
  method: "cash",
  takenAt: new Date(NOW).toISOString(),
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

// ---- The ledger ---------------------------------------------------------------

describe("the ledger", () => {
  test("owed is the total minus what was taken, in any order and any number of payments", () => {
    const a = ev("a", 5000);
    const b = ev("b", 12000, { method: "card" });
    const c = ev("c", 3000, { source: "wave_notice", writeState: "received", method: "online" });
    const orders = [
      [a, b, c],
      [c, b, a],
      [b, a, c],
      [b, c, a],
    ];
    for (const order of orders) {
      const l = ledgerOf(order, 31982);
      expect(l.takenCents).toBe(20000);
      expect(l.owedCents).toBe(11982);
    }
    expect(ledgerOf([], 31982).owedCents).toBe(31982);
    expect(ledgerOf([ev("all", 31982)], 31982).owedCents).toBe(0);
    // One payment, or five: the same sum.
    expect(
      ledgerOf(
        [1, 2, 3, 4, 5].map((n) => ev(`p${n}`, 1000)),
        31982,
      ).owedCents,
    ).toBe(26982);
  });
  test("with no total, owed is unknown, never a number", () => {
    const l = ledgerOf([ev("a", 5000)], null);
    expect(l.owedCents).toBeNull();
    expect(l.takenCents).toBe(5000);
  });
  test("taking more than the total shows the excess and owes nothing", () => {
    expect(ledgerOf([ev("a", 6000)], 5300)).toMatchObject({ owedCents: 0, overCents: 700 });
  });
  test("a correction is a reversing event: both rows stay and the money nets out", () => {
    const wrong = ev("wrong", 15000);
    const r = reversalOf(wrong, [wrong]);
    expect(r).toEqual({ amountCents: -15000, method: "cash", reverses: "wrong" });
    const undo = ev("undo", -15000, { reverses: "wrong", waveId: null });
    const events = [wrong, undo, ev("right", 5000)];
    expect(events).toHaveLength(3);
    expect(ledgerOf(events, 31982)).toMatchObject({ takenCents: 5000, owedCents: 26982, count: 1 });
    // It can't be reversed twice, a reversal can't be reversed, and Wave's own entries aren't his to undo.
    expect(reversalOf(wrong, events)).toBeNull();
    expect(reversalOf(undo, events)).toBeNull();
    expect(reversalOf(ev("w", 100, { source: "wave_notice" }), [])).toBeNull();
  });
  test("what he took but Wave doesn't hold is counted as taken and flagged, not hidden", () => {
    const events = [ev("ok", 5000), ev("lost", 4000, { writeState: "not_saved", waveId: null })];
    const l = ledgerOf(events, 20000);
    expect(l.takenCents).toBe(9000);
    expect(l.inWaveCents).toBe(5000);
    expect(l.owedCents).toBe(11000);
    expect(l.unsaved.map((e) => e.id)).toEqual(["lost"]);
  });
  test("the database refuses to edit or remove a money event", () => {
    const sql = readdirSync(join(ROOT, "drizzle/migrations"))
      .filter((f) => f.includes("jobs_ledger"))
      .map((f) => readFileSync(join(ROOT, "drizzle/migrations", f), "utf8"))
      .join("\n");
    expect(sql).toContain("a money event is never edited; record a reversing event");
    expect(sql).toContain("a money event is never removed; record a reversing event");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.job_money_events");
    // Owners can read; nothing lets a phone write these tables directly.
    expect(sql).not.toMatch(
      /FOR (INSERT|UPDATE|DELETE) TO authenticated[\s\S]{0,80}job_money_events/,
    );
    expect(sql).not.toMatch(
      /GRANT[^;]*(INSERT|UPDATE|DELETE)[^;]*job_money_events TO authenticated/,
    );
  });
  test("amounts typed on the phone", () => {
    expect(parseAmount("53")).toBe(5300);
    expect(parseAmount("$1,240.50")).toBe(124050);
    expect(parseAmount("53.5")).toBe(5350);
    for (const bad of ["", "0", "-5", "5.555", "abc", "1e3"]) expect(parseAmount(bad)).toBeNull();
  });
});

// ---- His deposit rule, as settings ----------------------------------------------

describe("what the job asks him to collect", () => {
  test("$50 on jobs of $500 and under, $150 above", () => {
    expect(depositFor(50000, SETTINGS)).toBe(5000);
    expect(depositFor(31982, SETTINGS)).toBe(5000);
    expect(depositFor(50001, SETTINGS)).toBe(15000);
    expect(depositFor(124000, SETTINGS)).toBe(15000);
  });
  test("when the deposit would be most of the ticket, the full amount is asked: the $53 job", () => {
    expect(depositFor(5300, SETTINGS)).toBe(5300);
    expect(depositFor(9999, SETTINGS)).toBe(9999);
    // Exactly half is not "most".
    expect(depositFor(10000, SETTINGS)).toBe(5000);
    expect(depositFor(4000, SETTINGS)).toBe(4000);
    expect(askLine(askFor("booked", 5300, [], SETTINGS))).toBe(
      "Small job: take the full $53.00 up front instead of a deposit",
    );
  });
  test("the numbers are settings: change them and the answer changes; unset them and nothing is asked", () => {
    expect(depositFor(31982, { ...SETTINGS, depositSmallCents: 7500 })).toBe(7500);
    expect(depositFor(31982, { ...SETTINGS, depositThresholdCents: 20000 })).toBe(15000);
    expect(depositFor(31982, { ...SETTINGS, depositSmallCents: null })).toBeNull();
    expect(depositFor(null, SETTINGS)).toBeNull();
    const src = readFileSync(join(ROOT, "src/lib/owner/jobs.ts"), "utf8");
    expect(src).not.toMatch(/\b(5000|15000|50000)\b/);
  });
  test("deposit before work, balance when the job is done", () => {
    expect(askFor("booked", 31982, [], SETTINGS)).toEqual({ cents: 5000, why: "deposit" });
    const paid = [ev("dep", 5000)];
    for (const s of ["booked", "in_bay", "drying", "ready"] as const)
      expect(askFor(s, 31982, paid, SETTINGS)).toBeNull();
    expect(askFor("done", 31982, paid, SETTINGS)).toEqual({ cents: 26982, why: "balance" });
    expect(askFor("done", 31982, [ev("all", 31982)], SETTINGS)).toBeNull();
    // A part deposit: the rest of it is still asked.
    expect(askFor("booked", 31982, [ev("part", 2000)], SETTINGS)).toEqual({
      cents: 3000,
      why: "deposit",
    });
  });
  test("the prompt points are settings too: any other order works without a rebuild", () => {
    // Everything up front.
    const upFront = { ...SETTINGS, balancePromptStatus: "booked" as const };
    expect(askFor("booked", 31982, [], upFront)).toEqual({ cents: 31982, why: "balance" });
    // Nothing until the car is ready.
    const atPickup = {
      ...SETTINGS,
      depositPromptStatus: null,
      balancePromptStatus: "ready" as const,
    };
    expect(askFor("in_bay", 31982, [], atPickup)).toBeNull();
    expect(askFor("ready", 31982, [], atPickup)).toEqual({ cents: 31982, why: "balance" });
    // Nothing decided: nothing is asked, ever.
    const unset = { ...SETTINGS, depositPromptStatus: null, balancePromptStatus: null };
    for (const s of JOB_STATUSES) expect(askFor(s, 31982, [], unset)).toBeNull();
    expect(askFor("done", null, [], SETTINGS)).toBeNull();
  });
});

// ---- Jobs and the go-live line ----------------------------------------------------

describe("jobs", () => {
  test("nothing before the go-live line becomes a job", () => {
    const start = Date.parse("2026-12-08T20:00:00Z");
    expect(mayCreateJob(start, start)).toBe(true);
    expect(mayCreateJob(start, start + 1)).toBe(true);
    expect(mayCreateJob(start, start - 1)).toBe(false);
    expect(mayCreateJob(null, NOW)).toBe(false);
    expect(mayCreateJob(start, NaN)).toBe(false);
    // Both ways a job is made go through that one check.
    const server = readFileSync(join(ROOT, "src/server/owner/jobs.server.ts"), "utf8");
    expect(server.match(/\.from\("jobs"\)\s*\.insert\(/g)).toHaveLength(1);
    expect(server.indexOf("mayCreateJob(await startedAtMs(), input.at)")).toBeLessThan(
      server.indexOf('.from("jobs")\n      .insert('),
    );
  });
  test("a confirmed request and an accepted quote for the same customer become one job", () => {
    const fromQuote = job({
      id: "q",
      appointmentId: null,
      estimateId: "est-1",
      phone: "+1 908-555-0142",
    });
    expect(
      jobToAttach([fromQuote], { phone: "9085550142", email: null }, "appointmentId", null)?.id,
    ).toBe("q");
    const fromRequest = job({ id: "r", phone: null });
    expect(
      jobToAttach([fromRequest], { phone: null, email: "BEN@example.com " }, "estimateId", null)
        ?.id,
    ).toBe("r");
  });
  test("it never guesses: two candidates, a finished job or a different person means a new job", () => {
    const a = job({ id: "a", appointmentId: null });
    const b = job({ id: "b", appointmentId: null });
    const who = { phone: "9085550142", email: null };
    expect(jobToAttach([a, b], who, "appointmentId", null)).toBeNull();
    expect(jobToAttach([{ ...a, status: "done" }], who, "appointmentId", null)).toBeNull();
    expect(jobToAttach([job({ id: "has" })], who, "appointmentId", null)).toBeNull();
    expect(
      jobToAttach([a], { phone: "9085550199", email: null }, "appointmentId", null),
    ).toBeNull();
    expect(jobToAttach([a], { phone: "555", email: "" }, "appointmentId", null)).toBeNull();
  });
  test("a job only moves forward through the day", () => {
    expect(JOB_STATUSES).toEqual(["booked", "in_bay", "drying", "ready", "done"]);
    expect(nextStatus("booked")).toBe("in_bay");
    expect(nextStatus("ready")).toBe("done");
    expect(nextStatus("done")).toBeNull();
    expect(mayMoveTo("in_bay", "ready")).toBe(true);
    expect(mayMoveTo("ready", "in_bay")).toBe(false);
    expect(mayMoveTo("done", "done")).toBe(false);
  });
});

// ---- Wave's notices ------------------------------------------------------------------

const SECRET = "offline-notice-secret-0123456789";
const body = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    event_id: "evt-1",
    event_type: "invoice.partially_paid",
    business_id: WAVE_BUSINESS_UUID,
    data: { invoice_id: "2673718211953869890", payment: { id: "pay-1", amount: "50.00" } },
    ...over,
  });
const header = async (raw: string, at = NOW, secret = SECRET) => {
  const t = String(Math.floor(at / 1000));
  return `t=${t},v1=${await signNotice(secret, t, raw)}`;
};

function fakeNotices(over: Partial<NoticeStore> = {}) {
  const kept = new Map<string, { type: string; filed?: Filed }>();
  const refusals: string[] = [];
  const inserted: Record<string, unknown>[] = [];
  const attached: { eventId: string; waveId: string }[] = [];
  const accepted: string[] = [];
  const store: NoticeStore = {
    refuse: async (r) => void refusals.push(r),
    async keep(row) {
      if (kept.has(row.event_id)) return "duplicate";
      kept.set(row.event_id, { type: row.event_type });
      return "kept";
    },
    async finish(id, filed) {
      const k = kept.get(id);
      if (k) k.filed = filed;
    },
    jobFor: async () => "job-1",
    ledger: async () => [],
    attach: async (eventId, waveId) => void attached.push({ eventId, waveId }),
    async insert(row) {
      inserted.push(row);
      return "inserted";
    },
    async acceptedQuote(id) {
      accepted.push(id);
      return "job-9";
    },
    ...over,
  };
  return { store, kept, refusals, inserted, attached, accepted };
}
const deliver = async (
  raw: string,
  f = fakeNotices(),
  sig?: string | null,
  secret: string | undefined = SECRET,
) => ({
  f,
  res: await receiveNotice(
    { rawBody: raw, signature: sig === undefined ? await header(raw) : sig, secret },
    f.store,
    NOW,
  ),
});

describe("Wave's payment notices", () => {
  test("a genuine notice is kept and its payment lands on the job once", async () => {
    const { f, res } = await deliver(body());
    expect(res).toEqual({ status: 200, body: { ok: true, outcome: "filed" } });
    expect(f.inserted).toEqual([
      {
        job_id: "job-1",
        amount_cents: 5000,
        taken_at: new Date(NOW).toISOString(),
        wave_id: "pay-1",
        wave_object_id: waveApiId("Invoice", "2673718211953869890"),
      },
    ]);
    expect(f.kept.get("evt-1")?.filed).toMatchObject({ outcome: "filed", jobId: "job-1" });
  });
  test("the signature is checked against the raw body: one changed character is refused", async () => {
    const raw = body();
    const sig = await header(raw);
    const { f, res } = await deliver(raw.replace("50.00", "5000.00"), fakeNotices(), sig);
    expect(res.status).toBe(401);
    expect(f.refusals).toEqual(["mismatch"]);
    expect(f.kept.size + f.inserted.length).toBe(0);
    // The same body re-serialised is not the raw body either.
    const pretty = JSON.stringify(JSON.parse(raw), null, 2);
    expect((await deliver(pretty, fakeNotices(), sig)).res.status).toBe(401);
    expect(
      (await deliver(raw, fakeNotices(), await header(raw, NOW, "another-secret-0123456789"))).res
        .status,
    ).toBe(401);
  });
  test("a notice more than five minutes old is refused; one just inside is taken", async () => {
    const raw = body();
    const old = await deliver(
      raw,
      fakeNotices(),
      await header(raw, NOW - NOTICE_MAX_AGE_MS - 1000),
    );
    expect(old.res.status).toBe(401);
    expect(old.f.refusals).toEqual(["stale"]);
    const ahead = await deliver(
      raw,
      fakeNotices(),
      await header(raw, NOW + NOTICE_MAX_AGE_MS + 1000),
    );
    expect(ahead.res.status).toBe(401);
    const fresh = await deliver(
      raw,
      fakeNotices(),
      await header(raw, NOW - NOTICE_MAX_AGE_MS + 1000),
    );
    expect(fresh.res.status).toBe(200);
  });
  test("no signature, a malformed one, or no secret set: nothing is kept", async () => {
    expect((await deliver(body(), fakeNotices(), null)).f.refusals).toEqual(["no_signature"]);
    expect((await deliver(body(), fakeNotices(), "v1=abc")).f.refusals).toEqual(["bad_format"]);
    for (const secret of [undefined, "", "short"]) {
      const f = fakeNotices();
      const res = await receiveNotice(
        { rawBody: body(), signature: await header(body()), secret },
        f.store,
        NOW,
      );
      expect(res.status).toBe(503);
      expect(f.kept.size + f.refusals.length).toBe(0);
    }
    expect(await signatureProblem(SECRET, await header(body()), body(), NOW)).toBeNull();
  });
  test("the same notice delivered twice is processed exactly once", async () => {
    const f = fakeNotices();
    const raw = body();
    await deliver(raw, f);
    const again = await deliver(raw, f);
    expect(again.res).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(f.inserted).toHaveLength(1);
    expect(f.kept.size).toBe(1);
  });
  test("an unknown kind of notice is kept and ignored, never an error", async () => {
    const { f, res } = await deliver(body({ event_type: "invoice.teleported", event_id: "evt-x" }));
    expect(res).toEqual({ status: 200, body: { ok: true, outcome: "ignored" } });
    expect(f.inserted).toHaveLength(0);
    expect(f.kept.get("evt-x")?.filed?.outcome).toBe("ignored");
  });
  test("notices that carry no money (sent, viewed, expired) are noted and change nothing", async () => {
    for (const type of ["estimate.sent", "estimate.viewed", "estimate.expired", "invoice.viewed"]) {
      const { f, res } = await deliver(body({ event_type: type, event_id: type }));
      expect(res.body["outcome"]).toBe("noted");
      expect(f.inserted.length + f.accepted.length).toBe(0);
    }
  });
  test("another business's notice is answered and never kept", async () => {
    const { f, res } = await deliver(body({ business_id: "63c77f29-875c-4cdc-947d-07430f628043" }));
    expect(res).toEqual({ status: 200, body: { ok: true, kept: false } });
    expect(f.kept.size).toBe(0);
  });
  test("a body that isn't a notice is refused after its signature passes", async () => {
    for (const raw of ["not json", "[]", JSON.stringify({ event_type: "invoice.paid" })]) {
      const { f, res } = await deliver(raw);
      expect(res.status).toBe(400);
      expect(f.refusals).toEqual(["unreadable"]);
    }
  });
  test("bare ids are prefixed and Base64-encoded into the form the API uses", () => {
    expect(atob(waveApiId("Estimate", "2346102875488306431"))).toBe(
      `Business:${WAVE_BUSINESS_UUID};Estimate:2346102875488306431`,
    );
    expect(atob(waveApiId("Invoice", "abc"))).toBe(`Business:${WAVE_BUSINESS_UUID};Invoice:abc`);
    const n = readNotice(
      JSON.parse(
        body({
          event_type: "estimate.paid",
          data: { id: "77", payment_id: "p", payment_amount: "1,250.00" },
        }),
      ),
    );
    expect(n?.estimateId).toBe(waveApiId("Estimate", "77"));
    expect(n?.invoiceId).toBeNull();
    expect(n?.payment).toEqual({ id: "p", amountCents: 125000, at: null });
  });
  test("a number is only taken from a notice that names the payment and its amount", async () => {
    const cases = [
      { invoice_id: "1" },
      { invoice_id: "1", payment: { id: "pay-2" } },
      { invoice_id: "1", payment: { amount: "50.00" } },
      // A running total is not one payment.
      { invoice_id: "1", amount_paid: "50.00", amount_due: "10.00", payment_id: "pay-3" },
    ];
    for (const [i, data] of cases.entries()) {
      const { f, res } = await deliver(body({ event_id: `evt-u${i}`, data }));
      expect(res.body["outcome"]).toBe("unread");
      expect(f.inserted).toHaveLength(0);
      expect(f.kept.get(`evt-u${i}`)?.filed).toMatchObject({
        jobId: "job-1",
        detail: "the amount couldn't be read",
      });
    }
  });
  test("deposit figures on a quote notice are read as Wave's running totals, never as a payment", async () => {
    const data = {
      id: "77",
      deposit_amount_paid: "150.00",
      remaining_deposit_balance: "0.00",
      estimate_total_amount: "1,250.00",
    };
    for (const type of ["estimate.paid", "estimate.partially_paid", "estimate.overpaid"]) {
      const n = readNotice(JSON.parse(body({ event_type: type, event_id: type, data })));
      expect(n?.deposit).toEqual({
        paidCents: 15000,
        remainingCents: 0,
        estimateTotalCents: 125000,
      });
      expect(n?.payment).toBeNull();
      // Even with a payment id beside them, the totals are not that payment's amount.
      const { f, res } = await deliver(
        body({ event_type: type, event_id: type, data: { ...data, payment_id: "pay-d" } }),
      );
      expect(res.body["outcome"]).toBe("unread");
      expect(f.inserted).toHaveLength(0);
    }
    // The payment's own amount is what becomes money; the totals change nothing.
    const paid = await deliver(
      body({
        event_type: "estimate.partially_paid",
        event_id: "evt-dp",
        data: { ...data, payment: { id: "pay-e", amount: "50.00" } },
      }),
    );
    expect(paid.res.body["outcome"]).toBe("filed");
    expect(paid.f.inserted).toHaveLength(1);
    expect(paid.f.inserted[0]).toMatchObject({ amount_cents: 5000, wave_id: "pay-e" });
    // Not on invoice notices, and not on notices that carry no money.
    for (const type of ["invoice.paid", "estimate.viewed"])
      expect(
        readNotice(JSON.parse(body({ event_type: type, event_id: type, data })))?.deposit,
      ).toBeNull();
  });
  test("a payment the app wrote itself is never counted again when Wave reports it", async () => {
    const waiting: LedgerRowLite = {
      id: "app-1",
      amountCents: 5000,
      source: "app",
      writeState: "unsure",
      waveId: null,
      takenAt: new Date(NOW - 60_000).toISOString(),
    };
    const a = await deliver(body(), fakeNotices({ ledger: async () => [waiting] }));
    expect(a.f.attached).toEqual([{ eventId: "app-1", waveId: "pay-1" }]);
    expect(a.f.inserted).toHaveLength(0);
    // Already holding that Wave id: nothing at all.
    const b = await deliver(
      body(),
      fakeNotices({ ledger: async () => [{ ...waiting, writeState: "saved", waveId: "pay-1" }] }),
    );
    expect(b.f.attached.length + b.f.inserted.length).toBe(0);
    // A different amount, or an app payment already settled under another id, is new money.
    expect(
      placePayment([{ ...waiting, amountCents: 4000 }], { id: "pay-1", amountCents: 5000 }, NOW)
        .action,
    ).toBe("insert");
    expect(
      placePayment(
        [{ ...waiting, writeState: "saved", waveId: "other" }],
        { id: "pay-1", amountCents: 5000 },
        NOW,
      ).action,
    ).toBe("insert");
    expect(
      placePayment(
        [{ ...waiting, writeState: "not_saved" }],
        { id: "pay-1", amountCents: 5000 },
        NOW,
      ).action,
    ).toBe("insert");
  });
  test("a checkout link payment is recorded as money with no job behind it", async () => {
    const { f } = await deliver(
      body({
        event_type: "checkout.paid",
        data: { checkout_id: "c1", payment: { id: "pay-c", amount: "120.00" } },
      }),
      fakeNotices({ jobFor: async () => null }),
    );
    expect(f.inserted[0]).toMatchObject({ job_id: null, amount_cents: 12000, wave_id: "pay-c" });
    expect(f.kept.get("evt-1")?.filed?.detail).toBe("money with no job behind it");
  });
  test("an accepted quote becomes a job; one accepted before go-live does not", async () => {
    const raw = body({ event_type: "estimate.accepted", data: { estimate_id: "55" } });
    const a = await deliver(raw);
    expect(a.f.accepted).toEqual([waveApiId("Estimate", "55")]);
    expect(a.f.kept.get("evt-1")?.filed).toEqual({ outcome: "filed", jobId: "job-9" });
    const b = await deliver(raw, fakeNotices({ acceptedQuote: async () => null }));
    expect(b.f.kept.get("evt-1")?.filed?.outcome).toBe("noted");
    expect(b.f.inserted).toHaveLength(0);
  });
  test("if filing fails the notice is still kept, marked, and Wave is told 200 so it never suspends over our fault", async () => {
    const { f, res } = await deliver(
      body(),
      fakeNotices({
        insert: async () => {
          throw new Error("db down");
        },
      }),
    );
    expect(res).toEqual({ status: 200, body: { ok: true, outcome: "failed" } });
    expect(f.kept.get("evt-1")?.filed?.outcome).toBe("failed");
    // But if it can't even be kept, Wave must retry.
    expect((await deliver(body(), fakeNotices({ keep: async () => "error" }))).res.status).toBe(
      500,
    );
  });
  test("the receiver can't change Wave or message anyone, and deposit state is never read off the quote", () => {
    for (const f of [
      "src/server/wave/notices.server.ts",
      "src/server/wave/notice-watch.server.ts",
      "src/routes/api/public/wave-notices.ts",
    ]) {
      const s = readFileSync(join(ROOT, f), "utf8");
      expect({
        f,
        bad: /wave-write\.server|customer-sms|inbox-send|quote-send|nudge-send|\bmutation\b/.test(
          s,
        ),
      }).toEqual({ f, bad: false });
    }
    // The quote send module writes "no deposit" on a new quote. It never reads one.
    const quoteSend = readFileSync(join(ROOT, "src/server/owner/quote-send.server.ts"), "utf8");
    expect(quoteSend.match(/deposit\w*/gi)?.filter((w) => /^deposit[A-Z]/.test(w))).toEqual([
      "depositStatus",
    ]);
    expect(quoteSend).toContain('depositStatus: "DISABLED"');
    for (const f of sourceFiles(join(ROOT, "src")).filter(
      (f) => !/wave-map\.ts$|types\.ts$|quote-send\.server\.ts$/.test(f),
    )) {
      const s = readFileSync(f, "utf8").replace(/\/\/.*$/gm, "");
      expect({ f, reads: /depositPaymentStatus|depositStatus|depositTotal/.test(s) }).toEqual({
        f,
        reads: false,
      });
    }
  });
});

describe("noticing when notices stop", () => {
  const h = (over: Partial<NoticeHealth> = {}): NoticeHealth => ({
    expectedSince: new Date(NOW - 5 * 86_400_000).toISOString(),
    lastNoticeAt: new Date(NOW - 3 * 3_600_000).toISOString(),
    refusedInARow: 0,
    lastRefusedAt: null,
    unfiled: [],
    latestWavePaymentAt: null,
    ...over,
  });
  test("it says nothing while notices are not switched on, or are healthy", () => {
    expect(noticeLine(undefined, NOW)).toBeNull();
    expect(noticeLine(h({ expectedSince: null, refusedInARow: 9 }), NOW)).toBeNull();
    expect(noticeLine(h(), NOW)).toBeNull();
    expect(noticeLine(h({ refusedInARow: 2 }), NOW)).toBeNull();
    // Wave's newest payment is one we were told about.
    expect(
      noticeLine(
        h({ latestWavePaymentAt: new Date(NOW - 3 * 3_600_000 - 60_000).toISOString() }),
        NOW,
      ),
    ).toBeNull();
  });
  test("silence: Wave holds a payment the app was never told about", () => {
    const line = noticeLine(
      h({ latestWavePaymentAt: new Date(NOW - 3_600_000).toISOString() }),
      NOW,
    );
    expect(line).toContain("never told about");
    expect(line).toContain("Thu");
    // Never heard anything at all since they were switched on.
    expect(
      noticeLine(
        h({ lastNoticeAt: null, latestWavePaymentAt: new Date(NOW - 3_600_000).toISOString() }),
        NOW,
      ),
    ).toContain("never told about");
    // A payment from a minute ago may simply not have arrived yet.
    expect(
      noticeLine(
        h({ lastNoticeAt: null, latestWavePaymentAt: new Date(NOW - 60_000).toISOString() }),
        NOW,
      ),
    ).toBeNull();
  });
  test("failure: refused deliveries are said before Wave gives up at ten", () => {
    expect(noticeLine(h({ refusedInARow: 3 }), NOW)).toContain("3 in a row");
    expect(noticeLine(h({ refusedInARow: 3 }), NOW)).toContain("After 10");
    expect(
      noticeLine(
        h({ unfiled: [{ at: new Date(NOW).toISOString(), what: "the amount couldn't be read" }] }),
        NOW,
      ),
    ).toContain("the amount couldn't be read");
  });
});

// ---- The one module that can change Wave ---------------------------------------------

/** Stands in for Wave. It keeps real state and records every call made to it. */
function fakeWave() {
  const calls: { kind: "read" | "mutate"; doc: string; vars: Record<string, unknown> }[] = [];
  const invoices = new Map<
    string,
    { id: string; source: string; payments: { id: string; memo: string; amount: string }[] }
  >();
  let n = 0;
  /** What the next mutation does: answer, apply-then-time-out, time-out-without-applying, refuse. */
  let mode: "ok" | "lands_but_times_out" | "lost" | "refuse" | "no_id" = "ok";
  let readsFail = false;
  let hidePayments = false;
  const apply = (doc: string, vars: Record<string, unknown>) => {
    const input = vars["input"] as Record<string, string>;
    if (doc.includes("convertEstimateToInvoice")) {
      const id = `inv-${++n}`;
      invoices.set(id, { id, source: input["estimateId"] ?? "", payments: [] });
      return { convertEstimateToInvoice: { didSucceed: true, invoiceId: id, inputErrors: null } };
    }
    if (doc.includes("invoicePaymentCreateManual")) {
      const inv = invoices.get(input["invoiceId"] ?? "");
      if (!inv)
        return {
          invoicePaymentCreateManual: {
            didSucceed: false,
            invoicePayment: null,
            inputErrors: [{ message: "No such invoice" }],
          },
        };
      const p = { id: `pay-${++n}`, memo: input["memo"] ?? "", amount: input["amount"] ?? "" };
      inv.payments.push(p);
      return {
        invoicePaymentCreateManual: {
          didSucceed: true,
          invoicePayment: mode === "no_id" ? null : { id: p.id },
          inputErrors: null,
        },
      };
    }
    if (doc.includes("invoicePaymentDelete")) {
      for (const inv of invoices.values())
        inv.payments = inv.payments.filter((p) => p.id !== input["id"]);
      return { invoicePaymentDelete: { didSucceed: true, inputErrors: null } };
    }
    throw new Error("unexpected mutation");
  };
  const wave: WaveLink = {
    async read<T>(doc: string, vars: Record<string, unknown>): Promise<T> {
      calls.push({ kind: "read", doc, vars });
      assertReadOnly(doc);
      if (readsFail) throw new Error("unreachable");
      const all = [...invoices.values()];
      if (doc.includes("invoices("))
        return {
          business: {
            invoices: {
              edges: all
                .filter((i) => i.source === vars["src"])
                .map((i) => ({ node: { id: i.id } })),
            },
          },
        } as T;
      if (doc.includes("invoicePayment("))
        return {
          business: {
            invoicePayment: hidePayments
              ? null
              : (all.flatMap((i) => i.payments).find((p) => p.id === vars["id"]) ?? null),
          },
        } as T;
      if (doc.includes("payments{")) {
        const inv = invoices.get(String(vars["id"]));
        return {
          business: { invoice: inv ? { payments: hidePayments ? [] : inv.payments } : null },
        } as T;
      }
      return { business: { invoice: invoices.get(String(vars["id"])) ?? null } } as T;
    },
    async mutate<T>(doc: string, vars: Record<string, unknown>): Promise<Mutated<T>> {
      calls.push({ kind: "mutate", doc, vars });
      if (mode === "refuse") return { kind: "refused", reason: "Wave turned it down (400)" };
      if (mode === "lost") return { kind: "unclear", reason: "No answer from Wave" };
      const data = apply(doc, vars) as T;
      if (mode === "lands_but_times_out") return { kind: "unclear", reason: "No answer from Wave" };
      return { kind: "ok", data };
    },
  };
  return {
    wave,
    calls,
    invoices,
    set: (m: typeof mode) => (mode = m),
    failReads: (v: boolean) => (readsFail = v),
    hide: (v: boolean) => (hidePayments = v),
    mutations: () => calls.filter((c) => c.kind === "mutate"),
    payments: () => [...invoices.values()].flatMap((i) => i.payments),
  };
}

function fakeWrites() {
  const rows = new Map<string, WriteRow & { attempt_at: number | null; failure?: string | null }>();
  let claimFails = false;
  const store: WriteStore = {
    async claim(row) {
      if (claimFails) return "error";
      const had = rows.get(row.key);
      if (had) return { claimed: false, row: { state: had.state, wave_id: had.wave_id } };
      rows.set(row.key, { state: "saving", wave_id: null, attempt_at: null });
      return { claimed: true };
    },
    async lock(key, now) {
      const r = rows.get(key);
      if (!r || r.state === "saved") return false;
      if (r.attempt_at !== null && now - r.attempt_at < 60_000) return false;
      r.attempt_at = now;
      return true;
    },
    async finish(key, patch) {
      const r = rows.get(key);
      if (r) Object.assign(r, patch);
    },
  };
  return { store, rows, failClaims: () => (claimFails = true) };
}

const payInput = (over: Record<string, unknown> = {}) => ({
  ownerId: "owner-1",
  jobId: "job-1",
  eventId: "11111111-1111-4111-8111-111111111111",
  invoiceId: "inv-1",
  amountCents: 5000,
  method: "cash" as const,
  // 11:30 PM New York on the 10th: already the 11th in UTC.
  takenAt: "2026-12-11T04:30:00Z",
  accountId: "acct-cash",
  ...over,
});
/** A Wave with the job's invoice already made. */
async function waveWithInvoice() {
  const w = fakeWave();
  const s = fakeWrites();
  const made = await ensureJobInvoice(
    LIVE,
    { ownerId: "owner-1", jobId: "job-1", estimateId: "est-1" },
    { wave: w.wave, store: s.store, now: NOW },
  );
  expect(made).toEqual({ state: "saved", waveId: "inv-1" });
  w.calls.length = 0;
  return { w, s };
}
const MIN = 61_000;

describe("the one module that can change Wave", () => {
  test("off unless the flag is exactly true and the host is the live site, before anything is read or written", async () => {
    const table: [string | undefined, string | null, boolean][] = [
      [undefined, "topeliteauto.com", false],
      ["", "topeliteauto.com", false],
      ["TRUE", "topeliteauto.com", false],
      ["1", "topeliteauto.com", false],
      ["true", null, false],
      ["true", "localhost", false],
      ["true", "top-elite-auto.lovable.app", false],
      ["true", "id-preview-1--1f172757-97e6-47a0-82b8-6b4008559e2e.lovable.app", false],
      ["true", "topeliteauto.com.evil.example", false],
      ["true", "topeliteauto.com", true],
      ["true", "www.topeliteauto.com", true],
    ];
    for (const [flag, host, on] of table) {
      expect({ flag, host, on: waveWritesEnabled(flag, host) }).toEqual({ flag, host, on });
      if (on) continue;
      const w = fakeWave();
      const s = fakeWrites();
      const env = { flag, host };
      const deps = { wave: w.wave, store: s.store, now: NOW };
      expect(await saveJobPayment(env, payInput(), deps)).toEqual({ state: "off" });
      expect(
        await ensureJobInvoice(env, { ownerId: "o", jobId: "j", estimateId: "e" }, deps),
      ).toEqual({ state: "off" });
      expect(
        await removeJobPayment(
          env,
          { ownerId: "o", jobId: "j", reversalId: "r", wavePaymentId: "p" },
          deps,
        ),
      ).toEqual({ state: "off" });
      expect(w.calls.length + s.rows.size).toBe(0);
    }
  });
  test("every write is claimed, read for, written, stored and read back, in that order", async () => {
    const w = fakeWave();
    const s = fakeWrites();
    const order: string[] = [];
    const store: WriteStore = {
      claim: async (r) => (order.push("claim"), s.store.claim(r)),
      lock: async (k, n) => (order.push("lock"), s.store.lock(k, n)),
      finish: async (k, p) => (
        order.push(`store:${p.state}${p.wave_id ? "+id" : ""}`),
        s.store.finish(k, p)
      ),
    };
    const wave: WaveLink = {
      read: async (d, v) => (order.push("read"), w.wave.read(d, v)),
      mutate: async (d, v) => (order.push("write"), w.wave.mutate(d, v)),
    };
    await ensureJobInvoice(
      LIVE,
      { ownerId: "owner-1", jobId: "job-1", estimateId: "est-1" },
      { wave, store, now: NOW },
    );
    expect(order).toEqual([
      "claim",
      "lock",
      "read",
      "write",
      "store:unsure+id",
      "read",
      "store:saved+id",
    ]);
  });
  test("the same key twice makes one invoice and one payment", async () => {
    const w = fakeWave();
    const s = fakeWrites();
    const deps = (at: number) => ({ wave: w.wave, store: s.store, now: at });
    const inv = { ownerId: "owner-1", jobId: "job-1", estimateId: "est-1" };
    const a = await ensureJobInvoice(LIVE, inv, deps(NOW));
    const b = await ensureJobInvoice(LIVE, inv, deps(NOW + MIN));
    expect(a).toEqual({ state: "saved", waveId: "inv-1" });
    expect(b).toEqual(a);
    const p1 = await saveJobPayment(LIVE, payInput(), deps(NOW));
    const p2 = await saveJobPayment(LIVE, payInput(), deps(NOW + MIN));
    const p3 = await saveJobPayment(LIVE, payInput(), deps(NOW + 2 * MIN));
    expect(p1).toEqual({ state: "saved", waveId: "pay-2" });
    expect([p2, p3]).toEqual([p1, p1]);
    expect(w.invoices.size).toBe(1);
    expect(w.payments()).toHaveLength(1);
    expect(w.mutations()).toHaveLength(2);
    // Even with our own record gone, Wave is read first and the payment is found there.
    s.rows.clear();
    expect(await saveJobPayment(LIVE, payInput(), deps(NOW + 3 * MIN))).toEqual(p1);
    expect(w.payments()).toHaveLength(1);
    expect(w.mutations()).toHaveLength(2);
  });
  test("what is sent to Wave: the amount in dollars, his own date, the method, and our key in the note", async () => {
    const { w, s } = await waveWithInvoice();
    await saveJobPayment(LIVE, payInput({ amountCents: 124050, method: "card" }), {
      wave: w.wave,
      store: s.store,
      now: NOW,
    });
    expect(w.mutations()[0]?.vars["input"]).toEqual({
      invoiceId: "inv-1",
      paymentAccountId: "acct-cash",
      amount: "1240.50",
      paymentDate: "2026-12-10",
      paymentMethod: "CREDIT_CARD",
      exchangeRate: "1",
      memo: paymentMemo("11111111-1111-4111-8111-111111111111"),
    });
  });
  test("a timeout leads to a read and never a second write: the payment had landed", async () => {
    const { w, s } = await waveWithInvoice();
    w.set("lands_but_times_out");
    const first = await saveJobPayment(LIVE, payInput(), {
      wave: w.wave,
      store: s.store,
      now: NOW,
    });
    expect(first).toEqual({ state: "unsure", reason: "No answer from Wave" });
    w.set("ok");
    w.calls.length = 0;
    const retry = await saveJobPayment(LIVE, payInput(), {
      wave: w.wave,
      store: s.store,
      now: NOW + MIN,
    });
    expect(retry).toEqual({ state: "saved", waveId: "pay-2" });
    expect(w.calls.map((c) => c.kind)).toEqual(["read"]);
    expect(w.payments()).toHaveLength(1);
  });
  test("a timeout where nothing landed: the retry reads first, then writes once", async () => {
    const { w, s } = await waveWithInvoice();
    w.set("lost");
    expect(
      (await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW })).state,
    ).toBe("unsure");
    expect(w.payments()).toHaveLength(0);
    w.set("ok");
    w.calls.length = 0;
    expect(
      (await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW + MIN }))
        .state,
    ).toBe("saved");
    expect(w.calls.map((c) => c.kind)).toEqual(["read", "mutate", "read"]);
    expect(w.payments()).toHaveLength(1);
  });
  test("while unsure, if Wave can't be read nothing is sent", async () => {
    const { w, s } = await waveWithInvoice();
    w.set("lost");
    await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW });
    w.set("ok");
    w.failReads(true);
    w.calls.length = 0;
    const out = await saveJobPayment(LIVE, payInput(), {
      wave: w.wave,
      store: s.store,
      now: NOW + MIN,
    });
    expect(out).toEqual({
      state: "unsure",
      reason: "Couldn't read Wave to check, so nothing was sent",
    });
    expect(w.mutations()).toHaveLength(0);
  });
  test("a write Wave accepted is never sent again, even if Wave doesn't show it yet", async () => {
    const { w, s } = await waveWithInvoice();
    w.hide(true);
    const first = await saveJobPayment(LIVE, payInput(), {
      wave: w.wave,
      store: s.store,
      now: NOW,
    });
    expect(first).toEqual({ state: "unsure", reason: "Wave accepted it but isn't showing it yet" });
    expect(s.rows.get("payment:11111111-1111-4111-8111-111111111111")).toMatchObject({
      state: "unsure",
      wave_id: "pay-2",
    });
    for (let i = 1; i <= 3; i++)
      expect(
        (
          await saveJobPayment(LIVE, payInput(), {
            wave: w.wave,
            store: s.store,
            now: NOW + i * MIN,
          })
        ).state,
      ).toBe("unsure");
    expect(w.mutations()).toHaveLength(1);
    w.hide(false);
    expect(
      await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW + 5 * MIN }),
    ).toEqual({ state: "saved", waveId: "pay-2" });
    expect(w.mutations()).toHaveLength(1);
    expect(w.payments()).toHaveLength(1);
  });
  test("Wave says yes but names no payment: unsure, and found by its note on the next try, not resent", async () => {
    const { w, s } = await waveWithInvoice();
    w.set("no_id");
    expect(
      (await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW })).state,
    ).toBe("unsure");
    w.set("ok");
    expect(
      (await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW + MIN }))
        .state,
    ).toBe("saved");
    expect(w.payments()).toHaveLength(1);
  });
  test("a refusal shows as not saved with Wave's reason, and can be retried", async () => {
    const { w, s } = await waveWithInvoice();
    w.set("refuse");
    const out = await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW });
    expect(out).toEqual({ state: "not_saved", reason: "Wave turned it down (400)" });
    expect(s.rows.get("payment:11111111-1111-4111-8111-111111111111")?.state).toBe("not_saved");
    // Wave's own validation message is passed on.
    const missing = await saveJobPayment(
      LIVE,
      payInput({ invoiceId: "inv-404", eventId: "22222222-2222-4222-8222-222222222222" }),
      { wave: w.wave, store: s.store, now: NOW },
    );
    expect(missing.state).toBe("unsure"); // the invoice can't even be read, so nothing is sent
    w.set("ok");
    expect(
      (await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW + MIN }))
        .state,
    ).toBe("saved");
    expect(w.payments()).toHaveLength(1);
  });
  test("two taps at the same moment: the second is held, and only one write leaves", async () => {
    const { w, s } = await waveWithInvoice();
    const [a, b] = await Promise.all([
      saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW }),
      saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW + 5 }),
    ]);
    expect([a.state, b.state].sort()).toEqual(["saved", "unsure"]);
    expect(w.payments()).toHaveLength(1);
  });
  test("if the attempt can't be written down first, nothing is sent", async () => {
    const { w, s } = await waveWithInvoice();
    s.failClaims();
    const out = await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW });
    expect(out.state).toBe("not_saved");
    expect(w.calls).toHaveLength(0);
  });
  test("with no Wave account chosen for the method, or a bad amount, nothing is claimed or sent", async () => {
    const { w, s } = await waveWithInvoice();
    const before = s.rows.size;
    for (const over of [{ accountId: null }, { amountCents: 0 }, { amountCents: 12.5 }]) {
      const out = await saveJobPayment(LIVE, payInput(over), {
        wave: w.wave,
        store: s.store,
        now: NOW,
      });
      expect(out.state).toBe("not_saved");
    }
    expect(w.calls.length).toBe(0);
    expect(s.rows.size).toBe(before);
  });
  test("taking a wrong payment back out: once, and a second try finds it already gone", async () => {
    const { w, s } = await waveWithInvoice();
    await saveJobPayment(LIVE, payInput(), { wave: w.wave, store: s.store, now: NOW });
    const undo = {
      ownerId: "owner-1",
      jobId: "job-1",
      reversalId: "rev-1",
      wavePaymentId: "pay-2",
    };
    w.calls.length = 0;
    expect(
      (await removeJobPayment(LIVE, undo, { wave: w.wave, store: s.store, now: NOW })).state,
    ).toBe("saved");
    expect(
      (await removeJobPayment(LIVE, undo, { wave: w.wave, store: s.store, now: NOW + MIN })).state,
    ).toBe("saved");
    s.rows.delete("reversal:rev-1");
    expect(
      (await removeJobPayment(LIVE, undo, { wave: w.wave, store: s.store, now: NOW + 2 * MIN }))
        .state,
    ).toBe("saved");
    expect(w.mutations()).toHaveLength(1);
    expect(w.payments()).toHaveLength(0);
  });
  test("the sequence itself: a thrown read or write is unsure, never a guess", async () => {
    const s = fakeWrites();
    const claim = { key: "k", kind: "x", jobId: "j", ownerId: "o" };
    const boom = async () => {
      throw new Error("boom");
    };
    expect(
      (await runWrite(claim, { find: boom, write: boom, confirm: boom }, s.store, NOW)).state,
    ).toBe("unsure");
    const out = await runWrite(
      claim,
      { find: async () => null, write: boom, confirm: boom },
      s.store,
      NOW + MIN,
    );
    expect(out).toEqual({ state: "unsure", reason: "No answer from Wave" });
  });
  test("nothing can reach the write module except the owner's job actions", () => {
    const importers = sourceFiles(join(ROOT, "src"))
      .filter((f) => !f.endsWith("wave-write.server.ts"))
      .filter((f) => /wave-write\.server/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(ROOT.length + 1))
      .sort();
    expect(importers).toEqual(["src/lib/owner/jobs.functions.ts"]);
    // Walk everything that file's server functions can be reached from: only screens.
    const fn = readFileSync(join(ROOT, "src/lib/owner/jobs.functions.ts"), "utf8");
    expect(fn.match(/await assertOwner\(context\.supabase\)/g)?.length).toBe(
      fn.match(/createServerFn\(/g)?.length,
    );
    expect(fn.match(/\.middleware\(\[requireSupabaseAuth\]\)/g)?.length).toBe(
      fn.match(/createServerFn\(/g)?.length,
    );
    const callers = sourceFiles(join(ROOT, "src"))
      .filter((f) => !f.endsWith("wave-write.server.ts"))
      .filter((f) => /jobs\.functions/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(ROOT.length + 1))
      .sort();
    expect(callers).toEqual(["src/routes/app.index.tsx", "src/routes/app.jobs.$jobId.tsx"]);
    for (const f of sourceFiles(join(ROOT, "src/server")).concat(
      sourceFiles(join(ROOT, "src/routes/api")),
    ))
      expect({
        f,
        reaches:
          /jobs\.functions|wave-write\.server/.test(readFileSync(f, "utf8")) &&
          !f.endsWith("wave-write.server.ts"),
      }).toEqual({ f, reaches: false });
    const lint = readFileSync(join(ROOT, "eslint.config.js"), "utf8");
    expect(lint).toContain("Only src/lib/owner/jobs.functions.ts may import the Wave write module");
    expect(lint).toContain(
      'files: ["src/server/wave/**", "src/routes/api/public/wave-notices.ts"]',
    );
  });
  test("the write module can't touch a quote, and the read module still refuses any change", () => {
    const s = readFileSync(join(ROOT, "src/server/owner/wave-write.server.ts"), "utf8");
    expect(s).not.toMatch(
      /estimateCreate|estimateSend|estimatePatch|estimateDelete|estimateDeposit|invoiceSend|invoiceDelete|customerCreate|productCreate/,
    );
    expect(s.match(/\bmutation\(/g)).toHaveLength(3);
    for (const fn of ["ensureJobInvoice", "saveJobPayment", "removeJobPayment"]) {
      const body = s.slice(s.indexOf(`export async function ${fn}`));
      expect(body.indexOf("waveWritesEnabled(env.flag, env.host)")).toBeLessThan(
        body.indexOf("defaultStore()"),
      );
    }
    expect(() =>
      assertReadOnly(
        "mutation($input:X!){ invoicePaymentCreateManual(input:$input){ didSucceed } }",
      ),
    ).toThrow();
    // The switch is read from the request's own host, never from the browser.
    const fn = readFileSync(join(ROOT, "src/lib/owner/jobs.functions.ts"), "utf8");
    expect(fn).toContain('process.env["WAVE_WRITES_ENABLED"]');
    expect(fn).toContain("new URL(getRequest().url).hostname");
  });
});

// ---- Job done: ready and review texts -------------------------------------------------

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("texts about a finished job", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });
  const REVIEW = "https://example.com/review-link";
  const bodies = [
    readyMessage({ name: "Ben Allan", vehicle: "2021 BMW X5" }),
    readyMessage({ name: "", vehicle: null }),
    reviewMessage({ name: "Ben Allan", vehicle: "2021 BMW X5", url: REVIEW }),
    reviewMessage({
      name: "  Maximiliana   Wolfeschlegel-Hartenstein ",
      vehicle: null,
      url: REVIEW,
    }),
  ];
  test("the bodies carry no opt-out and no sign-off: the platform adds both", () => {
    for (const b of bodies) {
      expect({ b, problem: bodyProblem(b) }).toEqual({ b, problem: null });
      expect(b).not.toMatch(
        /stop|opt.?out|unsubscribe|reply|thanks,|regards|sincerely|- ?derrick/i,
      );
      expect(b.replace(/\D/g, "")).not.toContain("9083410202");
      expect(b).toContain("(908) 293-3934");
      expect(b).toMatch(/^[\x20-\x7E]+$/);
    }
    expect(bodies[0]).toBe(
      "Hi Ben, Top Elite Auto here. Your 2021 BMW X5 is ready for pickup at 3 Dundar Road, Springfield. Questions? Call (908) 293-3934.",
    );
    expect(bodies[2]).toContain(REVIEW);
  });
  test("each fires once and only once per job", async () => {
    const posts: string[] = [];
    globalThis.fetch = mock(async (_url: string | URL | Request, init?: RequestInit) => {
      posts.push(String(init?.body));
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    const rows = new Map<string, string>();
    const store: TextStore = {
      consentRows: async () => [],
      async claim(row) {
        const key = String(row["dedupe_key"]);
        if (rows.has(key)) return rows.get(key) === "sent" ? "taken_sent" : "taken";
        rows.set(key, "sending");
        return "claimed";
      },
      finish: async (key, patch) => void rows.set(key, String(patch["status"])),
    };
    const send = (kind: "ready" | "review", jobId: string) =>
      sendCustomerText(
        {
          kind,
          dedupeKey: jobTextKey(kind, jobId),
          contactId: "contact-1",
          recipientName: "Ben Allan",
          recipientPhone: "(908) 555-0142",
          body: kind === "ready" ? bodies[0]! : bodies[2]!,
          consent: true,
          flag: "true",
          host: "topeliteauto.com",
          token: "offline-placeholder",
        },
        store,
      );
    for (const kind of ["ready", "review"] as const) {
      expect((await send(kind, "job-1")).sent).toBe(true);
      expect(await send(kind, "job-1")).toEqual({ sent: false, reason: "already_sent" });
      expect(await send(kind, "job-1")).toEqual({ sent: false, reason: "already_sent" });
    }
    expect(posts).toHaveLength(2);
    // A different job is a different text.
    expect((await send("ready", "job-2")).sent).toBe(true);
    expect(jobTextKey("ready", "job-1")).not.toBe(jobTextKey("review", "job-1"));
    // And off the live site nothing goes, whatever the flag says.
    posts.length = 0;
    const off = await sendCustomerText(
      {
        kind: "review",
        dedupeKey: "review:job:x",
        contactId: "c",
        recipientName: "B",
        recipientPhone: "9085550142",
        body: bodies[2]!,
        consent: true,
        flag: "true",
        host: "id-preview-1--x.lovable.app",
        token: "t",
      },
      store,
    );
    expect(off).toEqual({ sent: false, reason: "disabled" });
    expect(posts).toHaveLength(0);
  });
  test("neither can fire for a job finished before go-live, or not finished at all", () => {
    const start = Date.parse("2026-12-08T20:00:00Z");
    const before = job({
      status: "done",
      readyAt: "2026-12-07T20:00:00Z",
      doneAt: "2026-12-07T21:00:00Z",
    });
    const after = job({
      status: "done",
      readyAt: "2026-12-09T20:00:00Z",
      doneAt: "2026-12-09T21:00:00Z",
    });
    for (const kind of ["ready", "review"] as const) {
      expect(mayTextAboutJob(kind, before, start)).toBe(false);
      expect(mayTextAboutJob(kind, after, start)).toBe(true);
      expect(mayTextAboutJob(kind, after, null)).toBe(false);
      expect(mayTextAboutJob(kind, job(), start)).toBe(false);
    }
    expect(mayTextAboutJob("review", { ...after, status: "ready", doneAt: null }, start)).toBe(
      false,
    );
    // The send path checks the switch, then that line, before it builds a text.
    const fn = readFileSync(join(ROOT, "src/lib/owner/jobs.functions.ts"), "utf8");
    const text = fn.slice(fn.indexOf("async function textAboutJob"));
    const order = [
      "customerTextsEnabled(flag, host)",
      "mayTextAboutJob(kind, job, await startedAtMs())",
      "sendCustomerText({",
    ].map((x) => text.indexOf(x));
    expect(order.every((i) => i > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(fn.match(/sendCustomerText\(/g)).toHaveLength(1);
    // Marking a status can only be done once, so its text is only reached once.
    expect(fn).toContain('.eq("status", from)');
    expect(REVIEW_REPEAT_DAYS).toBeGreaterThanOrEqual(30);
  });
  test("with no review link set, the review request is not sent rather than sent without one", () => {
    const fn = readFileSync(join(ROOT, "src/lib/owner/jobs.functions.ts"), "utf8");
    expect(fn).toContain('if (!reviewUrl) return { sent: false, reason: "no_review_link" }');
    expect(
      sourceFiles(join(ROOT, "src")).some((f) =>
        /g\.page|writereview/.test(readFileSync(f, "utf8")),
      ),
    ).toBe(false);
  });
});

// ---- The screens -----------------------------------------------------------------------

describe("the job screen", () => {
  const noop = {
    takePayment: async () => ev("x", 1),
    retry: async () => ev("x", 1),
    undo: async () => ({ ok: true as const, wave: { state: "none" as const } }),
    setStatus: async () => ({ ok: true, text: null }),
    addPhoto: async () => undefined,
  };
  const render = (over: Partial<Parameters<typeof JobView>[0]> = {}) =>
    renderToStaticMarkup(
      <JobView
        job={job()}
        events={[]}
        totalCents={31982}
        totalNote={null}
        settings={SETTINGS}
        texts={{ on: false, state: "off", reviewLink: false }}
        writesOn={false}
        photos={[]}
        offline={false}
        actions={noop}
        onBack={() => {}}
        {...over}
      />,
    );
  test("who, what car, what work, total, taken, owed, and one Take payment button", () => {
    const h = render({ events: [ev("dep", 5000)] });
    for (const s of [
      "Ben Allan",
      "2021 BMW X5",
      "Full Detail",
      "$319.82",
      "$50.00",
      "$269.82",
      "Still owed",
    ])
      expect(h).toContain(s);
    expect(h.match(/>Take payment</g)).toHaveLength(1);
    expect(h).toContain("Call Ben Allan");
  });
  test("before work it asks for his deposit; a small job asks for the lot; no total asks nothing", () => {
    expect(render()).toContain("Deposit to take before work: $50.00");
    expect(render({ totalCents: 5300 })).toContain("Small job: take the full $53.00 up front");
    const unknown = render({
      totalCents: null,
      totalNote: "This job has no Wave quote, so the total isn't known.",
    });
    expect(unknown).not.toContain("data-ask");
    expect(unknown.match(/Not known/g)).toHaveLength(2);
  });
  test("a payment that didn't save says why and offers Retry; an unsure one offers Check again", () => {
    const h = render({
      events: [
        ev("bad", 5000, {
          writeState: "not_saved",
          failure: "Wave turned it down (400)",
          waveId: null,
        }),
        ev("maybe", 2000, { writeState: "unsure", failure: "No answer from Wave", waveId: null }),
      ],
    });
    expect(h).toContain("Not saved in Wave");
    expect(h).toContain("Wave turned it down (400)");
    expect(h).toContain("Retry saving to Wave");
    expect(h).toContain("Not sure it saved");
    expect(h).toContain("Check again");
    expect(h).toContain("$70.00 of that isn&#x27;t in Wave yet.");
  });
  test("it says before the tap whether the customer gets a text, and shows the exact words when one will go", () => {
    expect(render({ job: job({ status: "drying" }) })).toContain(
      "No text goes to the customer: texts aren&#x27;t switched on.",
    );
    const on = render({
      job: job({ status: "drying" }),
      texts: { on: true, state: "ready", reviewLink: true },
    });
    expect(on).toContain("Your 2021 BMW X5 is ready for pickup");
    expect(
      render({
        job: job({ status: "ready" }),
        texts: { on: true, state: "ready", reviewLink: false },
      }),
    ).toContain("no review link has been set yet");
    expect(
      render({
        job: job({ status: "drying" }),
        texts: { on: true, state: "no_consent", reviewLink: true },
      }),
    ).toContain("didn&#x27;t ask for texts");
    expect(
      render({
        job: job({ status: "booked" }),
        texts: { on: true, state: "ready", reviewLink: true },
      }),
    ).toContain("Nothing is sent to the customer.");
  });
  test("the owner never sees a vendor name or the word webhook", () => {
    const files = [
      "src/components/owner/JobView.tsx",
      "src/lib/owner/jobs.ts",
      "src/lib/owner/wave-events.ts",
    ];
    for (const f of files) {
      const text = readFileSync(join(ROOT, f), "utf8")
        .replace(/\/\/.*$/gm, "")
        .replace(/\/\*[\s\S]*?\*\//g, "");
      const shown = [...text.matchAll(/["`>]([^"`<>{}]*[a-z]{3,} [^"`<>{}]*)["`<]/g)]
        .map((m) => m[1])
        .join("\n");
      expect({
        f,
        bad: /webhook|GoHighLevel|LeadConnector|Lovable|Supabase|\bAI\b|diary/i.test(shown),
      }).toEqual({ f, bad: false });
    }
  });
  test("Today says when a payment isn't in Wave, and nothing when all are", () => {
    expect(unsavedLine([])).toBeNull();
    const one = {
      eventId: "e",
      jobId: "j",
      name: "Ben Allan",
      amountCents: 5000,
      state: "not_saved" as const,
    };
    expect(unsavedLine([one])).toBe("1 payment you took isn't saved in Wave.");
    expect(unsavedLine([one, { ...one, eventId: "f", state: "unsure" }])).toBe(
      "2 payments you took aren't saved in Wave.",
    );
    expect(unsavedLine([{ ...one, state: "unsure" }])).toBe(
      "1 payment may not have saved to Wave. The app is checking.",
    );
  });
});

describe("retrying a payment that may have been undone", () => {
  test("an undone payment is never sent on, and a payment with no reversal may be", () => {
    expect(wasUndone({ data: { id: "rev-1" }, error: null })).toBe(true);
    expect(wasUndone({ data: null, error: null })).toBe(false);
  });
  test("a failed read stops the retry instead of counting as not undone", () => {
    expect(() => wasUndone({ data: null, error: { message: "timeout" } })).toThrow(
      "Couldn't check whether this payment was undone",
    );
  });
  test("the retry asks before it reaches any Wave write", () => {
    const fn = readFileSync(join(ROOT, "src/lib/owner/jobs.functions.ts"), "utf8");
    const asked = fn.indexOf("if (wasUndone(undoneRead)) return");
    expect(asked).toBeGreaterThan(-1);
    expect(asked).toBeLessThan(fn.indexOf("ensureJobInvoice, saveJobPayment"));
  });
});
