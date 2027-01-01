// Customer booking texts: the words, who may get one, the single locked send
// path, the Decline choice, reminders and the Reschedule fix. Everything here
// is offline: fetch is replaced and the record store is a fake.
import { afterEach, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  allowLine,
  bodyProblem,
  customerMessage,
  MESSAGE_KINDS,
  type BookingKind,
  whenFromForm,
  whenFromInstant,
} from "../src/lib/messaging/customer-messages";
import { hasTextConsent, textStateFor } from "../src/lib/messaging/consent";
import { reminderKey, remindersDue } from "../src/lib/messaging/reminders";
// eslint-disable-next-line no-restricted-imports -- the send module's own test
import {
  customerTextsEnabled,
  sendCustomerText,
  type TextRequest,
  type TextStore,
} from "../src/server/messaging/customer-sms.server";
import { runReminders } from "../src/server/messaging/reminders.server";
import {
  RequestCard,
  RequestSheet,
  type RequestActions,
} from "../src/components/owner/RequestsView";
import { SentView } from "../src/components/owner/SentView";
import { AccountView } from "../src/components/owner/AccountView";
import { customerMessageActivity } from "../src/lib/owner/activity";
import type { OwnerRequest } from "../src/lib/owner/types";

const ROOT = resolve(import.meta.dir, "..");
const START = Date.parse("2026-12-14T15:00:00Z"); // Mon Dec 14, 10:00 AM in New York
const when = whenFromInstant(START);
const base = { name: "Jane Smith", service: "Full Detail", vehicle: "2021 BMW X5", when };

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ---- The words --------------------------------------------------------------

test("each text reads as written, with shop time and the shop's own number", () => {
  expect(when).toEqual({ day: "Mon, Dec 14", time: "10:00 AM" });
  expect(whenFromForm("2026-12-14", "10:00 AM")).toEqual(when);
  expect(customerMessage("received", base)).toBe(
    "Hi Jane, Top Elite Auto here. We got your request: Full Detail for your 2021 BMW X5, Mon, Dec 14 at 10:00 AM. We'll confirm shortly. Need it sooner? Call (908) 293-3934.",
  );
  expect(customerMessage("confirmed", { ...base, length: { kind: "hours", hours: 4 } })).toBe(
    "Hi Jane, you're booked at Top Elite Auto: Full Detail, Mon, Dec 14 at 10:00 AM, 3 Dundar Road, Springfield. Allow about 4 hours. To change it, call (908) 293-3934.",
  );
  expect(customerMessage("rescheduled", base)).toBe(
    "Hi Jane, Top Elite Auto here. We've moved your Full Detail to Mon, Dec 14 at 10:00 AM, 3 Dundar Road, Springfield. If that doesn't work, call (908) 293-3934.",
  );
  expect(customerMessage("declined", base)).toBe(
    "Hi Jane, this is Top Elite Auto. We can't take your Full Detail on Mon, Dec 14. Call us at (908) 293-3934 and we'll work something out.",
  );
  expect(customerMessage("reminder_day_before", base)).toBe(
    "Reminder from Top Elite Auto: your Full Detail is tomorrow at 10:00 AM, 3 Dundar Road, Springfield. Need to change it? Call (908) 293-3934.",
  );
  expect(customerMessage("reminder_morning", base)).toBe(
    "Top Elite Auto: see you today at 10:00 AM for your Full Detail. 3 Dundar Road, Springfield. Running late? Call (908) 293-3934.",
  );
});

test("no text carries opt-out or sign-off wording, or the messaging number", () => {
  const awkward = [
    base,
    { ...base, service: "Not sure — recommend something", vehicle: null },
    {
      ...base,
      name: "  Maximiliana   Wolfeschlegel-Hartenstein ",
      service: "VIP Detail (Top Tier)",
    },
    { ...base, name: "", service: null },
  ];
  // The two job texts (ready, review) have their own wording and tests in owner-jobs.
  const booking = MESSAGE_KINDS.filter((k): k is BookingKind => k !== "ready" && k !== "review");
  for (const kind of booking)
    for (const p of awkward) {
      const body = customerMessage(kind, { ...p, length: { kind: "fullDay" } });
      expect({ kind, problem: bodyProblem(body) }).toEqual({ kind, problem: null });
      expect(body).toContain("(908) 293-3934");
      expect(body.replace(/\D/g, "")).not.toContain("9083410202");
      expect(body).not.toMatch(/stop|opt.?out|unsubscribe|reply|thanks,|regards/i);
      // Plain keyboard characters only, so it stays a short ordinary text.
      expect(body).toMatch(/^[\x20-\x7E]+$/);
      expect(body.length).toBeLessThanOrEqual(230);
    }
});

test("an unnamed service never produces a silly sentence", () => {
  const p = { ...base, service: "Not sure — recommend something" };
  expect(customerMessage("declined", p)).toContain("We can't take your appointment on Mon, Dec 14");
  expect(customerMessage("received", p)).toContain("We got your request: for your 2021 BMW X5,");
  expect(customerMessage("confirmed", p)).toContain("you're booked at Top Elite Auto: Mon, Dec 14");
});

test("job length is said the way a customer needs it", () => {
  expect(allowLine({ kind: "hours", hours: 1 })).toBe("Allow about 1 hour");
  expect(allowLine({ kind: "hours", hours: 2.5 })).toBe("Allow about 2.5 hours");
  expect(allowLine({ kind: "fullDay" })).toBe("Plan to leave it with us for the day");
  expect(allowLine({ kind: "twoDays" })).toBe("Plan to leave it with us for 2 days");
});

test("the body check refuses opt-out wording, the messaging number and a missing shop number", () => {
  expect(bodyProblem("Hi. Reply STOP to end. Call (908) 293-3934.")).toBe("opt-out wording");
  expect(bodyProblem("Call 908-341-0202 or (908) 293-3934.")).toBe("messaging number in body");
  expect(bodyProblem("See you tomorrow.")).toBe("shop number missing");
  expect(bodyProblem("  ")).toBe("empty");
});

// ---- Who may be texted ------------------------------------------------------

const rows = [
  { phone: "(201) 555-0100", transactional_consent: true, created_at: "2026-12-01T10:00:00Z" },
  { phone: "+1 201 555 0111", transactional_consent: false, created_at: "2026-12-01T10:00:00Z" },
  { phone: "2015550122", transactional_consent: true, created_at: "2026-11-01T10:00:00Z" },
  { phone: "201.555.0122", transactional_consent: false, created_at: "2026-12-05T10:00:00Z" },
  { phone: "2015550133", transactional_consent: null, created_at: "2026-12-05T10:00:00Z" },
];

test("only the booking-texts box counts, matched on the last ten digits, newest booking wins", () => {
  expect(hasTextConsent("+12015550100", rows)).toBe(true);
  expect(hasTextConsent("201-555-0100", rows)).toBe(true);
  expect(hasTextConsent("2015550111", rows)).toBe(false);
  // Ticked in November, booked again in December without it: no.
  expect(hasTextConsent("2015550122", rows)).toBe(false);
  expect(hasTextConsent("2015550133", rows)).toBe(false); // blank is not yes
  expect(hasTextConsent("2015559999", rows)).toBe(false); // never booked on the site
  expect(hasTextConsent("5550100", rows)).toBe(false);
  expect(hasTextConsent(null, rows)).toBe(false);
});

test("the consent read never touches the marketing box", () => {
  const src = readFileSync(join(ROOT, "src/server/messaging/consent.server.ts"), "utf8");
  expect(src).toContain("transactional_consent");
  expect(src).not.toContain("marketing");
  for (const f of ["customer-sms.server.ts", "reminders.server.ts"])
    expect(readFileSync(join(ROOT, "src/server/messaging", f), "utf8")).not.toContain("marketing");
});

test("what the app tells him before he taps", () => {
  expect(textStateFor("2015550100", false, rows, null)).toBe("off");
  expect(textStateFor("2015550100", true, rows, null)).toBe("ready");
  expect(textStateFor("2015550111", true, rows, null)).toBe("no_consent");
  expect(textStateFor(null, true, rows, null)).toBe("no_phone");
});

// ---- The lock ---------------------------------------------------------------

test("customer texts are off unless the flag is exactly true on the real site", () => {
  for (const [flag, host] of [
    [undefined, "topeliteauto.com"],
    ["", "topeliteauto.com"],
    ["TRUE", "topeliteauto.com"],
    ["1", "topeliteauto.com"],
    ["true ", "topeliteauto.com"],
    ["true", "id-preview--abc.lovable.app"],
    ["true", "top-elite-auto.lovable.app"],
    ["true", "localhost"],
    ["true", "topeliteauto.com.evil.com"],
    ["true", "eviltopeliteauto.com"],
    ["true", null],
    ["true", ""],
  ] as const)
    expect({ flag, host, on: customerTextsEnabled(flag, host) }).toEqual({ flag, host, on: false });
  for (const host of ["topeliteauto.com", "www.topeliteauto.com", "TopEliteAuto.com:443"])
    expect(customerTextsEnabled("true", host)).toBe(true);
});

function fakeStore(over: Partial<TextStore> = {}) {
  const log: string[] = [];
  const claims: Record<string, unknown>[] = [];
  const finishes: Record<string, unknown>[] = [];
  const seen = new Map<string, string>();
  const store: TextStore = {
    consentRows: async () => {
      log.push("consent");
      return rows;
    },
    claim: async (row) => {
      log.push("claim");
      const key = String(row["dedupe_key"]);
      const prior = seen.get(key);
      if (prior) return prior === "sent" ? "taken_sent" : "taken";
      seen.set(key, "sending");
      claims.push(row);
      return "claimed";
    },
    finish: async (key, patch) => {
      log.push("finish");
      seen.set(key, String(patch["status"]));
      finishes.push(patch);
    },
    ...over,
  };
  return { store, log, claims, finishes };
}

function fakeFetch(respond: () => Promise<Response> | Response = () => Response.json({})) {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
    return respond();
  }) as unknown as typeof fetch;
  return sent;
}

const body = customerMessage("confirmed", { ...base, length: { kind: "hours", hours: 2 } });
const live: TextRequest = {
  kind: "confirmed",
  dedupeKey: "confirmed:appt-1:2026-12-14T15:00:00.000Z",
  contactId: "contact-jane",
  recipientName: "Jane Smith",
  recipientPhone: "(201) 555-0100",
  appointmentId: "appt-1",
  body,
  consent: "lookup",
  sentBy: "owner-1",
  flag: "true",
  host: "topeliteauto.com",
  token: "offline-placeholder",
};

test("switched off, or anywhere but the live site: no record, no consent read, no network", async () => {
  for (const patch of [
    { flag: undefined },
    { flag: "false" },
    { host: "id-preview--abc.lovable.app" },
    { host: "localhost" },
    { host: null },
  ]) {
    const sent = fakeFetch();
    const { store, log } = fakeStore();
    const out = await sendCustomerText({ ...live, ...patch }, store);
    expect(out).toEqual({ sent: false, reason: "disabled" });
    expect(sent).toHaveLength(0);
    expect(log).toEqual([]);
  }
});

test("switched on: one text, from the shop's messaging number, to the contact record, recorded first", async () => {
  const sent = fakeFetch();
  const { store, log, claims, finishes } = fakeStore();
  const out = await sendCustomerText(live, store);
  expect(out).toEqual({ sent: true, body });
  expect(log).toEqual(["consent", "claim", "finish"]);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.url).toBe("https://services.leadconnectorhq.com/conversations/messages");
  expect(sent[0]!.body).toEqual({
    type: "SMS",
    contactId: "contact-jane",
    fromNumber: "+19083410202",
    message: body,
  });
  expect(claims[0]).toMatchObject({
    kind: "confirmed",
    recipient_name: "Jane Smith",
    recipient_phone: "(201) 555-0100",
    body,
    status: "sending",
    sent_by: "owner-1",
  });
  expect(finishes[0]).toMatchObject({ status: "sent" });
});

test("the same message can never go twice", async () => {
  const sent = fakeFetch();
  const { store } = fakeStore();
  expect((await sendCustomerText(live, store)).sent).toBe(true);
  expect(await sendCustomerText(live, store)).toEqual({ sent: false, reason: "already_sent" });
  expect(sent).toHaveLength(1);
});

test("no consent, no contact, no token, a bad body or no record: nothing is sent", async () => {
  const cases: [Partial<TextRequest>, string][] = [
    [{ recipientPhone: "2015550111" }, "no_consent"],
    [{ recipientPhone: "2015559999" }, "no_consent"],
    [{ consent: false }, "no_consent"],
    [{ contactId: null }, "no_contact"],
    [{ recipientPhone: null }, "no_contact"],
    [{ token: undefined }, "not_configured"],
    [{ body: `${body} Reply STOP to opt out.` }, "bad_body"],
  ];
  for (const [patch, reason] of cases) {
    const sent = fakeFetch();
    const { store, claims } = fakeStore();
    expect(await sendCustomerText({ ...live, ...patch }, store)).toEqual({ sent: false, reason });
    expect(sent).toHaveLength(0);
    expect(claims).toHaveLength(0);
  }
  const sent = fakeFetch();
  const { store } = fakeStore({ claim: async () => "error" });
  expect(await sendCustomerText(live, store)).toEqual({ sent: false, reason: "not_recorded" });
  expect(sent).toHaveLength(0);
});

test("a failed send is tried once, recorded as failed, and never thrown", async () => {
  for (const respond of [
    () => new Response("Forbidden", { status: 403 }),
    () => {
      throw new Error("network down");
    },
    () => {
      throw new DOMException("deadline", "TimeoutError");
    },
  ]) {
    const sent = fakeFetch(respond);
    const { store, finishes } = fakeStore();
    expect(await sendCustomerText(live, store)).toEqual({ sent: false, reason: "failed" });
    expect(sent).toHaveLength(1);
    expect(finishes[0]).toMatchObject({ status: "failed" });
    // And it stays failed: a second call does not try again.
    expect(await sendCustomerText(live, store)).toEqual({ sent: false, reason: "already_tried" });
    expect(sent).toHaveLength(1);
  }
  const { store } = fakeStore({
    consentRows: async () => {
      throw new Error("database down");
    },
  });
  const sent = fakeFetch();
  expect(await sendCustomerText(live, store)).toEqual({ sent: false, reason: "failed" });
  expect(sent).toHaveLength(0);
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

test("only four files may reach the customer text module", () => {
  const importers = sourceFiles(join(ROOT, "src"))
    .filter((f) => !f.endsWith("customer-sms.server.ts"))
    .filter((f) => readFileSync(f, "utf8").includes("customer-sms.server"))
    .map((f) => f.slice(ROOT.length + 1))
    .sort();
  expect(importers).toEqual([
    "src/lib/owner/jobs.functions.ts",
    "src/lib/owner/requests.functions.ts",
    "src/routes/api/public/send-booking-email.ts",
    "src/server/messaging/reminders.server.ts",
  ]);
  // The reminder runner itself is reachable only from the scheduled run.
  const runners = sourceFiles(join(ROOT, "src"))
    .filter((f) => !f.endsWith("reminders.server.ts"))
    .filter((f) =>
      /from\s+["'][^"']*reminders\.server|import\(\s*["'][^"']*reminders\.server/.test(
        readFileSync(f, "utf8"),
      ),
    )
    .map((f) => f.slice(ROOT.length + 1));
  expect(runners).toEqual(["src/server/schedule/scheduled-run.server.ts"]);
  // And no file posts a message to a conversation except the send gate, which
  // every text now leaves through (tests/send-allowlist.test.ts).
  const posters = sourceFiles(join(ROOT, "src"))
    .filter((f) => readFileSync(f, "utf8").includes("/conversations/messages"))
    .map((f) => f.slice(ROOT.length + 1))
    .sort();
  expect(posters).toEqual(["src/server/outbound/send-gate.server.ts"]);
  const eslint = readFileSync(join(ROOT, "eslint.config.js"), "utf8");
  expect(eslint).toContain("**/customer-sms.server");
});

// ---- Decline: call or text, never silence -----------------------------------

const request: OwnerRequest = {
  id: "appt-1",
  name: "Jane Smith",
  service: "Full Detail",
  vehicle: "2021 BMW X5",
  phone: "(201) 555-0100",
  startTime: new Date(START).toISOString(),
  endTime: new Date(START + 30 * 60000).toISOString(),
  createdAt: null,
};
const actions: RequestActions = {
  confirm: async () => {},
  reschedule: async () => {},
  decline: async () => {},
};
const sheet = (kind: "confirm" | "reschedule" | "decline", r: OwnerRequest) =>
  renderToStaticMarkup(
    <RequestSheet sheet={{ kind, r }} actions={actions} offline={false} onClose={() => {}} />,
  );

test("decline shows the exact text and lets him send it only when the customer agreed to texts", () => {
  const text = customerMessage("declined", { ...base, when }).replace(/'/g, "&#x27;");
  const ready = sheet("decline", { ...request, textState: "ready" });
  expect(ready).toContain(text);
  expect(ready).toMatch(/<button class="[^"]*">Text Jane and remove the request/);
  expect(ready).toContain('href="tel:2015550100"');
  for (const [state, why] of [
    ["no_consent", "Jane didn&#x27;t tick the box for booking texts, so call instead."],
    ["off", "Texting customers is switched off, so call instead."],
    [undefined, "Texting customers is switched off, so call instead."],
  ] as const) {
    const html = sheet("decline", { ...request, ...(state ? { textState: state } : {}) });
    expect(html).toMatch(/<button disabled="" class="[^"]*">Text Jane and remove the request/);
    expect(html).toContain(why);
    // Calling is always there, and nothing removes the request before he has.
    expect(html).toContain('href="tel:2015550100"');
    expect(html).not.toContain("— remove the request");
  }
});

test("on the server, a decline text that doesn't go leaves the request where it is", () => {
  const src = readFileSync(join(ROOT, "src/lib/owner/requests.functions.ts"), "utf8");
  const handler = src.slice(src.indexOf("export const ownerDeclineRequest"));
  expect(handler).toContain('z.enum(["called", "text"])');
  const send = handler.indexOf('textCustomer(context.userId, "declined"');
  const stop = handler.indexOf("return { ok: false as const, text }");
  const remove = handler.indexOf("await declineRequest(");
  expect(send).toBeGreaterThan(-1);
  expect(stop).toBeGreaterThan(send);
  expect(remove).toBeGreaterThan(stop);
  // Confirm and Reschedule change the appointment first; the text can't undo it.
  const confirm = src.slice(src.indexOf("export const ownerConfirmRequest"));
  expect(confirm.indexOf("await confirmRequest(")).toBeLessThan(confirm.indexOf("textCustomer("));
});

test("confirm and move say exactly what the customer gets, and never that they get nothing", () => {
  const off = sheet("confirm", request);
  expect(off).toContain("No text goes to Jane Smith.");
  expect(off).toContain("Jane still gets an email from the appointments system within seconds");
  expect(off).toContain("Texting customers is switched off.");
  expect(off).toContain("Confirm appointment — emails Jane");
  const ready = sheet("confirm", { ...request, textState: "ready" });
  expect(ready).toContain("Jane gets this text when you confirm:");
  expect(ready).toContain("Confirm appointment — texts and emails Jane");
  expect(ready).toContain("Jane also gets an email from the appointments system within seconds");
  expect(ready).not.toContain("No text or email will be sent");
  const none = sheet("reschedule", { ...request, textState: "no_consent" });
  expect(none).toContain("didn&#x27;t tick the box for booking texts");
  expect(none).toContain("Move appointment — emails Jane");
  for (const html of [off, ready, none])
    expect(html).not.toMatch(/no message sent|No text or email will be sent|none<\/strong>/);
  expect(sheet("reschedule", { ...request, textState: "ready" })).toContain(
    "Move appointment — texts and emails Jane",
  );
});

test("the card says whether a tap texts the customer", () => {
  const card = (r: OwnerRequest) =>
    renderToStaticMarkup(
      <RequestCard
        r={r}
        state="later"
        now={START - 86_400_000}
        offline={false}
        onOpen={() => {}}
      />,
    );
  expect(card(request)).toContain("No text goes to Jane. They still get an email.");
  expect(card({ ...request, textState: "ready" })).toContain("Jane gets a text and an email.");
  expect(card(request)).toContain("You call them or text them first");
});

// ---- Reschedule lands where Confirm does ------------------------------------

test("reschedule confirms the appointment at the new time with the real job length", async () => {
  const puts: Record<string, unknown>[] = [];
  globalThis.fetch = mock(async (_input: string | URL | Request, init?: RequestInit) => {
    if (init?.method === "PUT") puts.push(JSON.parse(String(init.body)));
    // The read-back after the write: the calendar shows what it was last sent.
    else if (!init?.method || init.method === "GET")
      return Response.json({ appointment: puts.at(-1) ?? {} });
    return Response.json({});
  }) as unknown as typeof fetch;
  const { createCrm } = await import("../src/server/owner/crm.server");
  const { rescheduleRequest } = await import("../src/server/owner/requests.server");
  const crm = createCrm("offline-placeholder");
  const moved = await rescheduleRequest(crm, {
    id: "appt-1",
    date: "2026-12-16",
    minutes: 10 * 60,
    choice: { kind: "hours", hours: 4 },
  });
  expect(puts).toEqual([
    {
      appointmentStatus: "confirmed",
      startTime: "2026-12-16T15:00:00.000Z",
      endTime: "2026-12-16T19:00:00.000Z",
      assignedUserId: "G6ttznE3iWPWGtSzIDID",
      ignoreFreeSlotValidation: true,
      ignoreDateRange: true,
      toNotify: false,
    },
  ]);
  expect(moved.endTime).toBe("2026-12-16T19:00:00.000Z");
  // A full-day job ends at closing time on the new day, not 30 minutes in.
  const day = await rescheduleRequest(crm, {
    id: "appt-1",
    date: "2026-12-16",
    minutes: 10 * 60,
    choice: { kind: "fullDay" },
  });
  expect(day.endTime).toBe("2026-12-16T21:30:00.000Z");
  expect(puts[1]).toMatchObject({ appointmentStatus: "confirmed" });
});

test("the move sheet asks for the job length and says it confirms", () => {
  const html = sheet("reschedule", request);
  expect(html).toContain("How long is the job?");
  expect(html).toContain("Moving it also confirms it at the new time.");
  expect(html).not.toContain(">Keep ");
  // A job that already has a real length can keep it.
  const long = sheet("reschedule", {
    ...request,
    endTime: new Date(START + 4 * 3_600_000).toISOString(),
  });
  expect(long).toContain(">Keep 4h<");
});

// ---- Reminders --------------------------------------------------------------

const ev = (id: string, startTime: string, appointmentStatus = "confirmed", deleted = false) => ({
  id,
  startTime,
  appointmentStatus,
  deleted,
});

test("reminders go only for confirmed jobs, the day before and the morning of", () => {
  const events = [
    ev("tomorrow", "2026-12-15T15:00:00Z"),
    ev("today", "2026-12-14T19:00:00Z"),
    ev("unconfirmed", "2026-12-15T15:00:00Z", "new"),
    ev("cancelled", "2026-12-15T15:00:00Z", "cancelled"),
    ev("deleted", "2026-12-15T15:00:00Z", "confirmed", true),
    ev("next-week", "2026-12-21T15:00:00Z"),
    ev("already-started", "2026-12-14T13:00:00Z"),
    ev("too-soon", "2026-12-14T16:20:00Z"),
  ];
  const at = (iso: string) => remindersDue(events, Date.parse(iso)).map((d) => `${d.kind}:${d.id}`);
  // 11:00 AM Monday in New York.
  expect(at("2026-12-14T16:00:00Z").sort()).toEqual([
    "reminder_day_before:tomorrow",
    "reminder_morning:today",
  ]);
  // 6:00 AM: too early for anything.
  expect(at("2026-12-14T11:00:00Z")).toEqual([]);
  // 8:00 PM: too late for the day-before text; today's job has started.
  expect(at("2026-12-15T01:00:00Z")).toEqual([]);
  const d = remindersDue(events, Date.parse("2026-12-14T16:00:00Z"))[0]!;
  expect(reminderKey(d)).toBe(`${d.kind}:${d.id}:${new Date(d.startMs).toISOString()}`);
});

test("the reminder run reads nothing and sends nothing while texts are off", async () => {
  const sent = fakeFetch();
  for (const cfg of [
    { flag: undefined, host: "topeliteauto.com", token: "offline-placeholder" },
    { flag: "true", host: "id-preview--abc.lovable.app", token: "offline-placeholder" },
    { flag: "true", host: null, token: "offline-placeholder" },
  ])
    expect(await runReminders(cfg, START)).toEqual({ ran: false, reason: "switched off" });
  expect(sent).toHaveLength(0);
});

test("switched on, a reminder goes once to a consenting customer and never to anyone else", async () => {
  const now = Date.parse("2026-12-14T16:00:00Z");
  const posts: Record<string, unknown>[] = [];
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/calendars/events?"))
      return Response.json({
        events: [
          {
            id: "a1",
            title: "Website request — Full Detail (approx. 3 hrs) — Jane Smith",
            appointmentStatus: "confirmed",
            contactId: "c-yes",
            startTime: "2026-12-15T15:00:00Z",
            endTime: "2026-12-15T19:00:00Z",
          },
          {
            id: "a2",
            title: "Website request — Window Tint (approx. 2 hrs) — Noel Park",
            appointmentStatus: "confirmed",
            contactId: "c-no",
            startTime: "2026-12-15T16:00:00Z",
            endTime: "2026-12-15T18:00:00Z",
          },
        ],
      });
    if (url.endsWith("/contacts/c-yes"))
      return Response.json({ contact: { firstName: "Jane", phone: "+12015550100" } });
    if (url.endsWith("/contacts/c-no"))
      return Response.json({ contact: { firstName: "Noel", phone: "+12015550111" } });
    if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
    return Response.json({});
  }) as unknown as typeof fetch;
  const { store } = fakeStore();
  const cfg = { flag: "true", host: "topeliteauto.com", token: "offline-placeholder" };
  expect(await runReminders(cfg, now, store)).toEqual({
    ran: true,
    due: 2,
    sent: 1,
    // The one that did not go is written down with its reason, never dropped.
    notSent: [{ appointmentId: "a2", kind: "reminder_day_before", reason: "no_consent" }],
  });
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ contactId: "c-yes", fromNumber: "+19083410202" });
  expect(String(posts[0]!["message"])).toBe(
    "Reminder from Top Elite Auto: your Full Detail is tomorrow at 10:00 AM, 3 Dundar Road, Springfield. Need to change it? Call (908) 293-3934.",
  );
  // An hour later the job runs again: nothing new goes out.
  expect(await runReminders(cfg, now + 3_600_000, store)).toEqual({
    ran: true,
    due: 2,
    sent: 0,
    notSent: [
      { appointmentId: "a1", kind: "reminder_day_before", reason: "already_sent" },
      { appointmentId: "a2", kind: "reminder_day_before", reason: "no_consent" },
    ],
  });
  expect(posts).toHaveLength(1);
});

// ---- The record -------------------------------------------------------------

test("the sent record shows who, when, the exact text, and whether it went on its own", () => {
  const labels = { confirmed: "Booking confirmed", reminder_morning: "Reminder, morning of" };
  const row = {
    id: "1",
    kind: "confirmed",
    recipient_name: "Jane Smith",
    recipient_phone: "(201) 555-0100",
    body,
    status: "sent",
    sent_by: "owner-1",
    created_at: "2026-12-14T15:00:00Z",
    sent_at: "2026-12-14T15:00:02Z",
  };
  const items = [
    customerMessageActivity(row, labels),
    customerMessageActivity(
      { ...row, id: "2", kind: "reminder_morning", sent_by: null, status: "failed", sent_at: null },
      labels,
    ),
    customerMessageActivity({ ...row, id: "3", status: "sending", sent_at: null }, labels),
  ];
  expect(items[0]).toMatchObject({ automatic: false, outcome: "sent", sentAt: row.sent_at });
  expect(items[1]).toMatchObject({ automatic: true, outcome: "failed", sentAt: row.created_at });
  const html = renderToStaticMarkup(
    <SentView items={items} now={Date.parse("2026-12-14T16:00:00Z")} status="success" />,
  );
  expect(html).toContain("Jane Smith");
  expect(html).toContain("To (201) 555-0100");
  expect(html).toContain(body.replace(/'/g, "&#x27;"));
  expect(html).toContain("Booking confirmed · sent when you tapped");
  expect(html).toContain("Reminder, morning of · sent automatically");
  expect(html).toContain("Didn&#x27;t send. The customer did not get this.");
  expect(html).toContain("Started but never finished. It may not have arrived.");
  // Read-only: nothing on the screen sends, resends or deletes. The record
  // itself holds no control at all; the only one on the screen is the search
  // box above it, which can only narrow what is listed.
  const record = html.slice(html.indexOf('aria-label="Sent messages"'));
  expect(record.length).toBeGreaterThan(100);
  expect(record).not.toMatch(/<button|<input|<textarea/);
  const controls = html.match(/<(button|input|textarea)\b[^>]*>/g) ?? [];
  expect(controls).toHaveLength(1);
  expect(controls[0]).toContain('role="searchbox"');
});

test("the record is reachable from the account screen", () => {
  const html = renderToStaticMarkup(
    <AccountView
      email="owner@example.com"
      onHelp={() => {}}
      onInstall={() => {}}
      onSent={() => {}}
    />,
  );
  expect(html).toContain("Messages sent to customers");
});

test("the record cannot be written, changed or deleted from the app", () => {
  const sql = readFileSync(join(ROOT, "drizzle/migrations/0009_customer_messages.sql"), "utf8");
  expect(sql).toContain("GRANT SELECT ON public.customer_messages TO authenticated");
  expect(sql).not.toMatch(
    /GRANT[^;]*(INSERT|UPDATE|DELETE)[^;]*customer_messages TO authenticated/,
  );
  expect(sql).not.toMatch(/customer_messages[^;]*TO anon/);
  expect(sql.match(/CREATE POLICY/g)).toHaveLength(1);
  expect(sql).toContain("FOR SELECT TO authenticated");
});
