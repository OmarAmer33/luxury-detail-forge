// "Does he actually know?" — what the app records about him seeing things, the
// texts it owes him, the one locked send path, and the scheduled run. Everything
// here is offline: fetch is replaced and the stores are fakes.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { appOpenedSince, attentionOf, itemKey } from "../src/lib/owner/attention";
import {
  MAX_NUDGES_PER_RUN,
  NUDGE_RULES,
  nudgeBody,
  nudgePhone,
  nudgesDue,
  waitWords,
  whenWords,
  type Nudge,
  type NudgeMessage,
  type NudgeQuote,
  type NudgeRequest,
  type NudgeState,
} from "../src/lib/owner/nudges";
import { isShopOpen, nextShopDay, shopMinutesBetween } from "../src/lib/owner/shop-hours";
import { nyInstant } from "../src/lib/owner/time";
import { missedGapMinutes, watchLine } from "../src/lib/owner/watch";
import { gapActivity, nudgeActivity } from "../src/lib/owner/activity";
import type { SentQuote } from "../src/lib/owner/quotes";
import type { Crm, CrmEvent } from "../src/server/owner/crm.server";
import { sendOwnerNudge } from "../src/server/nudges/owner-nudge-send.server";
import { acceptedToChase, runNudges, type NudgeStore } from "../src/server/nudges/nudge-run.server";
import { runScheduled, type RunLog } from "../src/server/schedule/scheduled-run.server";
import { StaticAttentionProvider } from "../src/lib/owner/use-attention";
import { RequestCard, type RequestActions } from "../src/components/owner/RequestsView";
import { TodayView } from "../src/components/owner/TodayView";
import { SentView } from "../src/components/owner/SentView";
import { makeDemoJobs, makeDemoRequests } from "../src/lib/owner/demo-fixtures";

const ROOT = resolve(import.meta.dir, "..");
// December 2026 in New York: Wed 9, Thu 10, Fri 11, Sat 12, Sun 13, Mon 14.
const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return nyInstant(date, (h ?? 0) * 60 + (m ?? 0));
};
const iso = (date: string, hhmm: string) => new Date(at(date, hhmm)).toISOString();
const WED = "2026-12-09";
const THU = "2026-12-10";
const FRI = "2026-12-11";
const SAT = "2026-12-12";
const SUN = "2026-12-13";
const MON = "2026-12-14";

// The shop started using the app long before these dates, unless a test says otherwise.
const STARTED = Date.parse("2026-01-01T12:00:00Z");
const nothing: NudgeState = { opened: new Set(), appOpenedAt: null, sent: [], startedAt: STARTED };
const ben: NudgeRequest = {
  id: "appt-ben",
  name: "Ben Allan",
  service: "Full Detail",
  phone: "+12015550142",
  startTime: iso(THU, "10:00"),
  createdAt: iso("2026-12-07", "14:00"),
};
const due = (
  now: number,
  over: Partial<{
    requests: NudgeRequest[];
    messages: NudgeMessage[];
    quotes: NudgeQuote[];
    state: Partial<NudgeState>;
  }> = {},
) =>
  nudgesDue({
    now,
    requests: over.requests ?? [ben],
    messages: over.messages ?? [],
    quotes: over.quotes ?? [],
    state: { ...nothing, ...over.state },
  });
const rules = (ns: Nudge[]) => ns.map((n) => n.rule);
const sentRule = (rule: string, key = itemKey.request(ben.id)) => ({ itemKey: key, rule });

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ---- What "seen" means ------------------------------------------------------

describe("what the app records about him seeing something", () => {
  test("two states come from one fact: whether he tapped into the item", () => {
    const opened = new Set([itemKey.request("a")]);
    expect(attentionOf(itemKey.request("a"), opened)).toBe("opened");
    expect(attentionOf(itemKey.request("b"), opened)).toBe("never_opened");
  });
  test("a new message from the same customer is a new item", () => {
    const first = itemKey.message("c1", "2026-12-09T15:00:00.000Z");
    const second = itemKey.message("c1", "2026-12-09T18:00:00.000Z");
    expect(first).not.toBe(second);
    expect(attentionOf(second, new Set([first]))).toBe("never_opened");
  });
  test("whether the app has been open since something arrived", () => {
    expect(appOpenedSince(1000, null)).toBe(false);
    expect(appOpenedSince(1000, 999)).toBe(false);
    expect(appOpenedSince(1000, 1000)).toBe(true);
  });
  test('nothing is called "acknowledged", and being drawn on screen is never recorded', () => {
    for (const f of sourceFiles(join(ROOT, "src")).filter((f) => !f.includes("integrations"))) {
      const s = readFileSync(f, "utf8");
      expect(s).not.toMatch(/acknowledg/i);
      expect(s).not.toMatch(/IntersectionObserver/);
    }
    const sql = readFileSync(
      join(ROOT, "drizzle/migrations/0010_owner_attention_and_nudges.sql"),
      "utf8",
    );
    expect(sql).not.toMatch(/acknowledg|seen_at|read_at/i);
    expect(sql).not.toMatch(/TO anon/i);
  });
  test("a support login's taps are stored apart and never read as his", () => {
    const sql = readFileSync(
      join(ROOT, "drizzle/migrations/0010_owner_attention_and_nudges.sql"),
      "utf8",
    );
    expect(sql).toContain("support = (SELECT public.is_support_owner())");
    for (const f of ["src/lib/owner/use-attention.tsx", "src/server/nudges/nudge-run.server.ts"]) {
      const s = readFileSync(join(ROOT, f), "utf8");
      expect(s.match(/\.eq\("support", false\)/g)?.length).toBeGreaterThanOrEqual(
        f.endsWith(".tsx") ? 1 : 2,
      );
    }
  });
  test("the card shows which it is on a line that was already there", () => {
    const r = { ...makeDemoRequests(at(WED, "11:00"))[0]!, id: "x1" };
    const card = (opened: string[] | null) => {
      const el = (
        <RequestCard r={r} state="later" now={at(WED, "11:00")} offline={false} onOpen={() => {}} />
      );
      return renderToStaticMarkup(
        opened ? <StaticAttentionProvider opened={opened}>{el}</StaticAttentionProvider> : el,
      );
    };
    expect(card([])).toContain('data-attention="never_opened"');
    expect(card([])).toMatch(/Asked [^<]* · not opened</);
    expect(card([itemKey.request("x1")])).toContain('data-attention="opened"');
    expect(card([itemKey.request("x1")])).toMatch(/Asked [^<]* · opened</);
    // Until opens have loaded it claims nothing either way.
    expect(card(null)).not.toContain("opened");
    // Same number of elements either way: the marker adds no row.
    expect(card([]).match(/<(p|div|span|button)\b/g)?.length).toBe(
      card(null).match(/<(p|div|span|button)\b/g)?.length,
    );
  });
});

// ---- Shop hours -------------------------------------------------------------

describe("shop hours", () => {
  test("open Mon–Fri 9:30–4:30 and Sat 9:30–1:00, shut otherwise", () => {
    expect(isShopOpen(at(WED, "09:29"))).toBe(false);
    expect(isShopOpen(at(WED, "09:30"))).toBe(true);
    expect(isShopOpen(at(WED, "16:29"))).toBe(true);
    expect(isShopOpen(at(WED, "16:30"))).toBe(false);
    expect(isShopOpen(at(SAT, "12:59"))).toBe(true);
    expect(isShopOpen(at(SAT, "13:00"))).toBe(false);
    expect(isShopOpen(at(SUN, "11:00"))).toBe(false);
    expect(isShopOpen(at(WED, "23:00"))).toBe(false);
  });
  test("shop minutes skip nights, Saturday afternoon and Sunday", () => {
    expect(shopMinutesBetween(at(WED, "16:00"), at(THU, "10:00"))).toBe(60);
    expect(shopMinutesBetween(at(SAT, "12:00"), at(MON, "10:00"))).toBe(90);
    expect(shopMinutesBetween(at(FRI, "20:00"), at(SAT, "09:00"))).toBe(0);
    expect(shopMinutesBetween(at(WED, "10:00"), at(WED, "09:00"))).toBe(0);
  });
  test("the next working day skips Sunday", () => {
    expect(nextShopDay(FRI)).toBe(SAT);
    expect(nextShopDay(SAT)).toBe(MON);
    expect(nextShopDay(SUN)).toBe(MON);
  });
});

// ---- The rules --------------------------------------------------------------

describe("which texts he is owed", () => {
  test("the Ben Allan case: due tomorrow at 10, never confirmed, never opened", () => {
    const out = due(at(WED, "11:00"));
    expect(out).toHaveLength(1);
    expect(out[0]!.rule).toBe("request_day_before");
    expect(out[0]!.body).toBe(
      "Ben Allan is booked for tomorrow at 10:00 AM (Full Detail) and has not been confirmed. Confirm or decline in the shop app.",
    );
  });
  test("once he has tapped into it, nothing is sent about it again, however close it gets", () => {
    const opened = { opened: new Set([itemKey.request(ben.id)]) };
    for (const now of [at(WED, "11:00"), at(THU, "08:10"), at(THU, "09:55"), at(THU, "10:30")])
      expect(due(now, { state: opened })).toEqual([]);
  });
  test("it gets louder, and each step says more: under two hours names the time and gives the number", () => {
    const out = due(at(THU, "08:10"), { state: { sent: [sentRule("request_day_before")] } });
    expect(rules(out)).toEqual(["request_two_hours"]);
    expect(out[0]!.body).toBe(
      "Ben Allan is due at 10:00 AM, in 1 hour 50 min, and is still not confirmed. Full Detail. Call Ben: (201) 555-0142",
    );
  });
  test("never the same text twice, and never a step back down", () => {
    expect(due(at(WED, "12:00"), { state: { sent: [sentRule("request_day_before")] } })).toEqual(
      [],
    );
    expect(due(at(THU, "08:30"), { state: { sent: [sentRule("request_two_hours")] } })).toEqual([]);
    // After "job is close" went, the gentler "not opened" text never follows.
    const later = { ...ben, startTime: iso("2026-12-18", "10:00") };
    expect(due(at(WED, "15:00"), { requests: [later] }).map((n) => n.rule)).toEqual([
      "request_unseen",
    ]);
    expect(
      due(at(WED, "15:00"), {
        requests: [later],
        state: { sent: [sentRule("request_day_before")] },
      }),
    ).toEqual([]);
    // A failed text counts as said: the same step is not tried again.
    expect(due(at(WED, "13:00"), { state: { sent: [sentRule("request_day_before")] } })).toEqual(
      [],
    );
  });
  test("outside shop hours he is left alone, unless the job itself is about to start", () => {
    for (const now of [at(WED, "20:00"), at(WED, "23:00"), at(THU, "07:30")])
      expect(due(now)).toEqual([]);
    expect(rules(due(at(THU, "08:00")))).toEqual(["request_two_hours"]);
    // A Sunday job is still chased when it is under two hours away.
    const sunday = { ...ben, startTime: iso(SUN, "10:00") };
    expect(rules(due(at(SUN, "08:30"), { requests: [sunday] }))).toEqual(["request_two_hours"]);
    expect(due(at(SUN, "07:00"), { requests: [sunday] })).toEqual([]);
  });
  test("a Monday job is chased on Saturday, not on Sunday night", () => {
    const monday = { ...ben, startTime: iso(MON, "10:00") };
    const sat = due(at(SAT, "10:00"), { requests: [monday] });
    expect(rules(sat)).toEqual(["request_day_before"]);
    expect(sat[0]!.body).toContain("is booked for Mon Dec 14 at 10:00 AM");
    expect(due(at(SUN, "23:00"), { requests: [monday] })).toEqual([]);
    // On Friday, Saturday is still to come, so it is not yet "the day before".
    expect(rules(due(at(FRI, "10:00"), { requests: [monday] }))).toEqual(["request_unseen"]);
    // A job later the same day counts too.
    const sameDay = { ...ben, startTime: iso(WED, "14:00") };
    expect(due(at(WED, "10:30"), { requests: [sameDay] })[0]!.body).toContain(
      "is booked for today at 2:00 PM",
    );
  });
  test("he gets time to act on a brand-new booking before being chased about it", () => {
    const fresh = { ...ben, createdAt: iso(WED, "10:40") };
    expect(due(at(WED, "11:00"), { requests: [fresh] })).toEqual([]);
    expect(rules(due(at(WED, "11:40"), { requests: [fresh] }))).toEqual(["request_day_before"]);
    const lastMinute = { ...ben, startTime: iso(WED, "12:30"), createdAt: iso(WED, "10:50") };
    expect(due(at(WED, "11:00"), { requests: [lastMinute] })).toEqual([]);
    expect(rules(due(at(WED, "11:06"), { requests: [lastMinute] }))).toEqual(["request_two_hours"]);
  });
  test("a request nobody has opened is chased after three hours of shop time, once", () => {
    const far = { ...ben, startTime: iso("2026-12-18", "10:00"), createdAt: iso(WED, "09:30") };
    expect(due(at(WED, "12:29"), { requests: [far] })).toEqual([]);
    const out = due(at(WED, "12:30"), { requests: [far] });
    expect(rules(out)).toEqual(["request_unseen"]);
    expect(out[0]!.body).toBe(
      "Ben Allan asked for Full Detail, Fri Dec 18 at 10:00 AM. It came in 3 hours ago. The shop app hasn't been opened since. Confirm or decline in the shop app.",
    );
    // If the app has been open since, it says only what is known: nobody tapped it.
    expect(
      due(at(WED, "12:30"), { requests: [far], state: { appOpenedAt: at(WED, "11:00") } })[0]!.body,
    ).toContain("Nobody has opened it.");
    // Came in overnight: the clock starts when the shop opens.
    const overnight = { ...far, createdAt: iso("2026-12-08", "21:00") };
    expect(due(at(WED, "12:00"), { requests: [overnight] })).toEqual([]);
    expect(rules(due(at(WED, "12:30"), { requests: [overnight] }))).toEqual(["request_unseen"]);
    // Old backlog is on screen; it is not texted about.
    const old = { ...far, createdAt: iso("2026-11-30", "10:00") };
    expect(due(at(WED, "12:30"), { requests: [old] })).toEqual([]);
  });
  test("a job whose time came with no text sent gets one catch-up, then nothing", () => {
    const out = due(at(THU, "10:20"));
    expect(rules(out)).toEqual(["request_started"]);
    expect(out[0]!.body).toBe(
      "Ben Allan was booked for 10:00 AM today (Full Detail) and was never confirmed. They may be at the door. Call Ben: (201) 555-0142",
    );
    expect(due(at(THU, "10:20"), { state: { sent: [sentRule("request_two_hours")] } })).toEqual([]);
    expect(due(at(THU, "10:40"), { state: { sent: [sentRule("request_started")] } })).toEqual([]);
    expect(due(at(THU, "13:30"))).toEqual([]);
  });
  test("a customer message with no reply for an hour of shop time", () => {
    const m: NudgeMessage = {
      id: "c1",
      name: "Dana Reyes",
      preview: "Hi, is Saturday still ok for the tint?",
      lastAt: iso(WED, "16:00"),
    };
    const run = (now: number, state: Partial<NudgeState> = {}) =>
      due(now, { requests: [], messages: [m], state });
    expect(run(at(WED, "16:29"))).toEqual([]);
    expect(run(at(WED, "20:00"))).toEqual([]); // shut
    expect(run(at(THU, "09:59"))).toEqual([]);
    const out = run(at(THU, "10:00"));
    expect(rules(out)).toEqual(["message_waiting"]);
    expect(out[0]!.body).toBe(
      'Dana Reyes messaged 18 hours ago and has no reply: "Hi, is Saturday still ok for the tint?". Reply in the shop app.',
    );
    const key = itemKey.message(m.id, m.lastAt);
    expect(run(at(THU, "10:00"), { opened: new Set([key]) })).toEqual([]);
    expect(run(at(THU, "11:00"), { sent: [sentRule("message_waiting", key)] })).toEqual([]);
    // She writes again: that is a new item, even though the first was opened and chased.
    const again = { ...m, lastAt: iso(THU, "11:00") };
    expect(
      rules(
        due(at(THU, "12:00"), {
          requests: [],
          messages: [again],
          state: { opened: new Set([key]), sent: [sentRule("message_waiting", key)] },
        }),
      ),
    ).toEqual(["message_waiting"]);
    // Days-old messages are backlog.
    expect(run(at(MON, "10:00"))).toEqual([]);
  });
  test("an accepted quote with no booking after a day", () => {
    const q: NudgeQuote = {
      id: "est-1",
      name: "Luis Ortega",
      service: "PPF (full body)",
      phone: "9085550177",
      totalCents: 586438,
      acceptedAt: iso(WED, "10:00"),
    };
    const run = (now: number, state: Partial<NudgeState> = {}) =>
      due(now, { requests: [], quotes: [q], state });
    expect(run(at(THU, "09:45"))).toEqual([]);
    const out = run(at(THU, "10:30"));
    expect(rules(out)).toEqual(["accepted_unbooked"]);
    expect(out[0]!.body).toBe(
      "Luis Ortega accepted the $5,864.38 quote 24 hours ago (PPF (full body)). No booking found for them yet. Call Luis: (908) 555-0177",
    );
    expect(run(at(THU, "20:00"))).toEqual([]); // shut
    expect(run(at(THU, "10:30"), { opened: new Set([itemKey.accepted("est-1")]) })).toEqual([]);
    expect(
      run(at(FRI, "10:30"), { sent: [sentRule("accepted_unbooked", itemKey.accepted("est-1"))] }),
    ).toEqual([]);
    expect(run(at("2026-12-18", "10:30"))).toEqual([]); // over a week: backlog
  });
  test("the most urgent goes first", () => {
    const soon = { ...ben, id: "soon", startTime: iso(WED, "12:00") };
    const far = { ...ben, id: "far", startTime: iso("2026-12-18", "10:00") };
    const m = { id: "c1", name: "Dana", preview: "hi", lastAt: iso(WED, "09:30") };
    const out = due(at(WED, "11:00"), { requests: [far, ben, soon], messages: [m] });
    expect(out.map((n) => `${n.rule}:${n.about}`)).toEqual([
      "request_two_hours:Ben Allan",
      "request_day_before:Ben Allan",
      "message_waiting:Dana",
      "request_unseen:Ben Allan",
    ]);
  });
});

describe("the words", () => {
  test("small helpers", () => {
    expect(nudgePhone("+1 (201) 555-0142")).toBe("(201) 555-0142");
    expect(nudgePhone("555")).toBeNull();
    expect(nudgePhone(null)).toBeNull();
    expect(whenWords(at(WED, "14:00"), at(WED, "10:00"))).toBe("today at 2:00 PM");
    expect(whenWords(at(THU, "10:00"), at(WED, "23:30"))).toBe("tomorrow at 10:00 AM");
    expect(whenWords(at(MON, "09:30"), at(WED, "10:00"))).toBe("Mon Dec 14 at 9:30 AM");
    expect(waitWords(40 * 60000)).toBe("40 min");
    expect(waitWords(80 * 60000)).toBe("1 hour 20 min");
    expect(waitWords(5 * 3600000)).toBe("5 hours");
    expect(waitWords(50 * 3600000)).toBe("2 days");
  });
  test("with no phone on file it says so instead of leaving a blank", () => {
    expect(nudgeBody.request_two_hours({ ...ben, phone: null }, at(THU, "08:30"))).toContain(
      "No phone number on file. Open the shop app.",
    );
  });
  test("every text is plain, short, and carries no sign-off, opt-out, messaging number or vendor name", () => {
    const long = {
      ...ben,
      name: "Maximiliana Wolfeschlegel-Hartenstein-Vanderbilt-Montgomery",
      service: "Full Detail + Ceramic Coating + Paint Protection Film + Window Tint + Wrap",
    };
    const now = at(WED, "11:00");
    const bodies = [
      nudgeBody.request_unseen(long, now, false),
      nudgeBody.request_day_before(long, now),
      nudgeBody.request_two_hours({ ...long, startTime: iso(WED, "12:30") }, now),
      nudgeBody.request_started({ ...long, startTime: iso(WED, "10:30") }),
      nudgeBody.message_waiting(
        { id: "c", name: long.name, preview: "x".repeat(500), lastAt: iso(WED, "09:00") },
        now,
      ),
      nudgeBody.accepted_unbooked(
        {
          id: "q",
          name: long.name,
          service: long.service,
          phone: ben.phone,
          totalCents: 1234567,
          acceptedAt: iso("2026-12-07", "10:00"),
        },
        now,
      ),
    ];
    expect(bodies).toHaveLength(NUDGE_RULES.length);
    for (const b of bodies) {
      expect(b.length).toBeLessThanOrEqual(230);
      expect(b).toMatch(/^[\x20-\x7E]+$/); // plain keyboard characters only
      expect(b).not.toMatch(/stop|unsubscribe|opt.?out|reply .* to|thanks|regards/i);
      expect(b).not.toMatch(/341.?0202/);
      expect(b).not.toMatch(/gohighlevel|highlevel|leadconnector|lovable|wave|diary/i);
      expect(b).not.toContain("undefined");
    }
  });
});

// ---- The one send path ------------------------------------------------------

const LIVE = {
  flag: "true",
  host: "topeliteauto.com",
  token: "tok",
  contactId: "shop-contact",
} as const;
const SMS_URL = "https://services.leadconnectorhq.com/conversations/messages";

function fakeStore(state: Partial<NudgeState> = {}, over: Partial<NudgeStore> = {}) {
  const order: string[] = [];
  const rows: Record<string, unknown>[] = [];
  const patches: Record<string, unknown>[] = [];
  let stateReads = 0;
  const store: NudgeStore = {
    async state() {
      stateReads += 1;
      return { ...nothing, ...state };
    },
    async claim(row) {
      order.push("record");
      if (rows.some((r) => r["dedupe_key"] === row["dedupe_key"])) return "taken";
      rows.push(row);
      return "claimed";
    },
    async finish(_key, patch) {
      order.push("finish");
      patches.push(patch);
    },
    ...over,
  };
  return { store, order, rows, patches, reads: () => stateReads };
}

function mockSms(mode: "ok" | "reject" | "throw" = "ok") {
  const posts: Record<string, unknown>[] = [];
  const gets: string[] = [];
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === SMS_URL) {
      posts.push(JSON.parse(String(init?.body)));
      if (mode === "throw") throw new Error("network down");
      return mode === "reject"
        ? new Response("no", { status: 422 })
        : Response.json({ messageId: "m1" });
    }
    gets.push(url);
    return Response.json({});
  }) as unknown as typeof fetch;
  return { posts, gets };
}

const benNudge = () => due(at(WED, "11:00"))[0]!;

describe("the one place a text to him is sent from", () => {
  test("off, a preview, or unconfigured: nothing is recorded and nothing is sent", async () => {
    const { posts } = mockSms();
    const s = fakeStore();
    const off = [
      { ...LIVE, flag: undefined },
      { ...LIVE, flag: "TRUE" },
      { ...LIVE, host: "id-preview-1--1f172757-97e6-47a0-82b8-6b4008559e2e.lovable.app" },
      { ...LIVE, host: "top-elite-auto.lovable.app" },
      { ...LIVE, host: "localhost" },
      { ...LIVE, host: null },
    ];
    for (const cfg of off)
      expect(await sendOwnerNudge(benNudge(), cfg, s.store)).toEqual({
        sent: false,
        reason: "disabled",
      });
    expect(await sendOwnerNudge(benNudge(), { ...LIVE, token: undefined }, s.store)).toEqual({
      sent: false,
      reason: "not_configured",
    });
    expect(await sendOwnerNudge(benNudge(), { ...LIVE, contactId: undefined }, s.store)).toEqual({
      sent: false,
      reason: "not_configured",
    });
    expect(s.rows).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });
  test("it is recorded first, sent once to the shop's own contact from the shop's number, then marked sent", async () => {
    const { posts } = mockSms();
    const s = fakeStore();
    const n = benNudge();
    expect(await sendOwnerNudge(n, LIVE, s.store)).toEqual({ sent: true });
    expect(s.order).toEqual(["record", "finish"]);
    expect(posts).toEqual([
      { type: "SMS", contactId: "shop-contact", fromNumber: "+19083410202", message: n.body },
    ]);
    expect(s.rows[0]).toMatchObject({
      item_key: "request:appt-ben",
      rule: "request_day_before",
      about_name: "Ben Allan",
      body: n.body,
      status: "sending",
    });
    expect(s.patches[0]).toMatchObject({ status: "sent" });
    // The very same text again: recorded already, so it is not sent.
    expect(await sendOwnerNudge(n, LIVE, s.store)).toEqual({
      sent: false,
      reason: "already_recorded",
    });
    expect(posts).toHaveLength(1);
  });
  test("if it can't be recorded it is not sent", async () => {
    const { posts } = mockSms();
    const s = fakeStore({}, { claim: async () => "error" });
    expect(await sendOwnerNudge(benNudge(), LIVE, s.store)).toEqual({
      sent: false,
      reason: "not_recorded",
    });
    expect(posts).toHaveLength(0);
  });
  test("a refused or broken send is tried once, marked failed, and never thrown", async () => {
    for (const mode of ["reject", "throw"] as const) {
      const { posts } = mockSms(mode);
      const s = fakeStore();
      expect(await sendOwnerNudge(benNudge(), LIVE, s.store)).toEqual({
        sent: false,
        reason: "failed",
      });
      expect(posts).toHaveLength(1);
      expect(s.patches[0]).toMatchObject({ status: "failed" });
    }
  });
  test("only the run can reach it, only the scheduled run can reach that, and only the endpoint can start one", () => {
    const importers = (name: string) =>
      sourceFiles(join(ROOT, "src"))
        .filter((f) => !f.endsWith(`${name}.ts`))
        .filter((f) =>
          new RegExp(`from\\s+["'][^"']*${name}["']|import\\(\\s*["'][^"']*${name}["']`).test(
            readFileSync(f, "utf8"),
          ),
        )
        .map((f) => f.slice(ROOT.length + 1))
        .sort();
    expect(importers("owner-nudge-send\\.server")).toEqual([
      "src/server/nudges/nudge-run.server.ts",
    ]);
    expect(importers("nudge-run\\.server")).toEqual([
      "src/server/schedule/scheduled-run.server.ts",
    ]);
    expect(importers("scheduled-run\\.server")).toEqual(["src/routes/api/public/scheduled-run.ts"]);
    // Asking whether it is on cannot reach the send path.
    const sw = readFileSync(join(ROOT, "src/server/nudges/nudge-switch.server.ts"), "utf8");
    expect(sw).not.toMatch(/import |fetch\(/);
    // It can only ever go to the shop's own record: no customer contact is passed in.
    const send = readFileSync(join(ROOT, "src/server/nudges/owner-nudge-send.server.ts"), "utf8");
    expect(send.match(/contactId: cfg\.contactId/g)).toHaveLength(1);
    expect(send).not.toMatch(/customer-sms|inbox-send|quote-send/);
  });
});

// ---- The run ----------------------------------------------------------------

function fakeCrm(events: CrmEvent[], over: Partial<Crm> = {}) {
  const calls: string[] = [];
  const crm = {
    async listEvents() {
      calls.push("events");
      return events;
    },
    async getContact(id: string) {
      calls.push(`contact:${id}`);
      return { firstName: "Ben", lastName: "Allan", phone: "+12015550142" };
    },
    async vehicleFieldId() {
      return null;
    },
    async searchConversations() {
      calls.push("conversations");
      return [];
    },
    // Read only for a conversation the shop's side spoke last in.
    async listMessages() {
      return [];
    },
    ...over,
  } as unknown as Crm;
  return { crm, calls };
}
const benEvent: CrmEvent = {
  id: "appt-ben",
  title: "Website request — Full Detail (approx. 3 hrs) — Ben Allan",
  appointmentStatus: "new",
  contactId: "contact-ben",
  startTime: iso(THU, "10:00"),
  endTime: iso(THU, "10:30"),
  dateAdded: iso("2026-12-07", "14:00"),
};

describe("the run", () => {
  test("test people found only after contact enrichment never cause an owner alert", async () => {
    const { posts } = mockSms();
    const { crm } = fakeCrm(
      [{ ...benEvent, title: "Appointment", contactId: "unlisted-test-id" }],
      {
        getContact: async () => ({ firstName: "ZZ", lastName: "TEST", phone: "2014529152" }),
      },
    );
    const store = fakeStore();
    const out = await runNudges(LIVE, at(WED, "11:00"), { crm, store: store.store });
    expect(out).toMatchObject({ ran: true, due: 0, sent: 0 });
    expect(store.rows).toEqual([]);
    expect(posts).toEqual([]);
  });
  test("test Wave quotes never cause an accepted-but-unbooked owner alert", async () => {
    const { posts } = mockSms();
    const { crm } = fakeCrm([]);
    const store = fakeStore({ startedAt: at("2026-12-01", "09:30") });
    const out = await runNudges(LIVE, at(WED, "11:00"), {
      crm,
      store: store.store,
      quotes: async () => [
        {
          id: "test",
          number: "379",
          customer: "ZZ TEST - DELETE ME",
          phone: "2014529152",
          service: "Full Detail",
          email: "test@example.com",
          totalCents: 40518,
          dueDate: "2027-01-19",
          events: [{ type: "accepted", at: iso(MON, "10:00") }],
        },
      ],
    });
    expect(out).toMatchObject({ ran: true, due: 0, sent: 0, waveRead: true });
    expect(store.rows).toEqual([]);
    expect(posts).toEqual([]);
  });

  test("switched off, it returns before reading anything at all", async () => {
    const { posts, gets } = mockSms();
    const s = fakeStore();
    const { crm, calls } = fakeCrm([benEvent]);
    const quotes = mock(async () => []);
    for (const cfg of [
      { ...LIVE, flag: undefined },
      { ...LIVE, host: "id-preview-1--abc.lovable.app" },
    ])
      expect(await runNudges(cfg, at(WED, "11:00"), { crm, store: s.store, quotes })).toEqual({
        ran: false,
        reason: "switched off",
      });
    expect(await runNudges({ ...LIVE, contactId: undefined }, at(WED, "11:00"))).toEqual({
      ran: false,
      reason: "not configured",
    });
    expect([s.reads(), calls.length, quotes.mock.calls.length, posts.length, gets.length]).toEqual([
      0, 0, 0, 0, 0,
    ]);
  });
  test("the Ben Allan case, end to end: one text, to the shop, with the cost in it", async () => {
    const { posts } = mockSms();
    const s = fakeStore();
    const { crm } = fakeCrm([benEvent]);
    const out = await runNudges(LIVE, at(WED, "11:00"), { crm, store: s.store });
    expect(out).toMatchObject({ ran: true, due: 1, sent: 1, failed: 0, held: 0 });
    expect(posts).toHaveLength(1);
    expect(posts[0]!["contactId"]).toBe("shop-contact");
    expect(posts[0]!["message"]).toBe(
      "Ben Allan is booked for tomorrow at 10:00 AM (Full Detail) and has not been confirmed. Confirm or decline in the shop app.",
    );
    // Fifteen minutes later nothing has changed, so nothing more is said.
    const again = await runNudges(LIVE, at(WED, "11:15"), {
      crm,
      store: fakeStore({ sent: [sentRule("request_day_before")] }).store,
    });
    expect(again).toMatchObject({ due: 0, sent: 0 });
    expect(posts).toHaveLength(1);
  });
  test("something he has opened isn't even looked up; confirmed and deleted jobs are ignored", async () => {
    const { posts } = mockSms();
    const { crm, calls } = fakeCrm([
      benEvent,
      { ...benEvent, id: "done", appointmentStatus: "confirmed" },
      { ...benEvent, id: "gone", deleted: true },
    ]);
    const out = await runNudges(LIVE, at(WED, "11:00"), {
      crm,
      store: fakeStore({ opened: new Set([itemKey.request("appt-ben")]) }).store,
    });
    expect(out).toMatchObject({ due: 0, sent: 0 });
    expect(calls.filter((c) => c.startsWith("contact"))).toEqual([]);
    expect(posts).toHaveLength(0);
  });
  test("outside shop hours messages and quotes are not read, and a missed check still catches the job", async () => {
    const { posts } = mockSms();
    const { crm, calls } = fakeCrm([benEvent]);
    const quotes = mock(async () => []);
    expect(
      await runNudges(LIVE, at(WED, "21:00"), { crm, store: fakeStore().store, quotes }),
    ).toMatchObject({ due: 0, sent: 0, waveRead: false });
    expect(calls).not.toContain("conversations");
    expect(quotes).not.toHaveBeenCalled();
    // The checker was down all Thursday morning and comes back at 10:20.
    const back = await runNudges(LIVE, at(THU, "10:20"), { crm, store: fakeStore().store });
    expect(back).toMatchObject({ due: 1, sent: 1 });
    expect(String(posts[0]!["message"])).toContain("was never confirmed. They may be at the door.");
  });
  test("in shop hours it reads messages and, when asked, quotes; only waiting customers count", async () => {
    mockSms();
    const { crm } = fakeCrm([], {
      async searchConversations() {
        return [
          {
            id: "c-in",
            fullName: "Dana Reyes",
            lastMessageBody: "Still on for Saturday?",
            lastMessageDate: at(WED, "09:40"),
            lastMessageDirection: "inbound",
            lastMessageType: "TYPE_SMS",
          },
          {
            id: "c-out",
            fullName: "Answered Already",
            lastMessageBody: "See you then",
            lastMessageDate: at(WED, "09:40"),
            lastMessageDirection: "outbound",
            lastMessageType: "TYPE_SMS",
          },
          {
            id: "c-call",
            fullName: "A Call",
            lastMessageDate: at(WED, "09:40"),
            lastMessageDirection: "inbound",
            lastMessageType: "TYPE_CALL",
          },
        ];
      },
    } as Partial<Crm>);
    const s = fakeStore();
    const quotes = mock(async () => []);
    const out = await runNudges(LIVE, at(WED, "11:00"), { crm, store: s.store, quotes });
    expect(out).toMatchObject({ due: 1, sent: 1, waveRead: true, unread: [] });
    expect(s.rows.map((r) => r["about_name"])).toEqual(["Dana Reyes"]);
  });
  test("a source that can't be read is named, and the rest still runs", async () => {
    const { posts } = mockSms();
    const { crm } = fakeCrm([benEvent], {
      async searchConversations() {
        throw new Error("down");
      },
    } as Partial<Crm>);
    const out = await runNudges(LIVE, at(WED, "11:00"), {
      crm,
      store: fakeStore().store,
      quotes: async () => {
        throw new Error("down");
      },
    });
    expect(out).toMatchObject({ sent: 1, unread: ["messages", "quotes"], waveRead: false });
    expect(posts).toHaveLength(1);
  });
  test("if what he has opened can't be read, nothing is sent", async () => {
    const { posts } = mockSms();
    const { crm, calls } = fakeCrm([benEvent]);
    const s = fakeStore(
      {},
      {
        state: async () => {
          throw new Error("could not read");
        },
      },
    );
    await expect(runNudges(LIVE, at(WED, "11:00"), { crm, store: s.store })).rejects.toThrow();
    expect(posts).toHaveLength(0);
    expect(calls).toEqual([]);
  });
  test(`at most ${MAX_NUDGES_PER_RUN} texts leave in one run, most urgent first; the rest wait`, async () => {
    const { posts } = mockSms();
    const events = ["a", "b", "c", "d", "e"].map((id, i) => ({
      ...benEvent,
      id,
      title: `Website request — Tint — Person ${id}`,
      startTime: i === 4 ? iso(WED, "12:30") : iso(THU, `1${i}:00`),
    }));
    const { crm } = fakeCrm(events);
    const s = fakeStore();
    const out = await runNudges(LIVE, at(WED, "11:00"), { crm, store: s.store });
    expect(out).toMatchObject({ due: 5, sent: 3, held: 2 });
    expect(posts).toHaveLength(3);
    expect(s.rows.map((r) => r["about_name"])).toEqual(["Person e", "Person a", "Person b"]);
  });
  test("accepted quotes: only ones with a real acceptance time, not invoiced, and no job under that name", () => {
    const q = (id: string, customer: string, extra: Partial<SentQuote> = {}): SentQuote =>
      ({
        id,
        customer,
        service: "PPF",
        totalCents: 100000,
        dueDate: "2027-01-30",
        events: [
          { type: "written", at: iso("2026-12-01", "10:00") },
          { type: "accepted", at: iso("2026-12-08", "10:00") },
        ],
        ...extra,
      }) as SentQuote;
    const events: CrmEvent[] = [
      {
        ...benEvent,
        id: "job",
        title: "PPF — Has Job",
        appointmentStatus: "confirmed",
        startTime: iso("2026-12-16", "10:00"),
      },
    ];
    const out = acceptedToChase(
      [
        q("1", "Luis Ortega"),
        q("2", "Has Job"),
        q("3", "No Time", {
          events: [{ type: "written", at: iso("2026-12-01", "10:00") }],
          undated: ["accepted"],
        } as Partial<SentQuote>),
        q("4", "Paid Up", {
          events: [
            { type: "written", at: iso("2026-12-01", "10:00") },
            { type: "accepted", at: iso("2026-12-08", "10:00") },
            { type: "invoiced", at: iso("2026-12-08", "12:00") },
          ],
        } as Partial<SentQuote>),
        q("5", "Not Accepted", { events: [{ type: "written", at: iso("2026-12-01", "10:00") }] }),
      ],
      events,
      at(WED, "11:00"),
      STARTED,
    );
    expect(out.map((x) => x.name)).toEqual(["Luis Ortega"]);
  });
  test("a quote accepted before the shop started using the app is never chased", () => {
    const accepted = (when: string) =>
      ({
        id: "1",
        customer: "Luis Ortega",
        service: "PPF",
        totalCents: 100000,
        dueDate: "2027-01-30",
        events: [
          { type: "written", at: iso("2026-12-01", "10:00") },
          { type: "accepted", at: when },
        ],
      }) as SentQuote;
    const now = at(THU, "11:00");
    const start = at(WED, "09:00");
    expect(acceptedToChase([accepted(iso("2026-12-08", "10:00"))], [], now, start)).toEqual([]);
    expect(acceptedToChase([accepted(iso(WED, "10:00"))], [], now, start)).toHaveLength(1);
    // Not started, or the start day unreadable: nothing is chased.
    expect(acceptedToChase([accepted(iso(WED, "10:00"))], [], now, null)).toEqual([]);
  });
});

// ---- The scheduled run and a missed one -------------------------------------

function fakeLog(previousAt: number | null, lastWave: number | null = null) {
  const started: { started_at: string; gap_minutes: number | null }[] = [];
  const finished: Record<string, unknown>[] = [];
  const log: RunLog = {
    previous: async () => (previousAt === null ? null : { startedAt: previousAt }),
    lastWaveRead: async () => lastWave,
    start: async (row) => {
      started.push(row);
      return "run-1";
    },
    finish: async (_id, summary) => {
      finished.push(summary);
    },
    prune: async () => undefined,
  };
  return { log, started, finished };
}
const ENV = {
  host: "topeliteauto.com",
  token: "tok",
  customerTextsFlag: "true",
  nudgesFlag: "true",
  ownerContactId: "shop-contact",
};
const okReminders = async () => ({ ran: true as const, due: 0, sent: 0, notSent: [] });
const okNudges = async () => ({
  ran: true as const,
  due: 0,
  sent: 0,
  failed: 0,
  refused: 0,
  held: 0,
  unread: [],
  waveRead: false,
});

describe("the scheduled run", () => {
  test("every run is logged, and a late one records how long nothing was checking", async () => {
    const now = at(WED, "13:30");
    const onTime = fakeLog(now - 15 * 60000);
    const a = await runScheduled(ENV, now, {
      log: onTime.log,
      reminders: okReminders,
      nudges: okNudges,
    });
    expect(a).toMatchObject({ logged: true, missedMinutes: null });
    expect(onTime.started[0]).toEqual({
      started_at: new Date(now).toISOString(),
      gap_minutes: null,
    });
    const late = fakeLog(at(WED, "10:15"));
    const b = await runScheduled(ENV, now, {
      log: late.log,
      reminders: okReminders,
      nudges: okNudges,
    });
    expect(b.missedMinutes).toBe(195);
    expect(late.started[0]!.gap_minutes).toBe(195);
    expect(late.finished[0]).toMatchObject({ reminders: { ran: true }, nudges: { ran: true } });
    // The very first run has nothing to be late against.
    expect(
      (
        await runScheduled(ENV, now, {
          log: fakeLog(null).log,
          reminders: okReminders,
          nudges: okNudges,
        })
      ).missedMinutes,
    ).toBeNull();
    expect(missedGapMinutes(now - 40 * 60000, now)).toBeNull();
    expect(missedGapMinutes(now - 41 * 60000, now)).toBe(41);
  });
  test("one job failing never stops the other", async () => {
    const now = at(WED, "13:30");
    const nudges = mock(okNudges);
    const out = await runScheduled(ENV, now, {
      log: fakeLog(null).log,
      reminders: async () => {
        throw new Error("reminders broke");
      },
      nudges,
    });
    expect(out.reminders).toEqual({ error: true });
    expect(out.nudges).toMatchObject({ ran: true });
    const reminders = mock(okReminders);
    const other = await runScheduled(ENV, now, {
      log: fakeLog(null).log,
      reminders,
      nudges: async () => {
        throw new Error("nudges broke");
      },
    });
    expect(other.nudges).toEqual({ error: true });
    expect(reminders).toHaveBeenCalledTimes(1);
  });
  test("if the log can't be written the work still happens, and the answer says it wasn't logged", async () => {
    const reminders = mock(okReminders);
    const nudges = mock(okNudges);
    const broken: RunLog = {
      previous: async () => {
        throw new Error("db down");
      },
      lastWaveRead: async () => null,
      start: async () => null,
      finish: async () => undefined,
      prune: async () => undefined,
    };
    const out = await runScheduled(ENV, at(WED, "13:30"), { log: broken, reminders, nudges });
    expect(out.logged).toBe(false);
    expect(reminders).toHaveBeenCalledTimes(1);
    expect(nudges).toHaveBeenCalledTimes(1);
  });
  test("each job gets its own switch, and Wave is read at most about once an hour", async () => {
    const now = at(WED, "13:30");
    const seen: { cfg: unknown; deps: { quotes?: unknown } }[] = [];
    const nudges = (async (cfg: unknown, _now: unknown, deps: { quotes?: unknown } = {}) => {
      seen.push({ cfg, deps });
      return okNudges();
    }) as unknown as typeof runNudges;
    const reminders = mock(okReminders);
    await runScheduled(ENV, now, { log: fakeLog(null, null).log, reminders, nudges });
    await runScheduled(ENV, now, {
      log: fakeLog(null, now - 30 * 60000).log,
      reminders,
      nudges,
    });
    await runScheduled(ENV, now, {
      log: fakeLog(null, now - 56 * 60000).log,
      reminders,
      nudges,
    });
    expect(seen.map((s) => typeof s.deps.quotes)).toEqual(["function", "undefined", "function"]);
    expect(seen[0]!.cfg).toEqual({
      flag: "true",
      host: "topeliteauto.com",
      token: "tok",
      contactId: "shop-contact",
    });
    expect(reminders.mock.calls[0]![0]).toEqual({
      flag: "true",
      host: "topeliteauto.com",
      token: "tok",
    });
  });
});

// ---- What he sees -----------------------------------------------------------

const noop: RequestActions = {
  confirm: async () => {},
  reschedule: async () => {},
  decline: async () => {},
};

describe("when the check itself stops", () => {
  const now = at(WED, "13:30");
  const lastRunAt = new Date(now - 10 * 60000).toISOString();
  test("it says nothing while switched off or healthy", () => {
    expect(watchLine(undefined, now)).toBeNull();
    expect(watchLine({ on: false, lastRunAt: null, failed: [] }, now)).toBeNull();
    expect(watchLine({ on: true, lastRunAt, failed: [] }, now)).toBeNull();
  });
  test("it says plainly when the check has stopped, never ran, or a text to him failed", () => {
    expect(watchLine({ on: true, lastRunAt: iso(WED, "10:15"), failed: [] }, now)).toBe(
      "The app stopped checking for things you haven't seen at 10:15 AM. It won't text you until that's fixed, so look through Today yourself.",
    );
    expect(watchLine({ on: true, lastRunAt: null, failed: [] }, now)).toContain("has never run");
    expect(
      watchLine(
        { on: true, lastRunAt, failed: [{ about: "Ben Allan", at: iso(WED, "13:00") }] },
        now,
      ),
    ).toBe("A text to you about Ben Allan didn't send at 1:00 PM. Check Today yourself.");
  });
  test("Today shows the line only then", () => {
    const today = (watch?: Parameters<typeof watchLine>[0]) =>
      renderToStaticMarkup(
        <TodayView
          allOpen
          needs={makeDemoRequests(now)}
          today={makeDemoJobs(now)}
          {...(watch ? { watch } : {})}
          fetchedAt={now}
          status="success"
          offline={false}
          onRefresh={() => undefined}
        />,
      );
    expect(today()).not.toContain("data-watch-problem");
    expect(today({ on: true, lastRunAt, failed: [] })).not.toContain("data-watch-problem");
    expect(today({ on: false, lastRunAt: null, failed: [] })).not.toContain("data-watch-problem");
    const stopped = today({ on: true, lastRunAt: iso(WED, "10:15"), failed: [] });
    expect(stopped).toContain("data-watch-problem");
    expect(stopped).toContain("stopped checking");
  });
  test("the screen that asks whether it is on reads nothing while it is off", () => {
    const s = readFileSync(join(ROOT, "src/lib/owner/watch.functions.ts"), "utf8");
    expect(s.indexOf("assertOwner")).toBeLessThan(s.indexOf("ownerNudgesEnabled("));
    expect(s.indexOf("return { on: false")).toBeLessThan(s.indexOf('.from("scheduled_runs")'));
    expect(s).not.toContain("owner-nudge-send");
  });
});

describe("the sent record", () => {
  test("a text to him sits beside the customer ones, marked as his, with its exact words", () => {
    const n = benNudge();
    const item = nudgeActivity(
      {
        id: "1",
        rule: n.rule,
        about_name: n.about,
        body: n.body,
        status: "sent",
        created_at: iso(WED, "11:00"),
        sent_at: iso(WED, "11:00"),
      },
      { request_day_before: "Unconfirmed, job is close" },
    );
    const failed = { ...item, id: "nudge-2", outcome: "failed" as const };
    const gap = gapActivity(
      { id: "r1", started_at: iso(WED, "13:30"), gap_minutes: 195 },
      () => "The app wasn't checking from 10:15 AM to 1:30 PM (3h 15m).",
    )!;
    expect(
      gapActivity({ id: "r2", started_at: iso(WED, "13:30"), gap_minutes: null }, () => ""),
    ).toBeNull();
    const html = renderToStaticMarkup(
      <SentView items={[item, failed, gap]} now={at(WED, "14:00")} status="success" />,
    );
    expect(html).toContain("To you, about Ben Allan");
    expect(html).toContain("Unconfirmed, job is close · sent automatically");
    expect(html).toContain(n.body.replace(/'/g, "&#x27;"));
    expect(html).toContain("Didn&#x27;t send. You did not get this.");
    expect(html).toContain("The app wasn&#x27;t checking from 10:15 AM to 1:30 PM (3h 15m).");
    expect(html.match(/data-sent-kind="nudge"/g)).toHaveLength(2);
  });
  test("the record reads them; owners cannot write, change or remove one", () => {
    const fn = readFileSync(join(ROOT, "src/lib/owner/activity.functions.ts"), "utf8");
    expect(fn).toContain('.from("owner_nudges")');
    expect(fn).toContain('.from("scheduled_runs")');
    const sql = readFileSync(
      join(ROOT, "drizzle/migrations/0010_owner_attention_and_nudges.sql"),
      "utf8",
    );
    expect(sql).toContain("GRANT SELECT ON public.owner_nudges TO authenticated;");
    expect(sql).toContain("GRANT SELECT ON public.scheduled_runs TO authenticated;");
    expect(sql).not.toMatch(
      /GRANT [^;]*(INSERT|UPDATE|DELETE)[^;]* ON public\.(owner_nudges|scheduled_runs) TO authenticated/,
    );
    // An item open is written once and never changed.
    expect(sql).toContain("GRANT SELECT, INSERT ON public.owner_item_opens TO authenticated;");
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}
