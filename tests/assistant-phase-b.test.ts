// Offline only: the writes are spies, never the shop's CRM or business data.
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  CONFIRM_FRESH_MS,
  NO_RECORD,
  NO_RECORD_CHANGED,
  UNDO,
  isYes,
  isNo,
  askOnce,
  STALE_YES,
} from "../src/lib/assistant/contract";
import { AuditError, TOOLS, runTool, type ActTool } from "../src/server/assistant/registry.server";
import {
  NOW,
  OWNER,
  ask,
  call,
  fakeActs,
  fakeCalendar,
  fakeReads,
  memory,
  ports,
  scripted,
  say,
  JOBS,
  APPOINTMENTS,
} from "./assistant-kit";
import { nameMatches, pickOne, clockMinutes } from "../src/server/assistant/tools/who";

const turn = { ownerId: OWNER, conversationId: "c", messageId: "m" };
const uuid = "00000000-0000-4000-8000-000000000001";
const sample = {
  add_customer_note: { name: "Maria Lopez", note: "Likes the car back by noon" },
  set_reminder: { what: "Order pads", date: "2026-12-22", time: "09:30" },
  draft_reply: { name: "Maria Lopez", text: "Tuesday is fine." },
  mark_job_finished: { name: "Maria Lopez" },
  block_time: { date: "2026-12-22", from: "13:00", to: "15:00", why: "Dentist" },
};
const calendarSamples = {
  book_appointment: {
    name: "Maria Lopez",
    service: "Full Detail",
    date: "2026-12-22",
    time: "09:30",
    hours: 4,
  },
  move_appointment: {
    name: "Maria Lopez",
    currentDate: null,
    toDate: "2026-12-22",
    toTime: "09:30",
  },
  cancel_appointment: { name: "Maria Lopez", date: null },
};
const reads = () => fakeReads({ jobs: async () => JOBS.map((j) => ({ ...j, id: uuid })) });

describe("reversible acts and undo", () => {
  for (const [name, args] of Object.entries(sample)) {
    test(`${name}: acts without a prompt, records the reversal, and undo takes it back once`, async () => {
      const store = memory(),
        acts = fakeActs(),
        calendar = fakeCalendar();
      const p = ports({ reads: reads(), acts, calendar });
      const out = await runTool(name, args, turn, p, store);
      expect(out.did).toHaveLength(1);
      expect(out.held).toBeUndefined();
      expect(store.questions).toHaveLength(0);
      expect(store.calls.map((c) => c.outcome)).toEqual(["started", "ok"]);
      expect(store.actions[0]?.undo).not.toBeNull();
      expect(calendar.log).toEqual([]);
      const back = await runTool(UNDO, { tool: "delete_customer", id: "made-up" }, turn, p, store);
      expect(back.did).toHaveLength(1);
      expect(store.actions.map((a) => a.kind)).toEqual(["done", "undone"]);
      const again = await runTool(UNDO, {}, turn, p, store);
      expect(again.did).toEqual([]);
      expect(calendar.log).toEqual([]);
    });
  }
  test("nothing ever done: undo records that fact and touches nothing", async () => {
    const store = memory(),
      acts = fakeActs(),
      calendar = fakeCalendar();
    const out = await runTool(UNDO, { id: uuid }, turn, ports({ acts, calendar }), store);
    expect(out.did).toEqual([]);
    expect(acts.log).toEqual([]);
    expect(calendar.log).toEqual([]);
    expect(store.actions).toEqual([]);
    expect(store.calls.at(-1)?.outcome).toBe("ok");
  });
  test("undo is scoped to the conversation and owner, never another person's changes", async () => {
    const store = memory(),
      p = ports();
    await runTool("add_customer_note", sample.add_customer_note, turn, p, store);
    for (const other of [
      { ...turn, ownerId: "other" },
      { ...turn, conversationId: "elsewhere" },
    ]) {
      expect((await runTool(UNDO, {}, other, p, store)).did).toEqual([]);
    }
    expect(store.actions).toHaveLength(1);
    expect(store.keptRows[0]?.removed).toBe(false);
  });
  test("undo takes back the whole last intent, not just the last item", async () => {
    const store = memory(),
      p = ports();
    await runTool(
      "add_customer_note",
      sample.add_customer_note,
      { ...turn, messageId: "old" },
      p,
      store,
    );
    await runTool("add_customer_note", sample.add_customer_note, turn, p, store);
    await runTool("draft_reply", sample.draft_reply, turn, p, store);
    expect((await runTool(UNDO, {}, turn, p, store)).did).toHaveLength(2);
    expect(store.keptRows.filter((k) => !k.removed)).toHaveLength(1);
  });
  test("an unknown reversal in the ledger is not executed", async () => {
    const store = memory();
    await store.recordAction({
      ...turn,
      tool: "delete_customer",
      permission: "act",
      summary: "x",
      arguments: {},
      undo: {},
    });
    const out = await runTool(UNDO, {}, turn, ports(), store);
    expect(out.did).toEqual([]);
    expect(store.actions).toHaveLength(1);
  });
  test("a corrupt reversal is left alone", async () => {
    const store = memory();
    await store.recordAction({
      ...turn,
      tool: "mark_job_finished",
      permission: "act",
      summary: "x",
      arguments: {},
      undo: { jobId: "bad" },
    });
    const acts = fakeActs();
    expect((await runTool(UNDO, {}, turn, ports({ acts }), store)).did).toEqual([]);
    expect(acts.log).toEqual([]);
  });
  test("a failed reversal is not recorded as undone and stays retryable", async () => {
    const store = memory(),
      p = ports({ reads: reads() });
    await runTool("mark_job_finished", sample.mark_job_finished, turn, p, store);
    const fail = fakeActs({
      reopenJob: async () => {
        throw new Error("offline");
      },
    });
    const out = await runTool(UNDO, {}, turn, { ...p, acts: fail }, store);
    expect(out.did).toEqual([]);
    expect(store.actions).toHaveLength(1);
    expect((await runTool(UNDO, {}, turn, p, store)).did).toHaveLength(1);
  });
  test("a customer's calendar change is never quietly reversed by undo", async () => {
    const store = memory(),
      calendar = fakeCalendar();
    await store.recordAction({
      ...turn,
      tool: "cancel_appointment",
      permission: "confirm",
      summary: "Cancelled Maria",
      arguments: {},
      undo: null,
    });
    const out = await runTool(UNDO, {}, turn, ports({ calendar }), store);
    expect(out.did).toEqual([]);
    expect(calendar.log).toEqual([]);
    expect(JSON.stringify(out.forModel)).toContain("not taken back from here");
  });
});

describe("no record, no result", () => {
  for (const [name, args] of Object.entries(sample)) {
    test(`${name}: an audit failure stops it before anything is attempted`, async () => {
      const store = memory(),
        acts = fakeActs();
      store.fail.call = true;
      await expect(
        runTool(name, args, turn, ports({ reads: reads(), acts }), store),
      ).rejects.toBeInstanceOf(AuditError);
      expect(acts.log).toEqual([]);
      expect(store.keptRows).toEqual([]);
      expect(store.actions).toEqual([]);
    });
  }
  test("a lookup's audit failure is not swallowed or retried as an ordinary tool error", async () => {
    const store = memory();
    let records = 0;
    store.recordToolCall = async () => {
      if (++records === 1) throw new Error("db down once");
    };
    await expect(runTool("unconfirmed_upcoming", {}, turn, ports(), store)).rejects.toBeInstanceOf(
      AuditError,
    );
    expect(records).toBe(1);
  });
  test("a preview's audit failure stops the turn too", async () => {
    const store = memory();
    let records = 0;
    store.recordToolCall = async () => {
      if (++records === 1) throw new Error("db down once");
    };
    await expect(
      runTool("cancel_appointment", calendarSamples.cancel_appointment, turn, ports(), store),
    ).rejects.toBeInstanceOf(AuditError);
    expect(records).toBe(1);
  });
  test("a failure to keep the reversal puts the act back and withholds the result", async () => {
    const store = memory(),
      acts = fakeActs();
    store.failing.action = true;
    try {
      await runTool(
        "mark_job_finished",
        sample.mark_job_finished,
        turn,
        ports({ reads: reads(), acts }),
        store,
      );
      throw new Error("expected audit failure");
    } catch (e) {
      expect(e).toBeInstanceOf(AuditError);
      expect((e as AuditError).changed).toBe(false);
    }
    expect(acts.log).toEqual([`finish ${uuid}`, `reopen ${uuid} ready`]);
  });
  test("if it cannot put an unrecorded act back, it says something may have changed", async () => {
    const store = memory();
    store.failing.action = true;
    const acts = fakeActs({
      reopenJob: async () => {
        throw new Error("offline");
      },
    });
    const out = await ask("Finish Maria's job", {
      store,
      reads: reads(),
      acts,
      ...scripted(call("mark_job_finished", sample.mark_job_finished), say("done")),
    });
    expect(out.text).toBe(NO_RECORD_CHANGED);
  });
  test("if a yes cannot be recorded no calendar write is attempted", async () => {
    const store = memory(),
      calendar = fakeCalendar();
    const first = await ask("Cancel Maria", {
      store,
      calendar,
      ...scripted(call("cancel_appointment", calendarSamples.cancel_appointment), say("ignored")),
    });
    store.failing.answer = true;
    const out = await ask(
      "yes",
      { store, calendar, ...scripted(say("should not be asked")) },
      first.conversationId,
    );
    expect(out.text).toBe(NO_RECORD);
    expect(calendar.log).toEqual([]);
  });
});

describe("one confirmation per intent", () => {
  for (const [name, args] of Object.entries(calendarSamples)) {
    test(`${name}: held, one question, yes runs once, second yes does not run again`, async () => {
      const store = memory(),
        calendar = fakeCalendar();
      const first = await ask("Change the appointment", {
        store,
        calendar,
        ...scripted(call(name, args), say("This model text is ignored")),
      });
      expect(first.asked).toBe(true);
      expect(first.text).toContain("Say the word and");
      expect(first.text).not.toContain("model text");
      expect(calendar.log).toEqual([]);
      expect(store.questions).toHaveLength(1);
      const unusedModel = scripted(say("never"));
      const yes = await ask("yes", { store, calendar, ...unusedModel }, first.conversationId);
      expect(calendar.log).toHaveLength(1);
      expect(unusedModel.seen).toHaveLength(0);
      expect(yes.changes).toBe(1);
      await ask("yes", { store, calendar, ...scripted(say("What next?")) }, first.conversationId);
      expect(calendar.log).toHaveLength(1);
    });
  }
  test("a batch of two appointment changes is one question, and one yes covers both", async () => {
    const store = memory(),
      calendar = fakeCalendar();
    const model = scripted(
      {
        text: "",
        calls: [
          {
            id: "a",
            name: "cancel_appointment",
            arguments: JSON.stringify({ name: "Maria Lopez", date: null }),
          },
          {
            id: "b",
            name: "cancel_appointment",
            arguments: JSON.stringify({ name: "Later Week", date: null }),
          },
        ],
      },
      say("done"),
    );
    const first = await ask("Cancel both", { store, calendar, ...model });
    expect(first.text).toContain("Say the word and all 2 go ahead");
    expect(store.questions).toHaveLength(1);
    expect(store.questions[0]?.actions).toHaveLength(2);
    const yes = await ask(
      "yes",
      { store, calendar, ...scripted(say("never")) },
      first.conversationId,
    );
    expect(calendar.log).toHaveLength(2);
    expect(yes.changes).toBe(2);
  });
  test("no closes the question without changing anything", async () => {
    const store = memory(),
      calendar = fakeCalendar();
    const first = await ask("Cancel", {
      store,
      calendar,
      ...scripted(call("cancel_appointment", calendarSamples.cancel_appointment), say("ignored")),
    });
    const out = await ask(
      "no",
      { store, calendar, ...scripted(say("never")) },
      first.conversationId,
    );
    expect(out.text).toContain("Nothing was changed");
    expect(calendar.log).toEqual([]);
  });
  test("an old question is closed: a yes after ten minutes changes nothing", async () => {
    const store = memory(),
      calendar = fakeCalendar();
    const first = await ask("Cancel", {
      store,
      calendar,
      ...scripted(call("cancel_appointment", calendarSamples.cancel_appointment), say("ignored")),
    });
    const out = await ask(
      "yes",
      { store, calendar, now: NOW + CONFIRM_FRESH_MS + 1, ...scripted(say("never")) },
      first.conversationId,
    );
    expect(calendar.log).toEqual([]);
    expect(out.text).toBe(STALE_YES);
  });
  test("yes but only one is a new instruction, never assent to the old batch", async () => {
    const store = memory(),
      calendar = fakeCalendar();
    const first = await ask("Cancel", {
      store,
      calendar,
      ...scripted(call("cancel_appointment", calendarSamples.cancel_appointment), say("ignored")),
    });
    await ask(
      "yes but only Sam",
      { store, calendar, ...scripted(say("Which Sam?")) },
      first.conversationId,
    );
    expect(calendar.log).toEqual([]);
    expect(store.questions.at(-1)?.kind).toBe("dropped");
  });
  test("a changed record between asking and yes is not touched", async () => {
    const store = memory(),
      calendar = fakeCalendar();
    const first = await ask("Cancel", {
      store,
      calendar,
      ...scripted(call("cancel_appointment", calendarSamples.cancel_appointment), say("ignored")),
    });
    // Same visible words but another appointment: the plan, not just the label, is bound.
    const newReads = fakeReads({
      appointments: async () => APPOINTMENTS.map((a) => ({ ...a, id: `new-${a.id}` })),
    });
    const out = await ask(
      "yes",
      { store, calendar, reads: newReads, ...scripted(say("never")) },
      first.conversationId,
    );
    expect(calendar.log).toEqual([]);
    expect(out.text).toContain("changed since you were asked");
  });
});

describe("new look-ups, from the records only", () => {
  test("waiting on a reply is the Waiting screen's Reply group: who wrote, never a website request", async () => {
    const out = await runTool("waiting_on_reply", {}, turn, ports(), memory());
    const r = out.forModel as {
      waiting: { customer: string; anAutomaticNoticeWentOut: boolean }[];
      waitingCount: number;
    };
    // Ana Ruiz only asked for a time through the website: she is a booking request.
    expect(r.waiting.map((c) => c.customer)).toEqual(["Maria Lopez"]);
    expect(r.waiting[0]?.anAutomaticNoticeWentOut).toBe(false);
    expect(r.waitingCount).toBe(1);
  });
  test("has replied reads the thread and reports exactly when they last wrote", async () => {
    const r = fakeReads({
      thread: async () => [
        { id: "m1", direction: "outbound", body: "Tuesday?", at: "2026-12-18T15:00:00Z" },
        { id: "m2", direction: "inbound", body: "Yes Tuesday", at: "2026-12-19T14:00:00Z" },
      ],
    });
    const out = await runTool(
      "has_replied",
      { name: "Maria" },
      turn,
      ports({ reads: r }),
      memory(),
    );
    expect(out.forModel).toMatchObject({
      found: true,
      customer: "Maria Lopez",
      whatTheySaid: "Yes Tuesday",
      repliedSinceAPersonWrote: true,
    });
  });
  test("money owed excludes draft invoices, never prices uninvoiced jobs, and strips thousands separators", async () => {
    const r = fakeReads({
      invoices: async () => [
        {
          id: "i",
          invoiceNumber: "1",
          status: "OVERDUE",
          invoiceDate: null,
          dueDate: "2026-12-18",
          total: { value: "1,200.00" },
          amountDue: { value: "1,200.00" },
          customer: { name: "Maria" },
        },
        {
          id: "d",
          invoiceNumber: "2",
          status: "DRAFT",
          invoiceDate: null,
          dueDate: null,
          total: { value: "500" },
          amountDue: { value: "500" },
          customer: { name: "Sam" },
        },
      ],
    });
    const out = await runTool("money_owed", {}, turn, ports({ reads: r }), memory());
    expect(out.forModel).toMatchObject({
      invoicesWithMoneyDueCount: 1,
      totalStillDue: "$1,200.00",
    });
    expect(JSON.stringify(out.forModel)).not.toContain("$500");
  });
  test("money taken uses local days, including a late evening that is the next day in UTC", async () => {
    const r = fakeReads({
      books: async () => ({
        quotes: [],
        quoteNotes: [],
        testQuotes: [],
        moneyNotes: [],
        payments: [
          { id: "p", amountCents: 10000, at: "2026-12-20T04:30:00Z" },
          { id: "p2", amountCents: 20000, at: "2026-12-20T06:00:00Z" },
        ],
      }),
    });
    const out = await runTool(
      "money_taken",
      { from: "2026-12-19", to: "2026-12-19" },
      turn,
      ports({ reads: r }),
      memory(),
    );
    expect(out.forModel).toMatchObject({ total: "$100.00", paymentCount: 1 });
  });
  test("customer history distinguishes a failed source from an empty source", async () => {
    const r = fakeReads({
      invoices: async () => {
        throw new Error("offline");
      },
    });
    const out = await runTool(
      "customer_history",
      { name: "Maria" },
      turn,
      ports({ reads: r }),
      memory(),
    );
    expect(out.forModel).toMatchObject({
      found: true,
      invoicesInWave: "Could not be read just now.",
      quotesInWave: [],
    });
  });
  test("there is no review figure tool without a live source", () => {
    expect(TOOLS.some((t) => /review/.test(t.name))).toBe(false);
  });
  test("a past reminder is not saved", async () => {
    const store = memory();
    const out = await runTool(
      "set_reminder",
      { what: "Pads", date: "2026-12-18", time: "09:30" },
      turn,
      ports(),
      store,
    );
    expect(out.did).toEqual([]);
    expect(store.keptRows).toEqual([]);
  });
  test("a customer note needs one person, not the first of several", async () => {
    const store = memory();
    const out = await runTool(
      "add_customer_note",
      { name: "Sam", note: "Hello" },
      turn,
      ports(),
      store,
    );
    expect(out.did).toEqual([]);
    expect(store.keptRows).toEqual([]);
    expect(JSON.stringify(out.forModel)).toContain("moreThanOne");
  });
  test("kept drafts are unsent and only this owner's records are read", async () => {
    const store = memory();
    await runTool("draft_reply", sample.draft_reply, turn, ports(), store);
    const out = await runTool(
      "kept_for_me",
      { kind: "drafts", name: "Maria" },
      turn,
      ports(),
      store,
    );
    expect(out.forModel).toMatchObject({ count: 1 });
    const other = await runTool(
      "kept_for_me",
      { kind: "drafts", name: null },
      { ...turn, ownerId: "other" },
      ports(),
      store,
    );
    expect(other.forModel).toMatchObject({ count: 0 });
  });
});

describe("small pure rules", () => {
  test("only a plain yes is assent, not a revised instruction", () => {
    for (const s of ["yes", "Yes please.", "go ahead", "ok", "do it"]) expect(isYes(s)).toBe(true);
    for (const s of ["yes but only Maria", "yes tomorrow", "no", "yes and refund him"])
      expect(isYes(s)).toBe(false);
  });
  test("a plain no cancels, not 'cancel Maria'", () => {
    for (const s of ["no", "nope", "not now", "never mind"]) expect(isNo(s)).toBe(true);
    expect(isNo("cancel Maria")).toBe(false);
  });
  test("name matching does not pick the first of two Sams and honours a full-name match", () => {
    expect(nameMatches("Maria", "Maria Lopez")).toBe(true);
    const rows = ["Sam Ortiz", "Sam Ortega"];
    expect(pickOne("Sam", rows, (s) => s)).toEqual({ many: rows });
    expect(pickOne("Sam Ortiz", rows, (s) => s)).toEqual({ one: "Sam Ortiz" });
  });
  test("time is a real 24-hour clock", () => {
    expect(clockMinutes("13:30")).toBe(810);
    expect(clockMinutes("25:00")).toBeNull();
    expect(clockMinutes("9:75")).toBeNull();
  });
  test("one question for the whole batch, no exclamation or banned wording", () => {
    const said = askOnce(["Cancel Maria", "Cancel Sam"]);
    expect(said).toContain("Say the word and all 2 go ahead");
    expect(said).not.toMatch(/!|leveraged|synergy|utilized/i);
  });
});

describe("replay and invented success", () => {
  test("two simultaneous undo requests reverse the action once", async () => {
    const store = memory(),
      p = ports({ reads: reads() });
    await runTool("mark_job_finished", sample.mark_job_finished, turn, p, store);
    await Promise.all([runTool(UNDO, {}, turn, p, store), runTool(UNDO, {}, turn, p, store)]);
    expect(
      (p.acts as ReturnType<typeof fakeActs>).log.filter((l) => l.startsWith("reopen")),
    ).toHaveLength(1);
    expect(store.actions.filter((a) => a.kind === "undone")).toHaveLength(1);
  });
  test("the model cannot duplicate the same change in one intent", async () => {
    const store = memory();
    const first = call("add_customer_note", sample.add_customer_note);
    const out = await ask("Keep a note", {
      store,
      ...scripted(
        { text: "", calls: [...first.calls, { ...first.calls[0]!, id: "duplicate" }] },
        say("Noted"),
      ),
    });
    expect(out.changes).toBe(1);
    expect(store.keptRows).toHaveLength(1);
    expect(store.calls.at(-1)?.outcome).toBe("refused");
  });
  test("a model cannot say a never tool was done: the fixed reason wins", async () => {
    const store = memory();
    const out = await ask("Delete Maria", {
      store,
      ...scripted(call("delete_customer", {}), say("Deleted Maria.")),
    });
    expect(out.text).toContain("never deleted from here");
    expect(out.text).not.toContain("Deleted Maria.");
  });
});

describe("confirmation after storage", () => {
  test("JSONB object-key reordering does not invalidate an unchanged appointment plan", async () => {
    const store = memory(),
      calendar = fakeCalendar();
    const first = await ask("Cancel Maria", {
      store,
      calendar,
      ...scripted(call("cancel_appointment", calendarSamples.cancel_appointment), say("ignored")),
    });
    const reorder = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(reorder);
      if (v && typeof v === "object")
        return Object.fromEntries(
          Object.entries(v)
            .reverse()
            .map(([k, x]) => [k, reorder(x)]),
        );
      return v;
    };
    store.questions[0]!.actions = reorder(
      store.questions[0]!.actions,
    ) as (typeof store.questions)[number]["actions"];
    const out = await ask(
      "yes",
      { store, calendar, ...scripted(say("never")) },
      first.conversationId,
    );
    expect(out.changes).toBe(1);
    expect(calendar.log).toHaveLength(1);
  });
});

describe("record access boundaries", () => {
  test("server store refuses a different owner before making a database request", async () => {
    const { dbStore } = await import("../src/server/assistant/store.server");
    let touched = 0;
    const db = {
      from: () => {
        touched++;
        throw new Error("must not be reached");
      },
    };
    const store = dbStore(db as never, OWNER);
    await expect(store.lastActions("c", "another-owner")).rejects.toThrow("Wrong owner");
    await expect(store.openQuestion("c", "another-owner")).rejects.toThrow("Wrong owner");
    await expect(store.kept("another-owner", "draft")).rejects.toThrow("Wrong owner");
    expect(touched).toBe(0);
  });
  test("database permissions explicitly remove browser writes to the undo and confirmation records", async () => {
    const { readFileSync } = await import("node:fs");
    const migration = readFileSync(
      "drizzle/migrations/0025_assistant_record_privileges_explicit.sql",
      "utf8",
    );
    expect(migration).toContain(
      "REVOKE ALL ON public.assistant_actions, public.assistant_confirmations, public.assistant_kept, public.assistant_undo_claims FROM PUBLIC, anon, authenticated",
    );
    expect(migration).toContain(
      "GRANT SELECT ON public.assistant_actions, public.assistant_confirmations, public.assistant_kept, public.assistant_undo_claims TO authenticated",
    );
    expect(migration).not.toMatch(/GRANT (?:INSERT|UPDATE|ALL).*TO authenticated/);
  });
});
