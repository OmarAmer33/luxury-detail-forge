// Two things that must never be silent, offline:
//   1. a booking joined to an open job on the customer alone is written on the
//      job and said on the job screen, and a car-less job takes the booking's car
//   2. a text that was due and did not go leaves a record with its reason,
//      and one the test list held is never counted as a failed text
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";

// A stand-in database: every write is noted, nothing is stored.
const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
function table(): unknown {
  const p: unknown = new Proxy(() => undefined, {
    get(_t, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
      return () => p;
    },
  });
  return p;
}
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => table(),
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      return { abortSignal: async () => ({ error: null }) };
    },
  },
}));

import { joinLine, joinPatch, jobToAttach, type Job } from "../src/lib/owner/jobs";
import { toJob } from "../src/server/owner/jobs.server";
import { JobView } from "../src/components/owner/JobView";
import { DEMO_SETTINGS } from "../src/components/owner/DemoJob";
import { runReminders } from "../src/server/messaging/reminders.server";
// eslint-disable-next-line no-restricted-imports -- a type only: the store the reminder run is handed
import type { TextStore } from "../src/server/messaging/customer-sms.server";
import { runNudges, type NudgeStore } from "../src/server/nudges/nudge-run.server";
import type { Crm, CrmEvent } from "../src/server/owner/crm.server";
import type { ConsentRow } from "../src/lib/messaging/consent";

const NOW = Date.parse("2026-12-14T16:00:00Z"); // Monday 11:00 AM in the shop
const SMS_URL = "https://services.leadconnectorhq.com/conversations/messages";
const realFetch = globalThis.fetch;
const env = { ...process.env };
afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...env };
  rpcs.length = 0;
});

const job = (extra: Partial<Job> = {}): Job => ({
  id: "job-1",
  createdAt: new Date(NOW).toISOString(),
  origin: "accepted_quote",
  name: "Ben Allan",
  phone: "(908) 555-0142",
  email: "ben@example.com",
  vehicle: null,
  service: "Ceramic Coating",
  scheduledStart: null,
  appointmentId: null,
  estimateId: "est-1",
  invoiceId: null,
  status: "booked",
  readyAt: null,
  doneAt: null,
  ...extra,
});
const who = { phone: "9085550142", email: null };

describe("a booking joined to an open quote job", () => {
  test("the join still happens when the quote job names no car (the normal quote-then-date path)", () => {
    expect(jobToAttach([job()], who, "appointmentId", "2019 Honda Civic")?.id).toBe("job-1");
  });
  test("two named cars that differ still do not join", () => {
    expect(
      jobToAttach([job({ vehicle: "2021 BMW X5" })], who, "appointmentId", "2019 Honda Civic"),
    ).toBeNull();
  });
  test("a car-less job takes the booking's car, and the join is recorded as unchecked", () => {
    expect(joinPatch(job(), "appointment", " 2019 Honda Civic ", NOW)).toEqual({
      joined_at: "2026-12-14T16:00:00.000Z",
      joined_link: "appointment",
      joined_car: "unknown",
      vehicle: "2019 Honda Civic",
    });
  });
  test("a car already on the job is never overwritten", () => {
    const same = joinPatch(job({ vehicle: "2021 BMW X5" }), "appointment", "bmw x5", NOW);
    expect(same).toEqual({
      joined_at: "2026-12-14T16:00:00.000Z",
      joined_link: "appointment",
      joined_car: "same",
    });
    // A job whose car is only a colour stays as he wrote it; the join is still unchecked.
    const vague = joinPatch(job({ vehicle: "silver" }), "appointment", "2019 Honda Civic", NOW);
    expect(vague).not.toHaveProperty("vehicle");
    expect(vague.joined_car).toBe("unknown");
  });
  test("a booking with no car leaves the job car-less and still records the join", () => {
    for (const blank of [null, undefined, "", "   "]) {
      const p = joinPatch(job(), "appointment", blank, NOW);
      expect(p).not.toHaveProperty("vehicle");
      expect([p.joined_link, p.joined_car]).toEqual(["appointment", "unknown"]);
    }
  });
  test("the wording: a join is never silent, and only a compared car is called the same", () => {
    const at = "2026-12-14T16:00:00.000Z";
    expect(joinLine(job())).toBeNull();
    expect(joinLine(job({ joined: null }))).toBeNull();
    expect(joinLine(job({ joined: { at, link: "appointment", car: "unknown" } }))).toBe(
      "Joined to an open quote for this customer. Check it's the same car.",
    );
    expect(joinLine(job({ joined: { at, link: "estimate", car: "unknown" } }))).toBe(
      "Joined to this customer's open booking. Check it's the same car.",
    );
    expect(joinLine(job({ joined: { at, link: "appointment", car: "same" } }))).toBe(
      "Joined to an open quote for this customer. Both named the same car.",
    );
  });
  test("the stored note comes back on the job; anything unrecognised reads as unchecked", () => {
    const row = {
      joined_at: "2026-12-14T16:00:00+00:00",
      joined_link: "appointment",
      joined_car: "same",
    } as unknown as Parameters<typeof toJob>[0];
    expect(toJob(row).joined).toEqual({
      at: "2026-12-14T16:00:00+00:00",
      link: "appointment",
      car: "same",
    });
    expect(toJob({ ...row, joined_car: null }).joined?.car).toBe("unknown");
    expect(toJob({ ...row, joined_at: null }).joined).toBeNull();
  });
  test("the job screen says it, under the car", () => {
    const html = (j: Job) =>
      renderToStaticMarkup(
        <JobView
          job={j}
          events={[]}
          totalCents={31982}
          totalNote={null}
          settings={{ ...DEMO_SETTINGS }}
          texts={{ on: false, state: "off", reviewLink: false }}
          writesOn
          photos={[]}
          offline={false}
          actions={{
            takePayment: async () => {
              throw new Error("not used");
            },
            retry: async () => {
              throw new Error("not used");
            },
            undo: async () => ({ ok: true as const, wave: { state: "none" as const } }),
            setStatus: async () => ({ ok: true, text: null }),
            addPhoto: async () => undefined,
          }}
          onBack={() => {}}
          now={NOW}
        />,
      );
    const joined = html(
      job({
        vehicle: "2019 Honda Civic",
        appointmentId: "appt-1",
        joined: { at: new Date(NOW).toISOString(), link: "appointment", car: "unknown" },
      }),
    );
    expect(joined).toContain('data-job-joined="unknown"');
    expect(joined).toContain(
      "Joined to an open quote for this customer. Check it&#x27;s the same car.",
    );
    expect(html(job({ vehicle: "2019 Honda Civic" }))).not.toContain("data-job-joined");
  });
  test("the one place a join is written uses the note, in the same update as the link", () => {
    const src = readFileSync("src/server/owner/jobs.server.ts", "utf8");
    expect(src).toMatch(
      /\.update\(\{ \.\.\.link, \.\.\.joinPatch\(match, input\.link\.by, input\.vehicle, Date\.now\(\)\) \}\)/,
    );
    // A brand-new job is not a join and carries no note.
    const insert = src.slice(src.indexOf(".insert({"), src.indexOf("// Two taps at once"));
    expect(insert).not.toContain("joined");
  });
});

// ---- Texts that were due and did not go --------------------------------------

const TOMORROW_10 = "2026-12-15T15:00:00Z";
const event = (id: string, contactId: string | undefined, name: string) => ({
  id,
  title: `Website request — Full Detail (approx. 3 hrs) — ${name}`,
  appointmentStatus: "confirmed",
  ...(contactId ? { contactId } : {}),
  startTime: TOMORROW_10,
  endTime: "2026-12-15T19:00:00Z",
});
function providers() {
  const posts: Record<string, unknown>[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/calendars/events?"))
      return Response.json({
        events: [
          event("a-sent", "c-yes", "Jane Smith"),
          event("a-held", "c-off-list", "Omar Test"),
          event("a-noconsent", "c-no", "Noel Park"),
          event("a-nonumber", "c-blank", "Ada Blank"),
          event("a-unread", "c-broken", "Bo Broken"),
          event("a-norecord", undefined, "Walk In"),
        ],
      });
    if (url.endsWith("/contacts/c-yes"))
      return Response.json({ contact: { phone: "+12015550100" } });
    if (url.endsWith("/contacts/c-off-list"))
      return Response.json({ contact: { phone: "+12015550177" } });
    if (url.endsWith("/contacts/c-no"))
      return Response.json({ contact: { phone: "+12015550111" } });
    if (url.endsWith("/contacts/c-blank")) return Response.json({ contact: {} });
    if (url.endsWith("/contacts/c-broken")) return new Response("no", { status: 500 });
    if (url === SMS_URL) posts.push(JSON.parse(String(init?.body)));
    return Response.json({});
  }) as typeof fetch;
  return posts;
}
const consent: ConsentRow[] = [
  { phone: "2015550100", transactional_consent: true, created_at: "2026-12-01T00:00:00Z" },
  { phone: "2015550177", transactional_consent: true, created_at: "2026-12-01T00:00:00Z" },
  { phone: "2015550111", transactional_consent: false, created_at: "2026-12-01T00:00:00Z" },
];
const textStore = (): TextStore => ({
  consentRows: async () => consent,
  claim: async () => "claimed",
  finish: async () => undefined,
});
const cfg = { flag: "true", host: "topeliteauto.com", token: "offline-placeholder" };

describe("a reminder that was due and did not go", () => {
  test("every one is written down with its own reason; held back is not the same as any other", async () => {
    process.env["SEND_ALLOWLIST"] = "2015550100";
    const posts = providers();
    const out = await runReminders(cfg, NOW, textStore());
    expect(out).toEqual({
      ran: true,
      due: 6,
      sent: 1,
      notSent: [
        { appointmentId: "a-held", kind: "reminder_day_before", reason: "held_back" },
        { appointmentId: "a-noconsent", kind: "reminder_day_before", reason: "no_consent" },
        { appointmentId: "a-nonumber", kind: "reminder_day_before", reason: "no_contact" },
        { appointmentId: "a-unread", kind: "reminder_day_before", reason: "contact_unreadable" },
        { appointmentId: "a-norecord", kind: "reminder_day_before", reason: "no_contact_record" },
      ],
    });
    // Only the listed, consenting customer was texted.
    expect(posts.map((p) => p["contactId"])).toEqual(["c-yes"]);
    // The held one is also in the refusal record the Today notice reads.
    const noted = rpcs.filter((r) => r.fn === "note_send_refusal").map((r) => r.args);
    expect(noted).toHaveLength(1);
    expect(noted[0]).toMatchObject({
      p_kind: "customer_text:reminder_day_before",
      p_destination: "+12015550177",
      p_reason: "not_listed",
    });
    // The record never carries a name or a number.
    expect(JSON.stringify(out)).not.toMatch(/2015550|Jane|Omar|Noel/);
  });
  test("due minus sent always equals what was written down", async () => {
    providers();
    const out = await runReminders(cfg, NOW, textStore());
    if (!out.ran) throw new Error("should have run");
    // No list: the off-list customer is texted too.
    expect(out.sent).toBe(2);
    expect(out.notSent).toHaveLength(out.due - out.sent);
    expect(rpcs).toEqual([]);
  });
});

describe("a text to the owner that the test list held", () => {
  const benEvent: CrmEvent = {
    id: "appt-ben",
    title: "Website request — Full Detail (approx. 3 hrs) — Ben Allan",
    appointmentStatus: "new",
    contactId: "contact-ben",
    startTime: TOMORROW_10,
    endTime: "2026-12-15T15:30:00Z",
    dateAdded: "2026-12-07T19:00:00Z",
  };
  const crm = {
    listEvents: async () => [benEvent],
    getContact: async () => ({ firstName: "Ben", lastName: "Allan", phone: "+12015550142" }),
    vehicleFieldId: async () => null,
    searchConversations: async () => [],
    listMessages: async () => [],
  } as unknown as Crm;
  const store = () => {
    const claims: unknown[] = [];
    const s: NudgeStore = {
      state: async () => ({
        opened: new Set<string>(),
        appOpenedAt: null,
        sent: [],
        startedAt: Date.parse("2026-01-01T12:00:00Z"),
      }),
      claim: async (row) => {
        claims.push(row);
        return "claimed";
      },
      finish: async () => undefined,
    };
    return { s, claims };
  };
  const live = { flag: "true", host: "topeliteauto.com", token: "tok", contactId: "shop-contact" };
  const shopNumber = (phone: string) => {
    const posts: unknown[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === SMS_URL) posts.push(init?.body);
      if (url.endsWith("/contacts/shop-contact")) return Response.json({ contact: { phone } });
      return Response.json({});
    }) as typeof fetch;
    return posts;
  };

  test("it is counted as held back, not failed, and is in the refusal record; nothing is claimed", async () => {
    process.env["SEND_ALLOWLIST"] = "2015550100";
    const posts = shopNumber("+19085550000");
    const { s, claims } = store();
    const out = await runNudges(live, NOW, { crm, store: s });
    expect(out).toMatchObject({ ran: true, due: 1, sent: 0, failed: 0, refused: 1 });
    expect(posts).toEqual([]);
    // Not claimed: a refusal is not a try, so the text can still go once the list allows it.
    expect(claims).toEqual([]);
    const noted = rpcs.filter((r) => r.fn === "note_send_refusal").map((r) => r.args);
    expect(noted).toHaveLength(1);
    expect(noted[0]).toMatchObject({
      p_kind: "owner_nudge",
      p_channel: "sms",
      p_destination: "+19085550000",
      p_reason: "not_listed",
    });
  });
  test("on the list it sends, and nothing is counted as held", async () => {
    process.env["SEND_ALLOWLIST"] = "9085550000";
    const posts = shopNumber("+19085550000");
    const { s, claims } = store();
    const out = await runNudges(live, NOW, { crm, store: s });
    expect(out).toMatchObject({ ran: true, due: 1, sent: 1, failed: 0, refused: 0 });
    expect(posts).toHaveLength(1);
    expect(claims).toHaveLength(1);
    expect(rpcs).toEqual([]);
  });
});
