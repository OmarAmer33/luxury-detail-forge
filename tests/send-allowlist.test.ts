// The send allow-list (SEND_ALLOWLIST). Offline: nothing here reaches a
// provider. Three things are held:
//   1. the rule: set = only listed destinations; unset = exactly as before
//   2. a refusal is recorded, never silent
//   3. the fence: nothing can reach a message provider except through
//      src/server/outbound/send-gate.server.ts
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

mock.module("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));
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
// The sign-in side of the stand-in: who is on the owner allow-list, and what
// the sign-in service was asked to make. It sends nothing itself.
const owners = new Set<string>();
const signIn = {
  created: [] as string[],
  links: [] as { type: string; email: string; redirectTo: string | undefined }[],
  code: "482913",
  fail: false,
};
const ACTION_LINK = "https://auth.example/auth/v1/verify?token=hashed-abc&type=magiclink";
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (name: string) =>
      name === "owner_allowlist"
        ? {
            select: () => ({
              eq: (_col: string, value: string) => ({
                maybeSingle: async () => ({
                  data: owners.has(value) ? { email: value } : null,
                  error: null,
                }),
              }),
            }),
          }
        : table(),
    auth: {
      admin: {
        createUser: async (u: { email: string }) => {
          signIn.created.push(u.email);
          return {
            data: null,
            error: { message: "A user with this email address has already been registered" },
          };
        },
        generateLink: async (p: {
          type: string;
          email: string;
          options?: { redirectTo?: string };
        }) => {
          signIn.links.push({ type: p.type, email: p.email, redirectTo: p.options?.redirectTo });
          if (signIn.fail)
            return { data: { properties: null, user: null }, error: { message: "nope" } };
          return {
            data: {
              properties: {
                action_link: `${ACTION_LINK}&redirect_to=${encodeURIComponent(p.options?.redirectTo ?? "")}`,
                email_otp: signIn.code,
                hashed_token: "hashed-abc",
                redirect_to: p.options?.redirectTo ?? "",
                verification_type: "magiclink",
              },
              user: { email: p.email },
            },
            error: null,
          };
        },
      },
    },
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      return { abortSignal: async () => ({ error: null }) };
    },
  },
}));

import {
  emailAllowed,
  parseAllowlist,
  phoneAllowed,
  refusalWords,
  heldCountLine,
  type SendListStatus,
  testModeLines,
} from "../src/lib/messaging/send-allowlist";
import { bodyProblem } from "../src/lib/messaging/customer-messages";
import {
  clearEmail,
  clearSms,
  isRefused,
  postSms,
  sendEmail,
  type GateEnv,
  type RefusalRecord,
  type SmsPass,
  sendWaveEstimate,
} from "../src/server/outbound/send-gate.server";
import { sendOwnerBookingSms } from "../src/server/booking/owner-sms.server";
// eslint-disable-next-line no-restricted-imports -- the gate's own test of every send path
import { sendCustomerText } from "../src/server/messaging/customer-sms.server";
import { sendOwnerNudge } from "../src/server/nudges/owner-nudge-send.server";
// eslint-disable-next-line no-restricted-imports -- the gate's own test of every send path
import { sendReply } from "../src/server/owner/inbox-send.server";
// eslint-disable-next-line no-restricted-imports -- the gate's own test of every send path
import { sendQuote } from "../src/server/owner/quote-send.server";
import { handleQuoteRequest } from "../src/server/booking/quote-request.server";
import type { Nudge } from "../src/lib/owner/nudges";
import { sendOwnerCode } from "../src/server/owner/login.server";
import { signInEmail, spacedCode } from "../src/lib/owner/sign-in-email";

const SMS_URL = "https://services.leadconnectorhq.com/conversations/messages";
const EMAIL_URL = "https://api.resend.com/emails";
const LIVE = "topeliteauto.com";
const realFetch = globalThis.fetch;
const env = { ...process.env };

/** A provider stand-in. The contact record carries `phone`; everything else answers ok. */
function fakeProviders(phone: string | null = "+12015550100") {
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    });
    if (init?.method !== "POST" && /\/contacts\/[^/]+$/.test(url))
      return Response.json({ contact: { phone } });
    if (/\/conversations\/[^/]+$/.test(url)) return Response.json({ contactId: "contact-1" });
    if (url.endsWith("/contacts/upsert")) return Response.json({ contact: { id: "c1" } });
    return Response.json({ id: "ok" });
  }) as typeof fetch;
  return {
    calls,
    texts: () => calls.filter((c) => c.url === SMS_URL),
    emails: () => calls.filter((c) => c.url === EMAIL_URL),
    lookups: () => calls.filter((c) => c.method === "GET" && /\/contacts\/[^/]+$/.test(c.url)),
  };
}
/** The gate with its list, lookup and record all given, so nothing real is touched. */
function gate(allowlist: string | undefined, phone: string | null = "+12015550100") {
  const recorded: RefusalRecord[] = [];
  let lookups = 0;
  const e: GateEnv = {
    allowlist,
    lookup: async () => {
      lookups += 1;
      return phone;
    },
    record: async (r) => {
      recorded.push(r);
    },
  };
  return { e, recorded, lookups: () => lookups };
}

afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...env };
  rpcs.length = 0;
  owners.clear();
  signIn.created.length = 0;
  signIn.links.length = 0;
  signIn.code = "482913";
  signIn.fail = false;
});

describe("reading the list", () => {
  test("unset, empty or only commas and spaces is no list at all", () => {
    for (const raw of [undefined, null, "", "   ", " , ,, "])
      expect(parseAllowlist(raw)).toBeNull();
  });
  test("phones and emails are told apart; an entry that is neither allows nobody", () => {
    const list = parseAllowlist(" (201) 555-0100 , Omar@Example.com ,12345, ")!;
    expect([...list.phones]).toEqual(["2015550100"]);
    expect([...list.emails]).toEqual(["omar@example.com"]);
    expect(list.unreadable).toBe(1);
    // A list that is set but unreadable is still a list: it lets nothing through.
    const junk = parseAllowlist("12345")!;
    expect(phoneAllowed(junk, "12345")).toBe(false);
  });
  test("a number matches on its last ten digits, whatever the formatting", () => {
    const list = parseAllowlist("+1 (201) 555-0100")!;
    for (const n of [
      "2015550100",
      "201-555-0100",
      "(201) 555 0100",
      "+12015550100",
      "1.201.555.0100",
    ])
      expect(phoneAllowed(list, n)).toBe(true);
    for (const n of ["2015550101", "5550100", "", null, undefined])
      expect(phoneAllowed(list, n)).toBe(false);
  });
  test("an email matches trimmed and whatever its case", () => {
    const list = parseAllowlist("Shop@TopEliteAuto.com")!;
    for (const a of ["shop@topeliteauto.com", "SHOP@TOPELITEAUTO.COM", "  Shop@topeliteauto.com "])
      expect(emailAllowed(list, a)).toBe(true);
    expect(emailAllowed(list, "other@topeliteauto.com")).toBe(false);
    expect(emailAllowed(list, "")).toBe(false);
  });
});

describe("texts through the gate", () => {
  const req = { kind: "test", contactId: "contact-1", token: "t", ref: "r1" };

  test("list set, number on it: sends", async () => {
    const p = fakeProviders();
    const g = gate("201-555-0100");
    const pass = await clearSms(req, g.e);
    expect(isRefused(pass)).toBe(false);
    await postSms(pass as SmsPass, { message: "hi", fromNumber: "+19083410202", timeoutMs: 1000 });
    expect(p.texts()).toHaveLength(1);
    expect(p.texts()[0]!.body).toEqual({
      type: "SMS",
      contactId: "contact-1",
      fromNumber: "+19083410202",
      message: "hi",
    });
    expect(g.recorded).toEqual([]);
  });

  test("list set, number off it: refused before the provider, and recorded", async () => {
    const p = fakeProviders();
    const g = gate("9085550000", "+12015550100");
    const out = await clearSms(req, g.e);
    expect(out).toEqual({ refused: true, reason: "not_listed", destination: "+12015550100" });
    expect(p.calls).toHaveLength(0);
    expect(g.recorded).toEqual([
      {
        kind: "test",
        channel: "sms",
        destination: "+12015550100",
        reason: "not_listed",
        ref: "r1",
      },
    ]);
  });

  test("list unset: sends, with no lookup and no record, exactly as before", async () => {
    for (const raw of [undefined, "", "  "]) {
      const p = fakeProviders();
      const g = gate(raw);
      const pass = await clearSms(req, g.e);
      await postSms(pass as SmsPass, { message: "hi", timeoutMs: 1000 });
      expect(g.lookups()).toBe(0);
      expect(g.recorded).toEqual([]);
      expect(p.calls).toHaveLength(1);
      expect(p.calls[0]!.url).toBe(SMS_URL);
      // No fromNumber given, none sent: the reply path's body is unchanged.
      expect(p.calls[0]!.body).toEqual({ type: "SMS", contactId: "contact-1", message: "hi" });
    }
  });

  test("the list entry and the contact's number in different formats still match", async () => {
    fakeProviders();
    const g = gate("+1 (201) 555-0100", "201.555.0100");
    expect(isRefused(await clearSms(req, g.e))).toBe(false);
  });

  test("a number that can't be read is refused and recorded, never assumed", async () => {
    const p = fakeProviders();
    const none = gate("2015550100", null);
    expect(await clearSms(req, none.e)).toMatchObject({ refused: true, reason: "no_number" });
    const broken = gate("2015550100");
    broken.e.lookup = async () => {
      throw new Error("403");
    };
    expect(await clearSms(req, broken.e)).toMatchObject({ refused: true, reason: "unchecked" });
    expect(none.recorded[0]).toMatchObject({ destination: "contact contact-1" });
    expect(broken.recorded[0]).toMatchObject({ reason: "unchecked" });
    expect(p.calls).toHaveLength(0);
  });

  test("a number the caller already holds is checked as given, with no lookup at all", async () => {
    const p = fakeProviders();
    // The lookup would fail, as it does for the website form. It is never tried.
    const g = gate("+1 (201) 555-0100");
    g.e.lookup = async () => {
      throw new Error("401");
    };
    const pass = await clearSms({ ...req, knownNumber: "201.555.0100" }, g.e);
    expect(isRefused(pass)).toBe(false);
    await postSms(pass as SmsPass, { message: "hi", timeoutMs: 1000 });
    expect(p.texts()).toHaveLength(1);
    expect(p.lookups()).toEqual([]);
    expect(g.recorded).toEqual([]);

    // Known and off the list: refused for being off the list, the number itself recorded.
    expect(await clearSms({ ...req, knownNumber: "(908) 555-0000" }, g.e)).toMatchObject({
      refused: true,
      reason: "not_listed",
      destination: "(908) 555-0000",
    });
    expect(g.recorded).toEqual([
      {
        kind: "test",
        channel: "sms",
        destination: "(908) 555-0000",
        reason: "not_listed",
        ref: "r1",
      },
    ]);
    expect(p.texts()).toHaveLength(1);
  });

  test("no number handed over, or a blank one: the lookup is still used, and a failed one is still 'couldn't be looked up'", async () => {
    const p = fakeProviders();
    for (const knownNumber of [undefined, null, "", "   "]) {
      const ok = gate("2015550100", "+12015550100");
      expect(isRefused(await clearSms({ ...req, knownNumber }, ok.e))).toBe(false);
      expect(ok.lookups()).toBe(1);
      const broken = gate("2015550100");
      broken.e.lookup = async () => {
        throw new Error("401");
      };
      expect(await clearSms({ ...req, knownNumber }, broken.e)).toMatchObject({
        refused: true,
        reason: "unchecked",
      });
      expect(broken.recorded).toEqual([
        {
          kind: "test",
          channel: "sms",
          destination: "contact contact-1",
          reason: "unchecked",
          ref: "r1",
        },
      ]);
    }
    expect(p.calls).toHaveLength(0);
  });

  test("'not on the test list' and 'couldn't be looked up' stay two different records and two different sentences", async () => {
    fakeProviders();
    const g = gate("2015550100");
    g.e.lookup = async () => {
      throw new Error("401");
    };
    await clearSms({ ...req, knownNumber: "9085550000" }, g.e);
    await clearSms(req, g.e);
    expect(g.recorded.map((r) => r.reason)).toEqual(["not_listed", "unchecked"]);
    expect(g.recorded.map((r) => r.destination)).toEqual(["9085550000", "contact contact-1"]);
    const [listed, unchecked] = g.recorded.map((r) => refusalWords(r.reason));
    expect(listed).toBe("Not on the test list");
    expect(unchecked).toContain("couldn't be looked up");
    expect(unchecked).not.toBe(listed);
  });

  test("a text cannot be posted without being cleared, and a clearance works once", async () => {
    const p = fakeProviders();
    const forged: SmsPass = { contactId: "contact-1", token: "t" };
    expect(postSms(forged, { message: "hi", timeoutMs: 1000 })).rejects.toThrow("not cleared");
    const pass = (await clearSms(req, gate(undefined).e)) as SmsPass;
    await postSms(pass, { message: "hi", timeoutMs: 1000 });
    expect(postSms(pass, { message: "hi", timeoutMs: 1000 })).rejects.toThrow("not cleared");
    expect(p.texts()).toHaveLength(1);
  });
});

describe("emails through the gate", () => {
  const payload = {
    from: "Top Elite Auto <bookings@mail.topeliteauto.com>",
    to: ["topeliteauto01@gmail.com"],
    subject: "s",
    text: "t",
    html: "<p>t</p>",
  };
  const req = { kind: "test_email", apiKey: "k", payload, timeoutMs: 1000, ref: "b1" };

  test("list set, address on it in a different case: sends", async () => {
    const p = fakeProviders();
    const g = gate("TopEliteAuto01@Gmail.com");
    const res = await sendEmail(req, g.e);
    expect(isRefused(res)).toBe(false);
    expect(p.emails()).toHaveLength(1);
    expect(p.emails()[0]!.body).toEqual(payload);
    expect(g.recorded).toEqual([]);
  });

  test("list set, address off it: refused before the provider, and recorded", async () => {
    const p = fakeProviders();
    const g = gate("someone@example.com, 2015550100");
    expect(await sendEmail(req, g.e)).toEqual({
      refused: true,
      reason: "not_listed",
      destination: "topeliteauto01@gmail.com",
    });
    expect(p.calls).toHaveLength(0);
    expect(g.recorded).toEqual([
      {
        kind: "test_email",
        channel: "email",
        destination: "topeliteauto01@gmail.com",
        reason: "not_listed",
        ref: "b1",
      },
    ]);
  });

  test("list unset: sends, nothing recorded", async () => {
    const p = fakeProviders();
    const g = gate(undefined);
    expect(isRefused(await sendEmail(req, g.e))).toBe(false);
    expect(p.emails()).toHaveLength(1);
    expect(g.recorded).toEqual([]);
  });

  test("one address off the list holds the whole email back, copies included", async () => {
    const p = fakeProviders();
    const g = gate("topeliteauto01@gmail.com");
    const out = await sendEmail(
      { ...req, payload: { ...payload, cc: ["stranger@example.com"] } },
      g.e,
    );
    expect(out).toMatchObject({ refused: true, destination: "stranger@example.com" });
    expect(p.calls).toHaveLength(0);
    expect(await clearEmail({ kind: "quote", to: ["topeliteauto01@gmail.com"] }, g.e)).toEqual({
      refused: false,
    });
  });
});

// The real send paths, with the list read from the environment as it is on a
// server, and the refusal written the real way.
describe("every send path obeys the list", () => {
  const body = "Top Elite Auto: your Full Detail is booked. Questions? Call (908) 293-3934.";
  const nudge = {
    itemKey: "request:a1",
    rule: "request_waiting",
    dedupeKey: "request:a1:1",
    about: "Jane",
    body: "A request is waiting.",
    rank: 1,
    at: 0,
  } as unknown as Nudge;
  const store = () => {
    const log: string[] = [];
    return {
      log,
      s: {
        consentRows: async () => [],
        claim: async () => {
          log.push("claim");
          return "claimed" as const;
        },
        finish: async () => {
          log.push("finish");
        },
      },
    };
  };
  const text = {
    kind: "confirmed" as const,
    dedupeKey: "confirmed:a1",
    contactId: "contact-1",
    recipientName: "Jane Smith",
    recipientPhone: "(201) 555-0100",
    body,
    consent: true as const,
    flag: "true",
    host: LIVE,
    token: "t",
  };
  const quoteReq = {
    name: "Jamie Example",
    phone: "2025550100",
    email: "offline@example.com",
    vehicle: "2024 Test Truck",
    condition: "Good",
    service: "Vinyl Wrap",
    hearAbout: "",
    notes: "",
    gclid: "",
    marketingConsent: false,
    transactionalConsent: true,
  };
  const quoteDeps = (outcomes: Record<string, unknown>[]) => ({
    fetch: ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a)) as typeof fetch,
    crmToken: "offline",
    emailKey: "offline",
    newId: () => "00000000-0000-4000-8000-000000000001",
    now: () => new Date("2026-12-14T15:00:00Z"),
    save: async () => true,
    record: async (_id: string, o: Record<string, unknown>) => {
      outcomes.push(o);
      return true;
    },
  });

  test("the body used here is one the text module accepts", () =>
    expect(bodyProblem(body)).toBeNull());

  test("list set and nobody on it: every path is held back, recorded, and no provider is called", async () => {
    process.env["SEND_ALLOWLIST"] = "9085550000, tester@example.com";
    const p = fakeProviders("+12015550100");

    expect(
      await sendOwnerBookingSms(
        {
          name: "Jane",
          vehicle: "BMW",
          service: "Full Detail",
          date: "2026-12-14",
          time: "10:00 AM",
        },
        { flag: "true", host: LIVE, token: "t", contactId: "contact-shop" },
      ),
    ).toEqual({ sent: false, failure: "held back: not_listed" });

    const c = store();
    expect(await sendCustomerText(text, c.s)).toEqual({ sent: false, reason: "held_back" });
    // Nothing was written about the text: a refusal is not a try.
    expect(c.log).toEqual([]);

    const claims: unknown[] = [];
    expect(
      await sendOwnerNudge(
        nudge,
        { flag: "true", host: LIVE, token: "t", contactId: "contact-shop" },
        {
          claim: async (row) => {
            claims.push(row);
            return "claimed";
          },
          finish: async () => undefined,
        },
      ),
    ).toEqual({ sent: false, reason: "held_back" });
    expect(claims).toEqual([]);

    expect(
      await sendReply("t", {
        conversationId: "conv-1",
        message: "On my way",
        flag: "true",
        host: LIVE,
      }),
    ).toEqual({ sent: false, reason: "held_back" });

    const outcomes: Record<string, unknown>[] = [];
    const q = await handleQuoteRequest(quoteReq, quoteDeps(outcomes) as never);
    expect(q).toMatchObject({ saved: true, emailSent: false });
    expect(outcomes[0]).toMatchObject({
      email_sent: false,
      email_failure: "email held back: not_listed",
    });

    let used = 0;
    expect(
      await sendQuote({
        store: {
          consume: async () => {
            used += 1;
            return true;
          },
        } as never,
        ownerId: "o",
        token: "tok",
        lines: [],
        email: "customer@example.com",
        flag: "true",
        host: LIVE,
      }),
    ).toMatchObject({ sent: false });
    // (An empty quote is blocked before the gate; the gate's own check is in the fence below.)
    expect(used).toBe(0);

    // Not one text and not one email reached a provider.
    expect(p.texts()).toEqual([]);
    expect(p.emails()).toEqual([]);
    // Every refusal was written down, with who it was for and why.
    const noted = rpcs.filter((r) => r.fn === "note_send_refusal").map((r) => r.args);
    expect(noted.map((n) => n["p_kind"])).toEqual([
      "owner_booking_text",
      "customer_text:confirmed",
      "owner_nudge",
      "inbox_reply",
      "quote_request_shop_email",
    ]);
    for (const n of noted) expect(n["p_reason"]).toBe("not_listed");
    expect(noted[0]!["p_destination"]).toBe("+12015550100");
    expect(noted[4]!["p_destination"]).toBe("topeliteauto01@gmail.com");
  });

  test("list set and the destinations on it: every path sends, nothing is recorded", async () => {
    process.env["SEND_ALLOWLIST"] = "(201) 555-0100, TOPELITEAUTO01@gmail.com";
    const p = fakeProviders("+12015550100");
    expect(
      await sendOwnerBookingSms(
        {
          name: "Jane",
          vehicle: "BMW",
          service: "Full Detail",
          date: "2026-12-14",
          time: "10:00 AM",
        },
        { flag: "true", host: LIVE, token: "t", contactId: "contact-shop" },
      ),
    ).toEqual({ sent: true, failure: null });
    expect(await sendCustomerText(text, store().s)).toEqual({ sent: true, body });
    expect(
      await sendOwnerNudge(
        nudge,
        { flag: "true", host: LIVE, token: "t", contactId: "contact-shop" },
        { claim: async () => "claimed", finish: async () => undefined },
      ),
    ).toEqual({ sent: true });
    expect(
      await sendReply("t", {
        conversationId: "conv-1",
        message: "On my way",
        flag: "true",
        host: LIVE,
      }),
    ).toEqual({ sent: true });
    expect(await handleQuoteRequest(quoteReq, quoteDeps([]) as never)).toMatchObject({
      emailSent: true,
    });
    expect(p.texts()).toHaveLength(4);
    expect(p.emails()).toHaveLength(1);
    expect(rpcs).toEqual([]);
  });

  // The website form's access cannot read a contact. Its texts must not depend on that.
  const noContactReads = () => {
    const p = fakeProviders();
    const answer = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method !== "POST" && /\/contacts\/[^/]+$/.test(String(input))) {
        p.calls.push({ url: String(input), method: "GET", body: {} });
        return new Response("no", { status: 401 });
      }
      return answer(input, init);
    }) as typeof fetch;
    return p;
  };
  const booking = {
    name: "Jane",
    vehicle: "BMW",
    service: "Full Detail",
    date: "2026-12-14",
    time: "10:00 AM",
  };
  const shop = { flag: "true", host: LIVE, token: "t", contactId: "contact-shop" };

  test("the form's two texts, numbers known: checked against the list with no lookup, whatever the access can read", async () => {
    process.env["SEND_ALLOWLIST"] = "(201) 555-0100, 908-555-0199";
    const p = noContactReads();
    expect(await sendOwnerBookingSms(booking, { ...shop, number: "+19085550199" })).toEqual({
      sent: true,
      failure: null,
    });
    expect(await sendCustomerText({ ...text, knownNumber: "+12015550100" }, store().s)).toEqual({
      sent: true,
      body,
    });
    expect(p.texts()).toHaveLength(2);
    expect(p.lookups()).toEqual([]);
    expect(rpcs).toEqual([]);

    // The same two, numbers known but not on the list: held back for that reason.
    process.env["SEND_ALLOWLIST"] = "9085550000";
    expect(await sendOwnerBookingSms(booking, { ...shop, number: "+19085550199" })).toEqual({
      sent: false,
      failure: "held back: not_listed",
    });
    const c = store();
    expect(await sendCustomerText({ ...text, knownNumber: "+12015550100" }, c.s)).toEqual({
      sent: false,
      reason: "held_back",
    });
    expect(c.log).toEqual([]);
    expect(p.texts()).toHaveLength(2);
    expect(p.lookups()).toEqual([]);
    const noted = rpcs.filter((r) => r.fn === "note_send_refusal").map((r) => r.args);
    expect(noted.map((n) => [n["p_kind"], n["p_destination"], n["p_reason"]])).toEqual([
      ["owner_booking_text", "+19085550199", "not_listed"],
      ["customer_text:confirmed", "+12015550100", "not_listed"],
    ]);
  });

  test("the same texts with no number handed over and a lookup that is refused: held back as 'couldn't be looked up'", async () => {
    process.env["SEND_ALLOWLIST"] = "(201) 555-0100, 908-555-0199";
    const p = noContactReads();
    expect(await sendOwnerBookingSms(booking, shop)).toEqual({
      sent: false,
      failure: "held back: unchecked",
    });
    expect(await sendCustomerText(text, store().s)).toEqual({ sent: false, reason: "held_back" });
    expect(p.texts()).toEqual([]);
    expect(p.lookups()).toHaveLength(2);
    const noted = rpcs.filter((r) => r.fn === "note_send_refusal").map((r) => r.args);
    expect(noted.map((n) => [n["p_destination"], n["p_reason"]])).toEqual([
      ["contact contact-shop", "unchecked"],
      ["contact contact-1", "unchecked"],
    ]);
  });

  test("list unset: every path sends as before, with no extra lookup and nothing recorded", async () => {
    delete process.env["SEND_ALLOWLIST"];
    const p = fakeProviders();
    await sendOwnerBookingSms(
      {
        name: "Jane",
        vehicle: "BMW",
        service: "Full Detail",
        date: "2026-12-14",
        time: "10:00 AM",
      },
      { flag: "true", host: LIVE, token: "t", contactId: "contact-shop" },
    );
    await sendCustomerText(text, store().s);
    await sendOwnerNudge(
      nudge,
      { flag: "true", host: LIVE, token: "t", contactId: "contact-shop" },
      { claim: async () => "claimed", finish: async () => undefined },
    );
    await sendReply("t", {
      conversationId: "conv-1",
      message: "On my way",
      flag: "true",
      host: LIVE,
    });
    await handleQuoteRequest(quoteReq, quoteDeps([]) as never);
    expect(p.texts()).toHaveLength(4);
    expect(p.emails()).toHaveLength(1);
    expect(p.lookups()).toEqual([]);
    expect(rpcs).toEqual([]);
  });
});

// The owner must be able to get into his own app whatever the test list says.
describe("the sign-in email", () => {
  const OWNER = "derrick@example.com";
  const quiet = () => {
    const lines: string[] = [];
    const real = console.error;
    console.error = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
    return { lines, restore: () => void (console.error = real) };
  };

  test("the test list is on and the owner is not on it: the email still goes, with the code and no link, and nothing is recorded as held", async () => {
    process.env["SEND_ALLOWLIST"] = "9085550000, tester@example.com";
    process.env["RESEND_API_KEY"] = "offline-key";
    owners.add(OWNER);
    const p = fakeProviders();
    const log = quiet();
    await sendOwnerCode(OWNER);
    log.restore();

    expect(signIn.created).toEqual([OWNER]);
    expect(signIn.links).toEqual([{ type: "magiclink", email: OWNER, redirectTo: undefined }]);
    expect(p.emails()).toHaveLength(1);
    const sent = p.emails()[0]!.body;
    expect(sent["from"]).toBe("Top Elite Auto Shop App <signin@mail.topeliteauto.com>");
    expect(sent["to"]).toEqual([OWNER]);
    expect(Object.keys(sent).sort()).toEqual(["from", "html", "subject", "text", "to"]);
    // One way in: the code. The link the sign-in service made is dropped, so
    // the message carries no address of any kind and nothing to tap.
    expect(String(sent["text"])).toContain("482913");
    expect(String(sent["html"])).toContain("482 913");
    expect(`${String(sent["text"])} ${String(sent["html"])}`).not.toMatch(
      /https?:|href|<a\b|hashed-abc|\blink\b/i,
    );
    expect(String(sent["subject"])).not.toContain("482913");
    // Not a refusal, and neither the code nor the link was logged.
    expect(rpcs).toEqual([]);
    expect(log.lines.join("\n")).not.toMatch(/482913|hashed-abc/);
    // The same list still holds every other email back.
    expect(
      isRefused(await clearEmail({ kind: "test_email", to: [OWNER] }, { record: async () => {} })),
    ).toBe(true);
  });

  test("an address that is not on the owner list gets nothing at all: no account, no code, no email", async () => {
    process.env["RESEND_API_KEY"] = "offline-key";
    owners.add(OWNER);
    for (const list of [undefined, "stranger@example.com"]) {
      if (list) process.env["SEND_ALLOWLIST"] = list;
      const p = fakeProviders();
      await sendOwnerCode("stranger@example.com");
      expect(p.calls).toEqual([]);
    }
    expect(signIn.created).toEqual([]);
    expect(signIn.links).toEqual([]);
  });

  test("a code that could not be made, a refused email or a missing key: no throw, nothing leaked, so the reply stays the same", async () => {
    process.env["RESEND_API_KEY"] = "offline-key";
    owners.add(OWNER);
    const log = quiet();
    signIn.fail = true;
    const p = fakeProviders();
    await sendOwnerCode(OWNER);
    expect(p.emails()).toEqual([]);

    signIn.fail = false;
    globalThis.fetch = (async () => new Response("domain not verified", { status: 403 })) as never;
    await sendOwnerCode(OWNER);
    globalThis.fetch = (async () => {
      throw new Error(`timeout sending 482913`);
    }) as never;
    await sendOwnerCode(OWNER);

    delete process.env["RESEND_API_KEY"];
    const none = fakeProviders();
    await sendOwnerCode(OWNER);
    expect(none.emails()).toEqual([]);
    log.restore();
    expect(log.lines.some((l) => l.includes("403"))).toBe(true);
    expect(log.lines.join("\n")).not.toMatch(/482913|hashed-abc/);
  });

  test("an accepted email says so in the logs with the email service's status, and never the code or the link", async () => {
    delete process.env["SEND_ALLOWLIST"];
    process.env["RESEND_API_KEY"] = "offline-key";
    owners.add(OWNER);
    const p = fakeProviders();
    const lines: string[] = [];
    const real = console.log;
    console.log = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
    try {
      await sendOwnerCode(OWNER);
    } finally {
      console.log = real;
    }
    expect(p.emails()).toHaveLength(1);
    const said = lines.filter((l) => l.includes("[owner][login]"));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/accepted by the email service: status 200 code length 6$/);
    expect(lines.join("\n")).not.toMatch(/482913|hashed-abc/);
  });

  test("the words: the code and no link, who asked, and what to do if it wasn't them", () => {
    const m = signInEmail({ code: "482913" });
    expect(m.text).toContain("\n482913\n");
    expect(`${m.subject} ${m.text} ${m.html}`).not.toMatch(/https?:|href|<a\b|\blink\b|either/i);
    expect(m.text).toContain("requested for the Top Elite Auto shop app");
    expect(m.text).toContain("If it wasn't you, ignore this email");
    expect(spacedCode("482913")).toBe("482 913");
    // The sign-in service makes eight digits today: none may be dropped or left unreadable.
    expect(spacedCode("48291377")).toBe("4829 1377");
    expect(spacedCode("4829137")).toBe("4829137");
    const eight = signInEmail({ code: "48291377" });
    expect(eight.text).toContain("\n48291377\n");
    expect(eight.html).toContain(">4829 1377<");
    expect(`${eight.text} ${eight.html}`).not.toMatch(/6-digit|six/i);
    for (const w of [
      "leveraged",
      "spearheaded",
      "utilized",
      "synergy",
      "passionate",
      "results-driven",
      "thought leader",
    ])
      expect(`${m.subject} ${m.text} ${m.html}`.toLowerCase()).not.toContain(w);
  });
});

describe("what the shop app says", () => {
  const refusal = {
    id: "1",
    kind: "inbox_reply",
    channel: "sms" as const,
    destination: "+12015550100",
    reason: "not_listed",
    firstAt: "",
    lastAt: "",
    times: 1,
  };
  const st = (over: Partial<SendListStatus>): SendListStatus => ({
    on: true,
    phones: 1,
    emails: 1,
    unreadable: 0,
    refusals: [],
    ...over,
  });
  test("off with nothing held back: nothing is said", () => {
    expect(testModeLines(st({ on: false, phones: 0, emails: 0 }))).toEqual([]);
    expect(testModeLines(undefined)).toEqual([]);
    expect(heldCountLine(st({ on: false }))).toBeNull();
  });
  test("on: said in his words, never as an alarm and never in ours", () => {
    const words = testModeLines(st({})).join(" ");
    expect(words).toContain(
      "Test mode is on. No real customer gets a text or a quote from this app yet.",
    );
    expect(words).not.toMatch(/approved|allow-?list|Test list is on|warning|error|fault|broken/i);
    expect(heldCountLine(st({ refusals: [refusal] }))).toBe(
      "1 message was held back in the last 14 days.",
    );
    expect(testModeLines(st({ phones: 0, emails: 0, unreadable: 2 })).join(" ")).toContain(
      "no text or quote can go out",
    );
  });
  test("while it is on, no line says anything reaches a customer", () => {
    for (const s of [st({}), st({ refusals: [refusal] }), st({ phones: 0, emails: 0 })])
      expect(testModeLines(s).join(" ")).not.toMatch(/reach(es)? (a |your )?customers?\b/);
  });
  test("off again but something was held back: still told", () => {
    const s = st({ on: false, phones: 0, emails: 0, refusals: [refusal, refusal] });
    expect(testModeLines(s)).toEqual(["Test mode is off now."]);
    expect(heldCountLine(s)).toBe("2 messages were held back in the last 14 days.");
  });
});

// The fence. A send path added later that talks to a provider itself fails
// here (and in ESLint) instead of quietly reaching a customer.
describe("nothing reaches a message provider except through the gate", () => {
  const ROOT = join(import.meta.dir, "..");
  const GATE = "src/server/outbound/send-gate.server.ts";
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|js|mjs)$/.test(name)) files.push(path);
    }
  };
  walk(join(ROOT, "src"));
  walk(join(ROOT, "public"));
  const rel = (f: string) => f.slice(ROOT.length + 1);
  const holding = (re: RegExp) =>
    files
      .filter((f) => re.test(readFileSync(f, "utf8")))
      .map(rel)
      .sort();

  test("the text and email provider addresses appear in the gate and nowhere else", () => {
    expect(holding(/conversations\/messages/)).toEqual([GATE]);
    expect(holding(/api\.resend\.com|resend\.emails|from ["']resend["']/)).toEqual([GATE]);
    // No other message provider has crept in.
    expect(holding(/twilio|sendgrid|mailgun|postmark|api\.mailchannels|smtp:\/\//i)).toEqual([]);
  });

  test("Wave's own send mutations are named in the gate and nowhere else, and only the quote one is used", () => {
    expect(holding(/\b(estimate|invoice)Send\b/)).toEqual([GATE]);
    const gate = readFileSync(join(ROOT, GATE), "utf8");
    expect(gate).not.toMatch(/invoiceSend|ReceiptSend|AcceptanceCustomerEmail/);
    // Wave emails a quote only after the same list check as every other email.
    const fn = gate.slice(
      gate.indexOf("export async function sendWaveEstimate"),
      gate.indexOf("The shop app's sign-in email"),
    );
    expect(fn.indexOf("clearEmail(")).toBeGreaterThan(-1);
    expect(fn.indexOf("if (cleared.refused) return cleared;")).toBeLessThan(fn.indexOf("WAVE_URL"));
    expect(holding(/sendWaveEstimate/)).toEqual([GATE, "src/server/owner/quote-send.server.ts"]);
  });

  test("a quote to an address off the list is refused before Wave is called at all", async () => {
    let calls = 0;
    const out = await sendWaveEstimate(
      {
        kind: "quote",
        estimateId: "e1",
        to: "stranger@example.com",
        lovableKey: "k",
        connectionKey: "c",
        timeoutMs: 1000,
        fetch: (async () => {
          calls++;
          return new Response("{}");
        }) as unknown as typeof fetch,
      },
      { allowlist: "owner@example.com", record: async () => {} },
    );
    expect(out).toMatchObject({ refused: true, reason: "not_listed" });
    expect(calls).toBe(0);
    const ok = await sendWaveEstimate(
      {
        kind: "quote",
        estimateId: "e1",
        to: "Owner@Example.com",
        lovableKey: "k",
        connectionKey: "c",
        timeoutMs: 1000,
        fetch: (async (_url: unknown, init?: RequestInit) => {
          calls++;
          expect(JSON.parse(String(init?.body)).variables.input).toEqual({
            estimateId: "e1",
            to: ["Owner@Example.com"],
            attachPDF: true,
          });
          return new Response("{}");
        }) as unknown as typeof fetch,
      },
      { allowlist: "owner@example.com", record: async () => {} },
    );
    expect(ok).toBeInstanceOf(Response);
    expect(calls).toBe(1);
  });

  test("exactly these files send through the gate; a new one must be added here on purpose", () => {
    const users = files
      .filter((f) => rel(f) !== GATE)
      .filter((f) => /send-gate\.server/.test(readFileSync(f, "utf8")))
      .map(rel)
      .sort();
    expect(users).toEqual([
      "src/routes/api/public/send-booking-email.ts",
      // The assistant's texts and quotes, each only after the owner's recorded yes.
      "src/server/assistant/writes.server.ts",
      "src/server/booking/owner-sms.server.ts",
      "src/server/booking/quote-request.server.ts",
      "src/server/messaging/customer-sms.server.ts",
      "src/server/nudges/owner-nudge-send.server.ts",
      "src/server/owner/inbox-send.server.ts",
      // The sign-in email: through the gate file, past the list (see below).
      "src/server/owner/login.server.ts",
      "src/server/owner/quote-send.server.ts",
    ]);
  });

  test("only these files may vouch for a number themselves; every other text is looked up", () => {
    const vouching = files
      .filter((f) => rel(f) !== GATE)
      .filter((f) => /\bknownNumber\b/.test(readFileSync(f, "utf8")))
      .map(rel)
      .sort();
    expect(vouching).toEqual([
      // The number the CRM saved for the contact, or what the customer typed.
      "src/routes/api/public/send-booking-email.ts",
      // The contact read again in the same run, after his yes (the question is re-checked first).
      "src/server/assistant/writes.server.ts",
      // The shop's own number, from OWNER_SMS_NUMBER.
      "src/server/booking/owner-sms.server.ts",
      // Passes on what its caller gave it.
      "src/server/messaging/customer-sms.server.ts",
      // The contact record it read a moment earlier in the same run.
      "src/server/messaging/reminders.server.ts",
    ]);
    // The shop's number comes from configuration, never from a booking.
    const booking = readFileSync(join(ROOT, "src/routes/api/public/send-booking-email.ts"), "utf8");
    expect(booking).toContain("number: process.env.OWNER_SMS_NUMBER");
    expect(booking).toContain("knownNumber: customerContactPhone ?? d.phone");
  });

  test("the quote send module checks the list before it uses up the token", () => {
    const s = readFileSync(join(ROOT, "src/server/owner/quote-send.server.ts"), "utf8");
    expect(s.indexOf("clearEmail(")).toBeGreaterThan(-1);
    expect(s.indexOf("clearEmail(")).toBeLessThan(s.indexOf("consumeSendToken("));
  });

  test("the list is read only by the gate and its read-only status file", () => {
    expect(holding(/SEND_ALLOWLIST/)).toEqual([
      "src/lib/messaging/send-allowlist.ts", // comment only: the rules are pure
      GATE,
      "src/server/outbound/send-refusals.server.ts",
    ]);
    const status = readFileSync(join(ROOT, "src/server/outbound/send-refusals.server.ts"), "utf8");
    expect(status).not.toMatch(/send-gate\.server|fetch\(/);
  });

  test("the sign-in email is the one message that skips the list: one function, one caller, and only after the owner-list check", () => {
    // It goes only to addresses on the owner allow-list. Holding it back would
    // lock the owner out of his own app.
    const BYPASS = /sendSignInEmailBypassingAllowlist/;
    const LOGIN = "src/server/owner/login.server.ts";
    expect(holding(BYPASS)).toEqual([GATE, LOGIN]);
    // The sign-in service is only asked to make the code and link, never to send.
    expect(holding(/signInWithOtp/)).toEqual([]);
    expect(holding(/\.generateLink\(/)).toEqual([LOGIN]);
    const login = readFileSync(join(ROOT, LOGIN), "utf8");
    const at = (s: string) => {
      const i = login.indexOf(s);
      expect(i).toBeGreaterThan(-1);
      return i;
    };
    expect(at('.from("owner_allowlist")')).toBeLessThan(at("if (!data) return;"));
    expect(at("if (!data) return;")).toBeLessThan(at(".createUser("));
    expect(at(".createUser(")).toBeLessThan(at(".generateLink("));
    expect(at(".generateLink(")).toBeLessThan(at("sendSignInEmailBypassingAllowlist({"));
    expect(login).not.toMatch(/\b(sendEmail|clearEmail|clearSms|postSms)\b/);

    // The bypass never reads the list, and the ordinary functions gained no way round it.
    const gate = readFileSync(join(ROOT, GATE), "utf8");
    const start = gate.indexOf("export async function sendSignInEmailBypassingAllowlist");
    const body = gate.slice(start);
    expect(body).not.toMatch(/listFrom|clearEmail|emailAllowed|GateEnv|\b(cc|bcc)\b/);
    const rest = gate.slice(0, gate.lastIndexOf("/**", start));
    expect(rest).not.toMatch(/bypass|skipList|skip_list|force/i);
    expect(rest.match(/listFrom\(env\)/g)).toHaveLength(2);
  });

  test("ESLint holds the same fence in every block that sets the rule", () => {
    const eslint = readFileSync(join(ROOT, "eslint.config.js"), "utf8");
    const blocks = eslint.match(/"no-restricted-syntax": \[[^\]]*\]/g) ?? [];
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    const without = blocks.filter((b) => !b.includes("providerSend"));
    // Only the gate's own block goes without it.
    expect(without).toHaveLength(1);
    expect(eslint).toContain('files: ["src/server/outbound/send-gate.server.ts"]');
  });
});
