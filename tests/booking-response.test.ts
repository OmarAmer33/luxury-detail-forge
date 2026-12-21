import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

// All dependencies capable of side effects are replaced before the route loads.
// This suite never sends HTTP requests or writes booking rows.
let insertFailure: "error" | "throw" | null = null;
const insert = mock(async (_row: unknown) => {
  if (insertFailure === "throw") throw new Error("database unavailable");
  return { error: insertFailure === "error" ? { message: "insert rejected" } : null };
});
let updateFailure: "error" | "throw" | null = null;
const updates: { row: Record<string, unknown>; id: unknown }[] = [];
const update = mock((row: Record<string, unknown>) => ({
  eq: (_col: string, id: unknown) => ({
    abortSignal: async (_signal: AbortSignal) => {
      if (updateFailure === "throw") throw new Error("database unavailable");
      updates.push({ row, id });
      return { error: updateFailure === "error" ? { message: "update rejected" } : null };
    },
  }),
}));
// The record of customer texts: written before a text goes, updated after.
const textRecords: Record<string, unknown>[] = [];
const textUpdates: Record<string, unknown>[] = [];
let textRecordFailure = false;
const customerMessages = {
  insert: (row: Record<string, unknown>) => ({
    abortSignal: async () => {
      if (textRecordFailure) return { error: { code: "XX000", message: "record unavailable" } };
      textRecords.push(row);
      return { error: null };
    },
  }),
  update: (row: Record<string, unknown>) => ({
    eq: () => ({
      abortSignal: async () => {
        textUpdates.push(row);
        return { error: null };
      },
    }),
  }),
};
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) =>
      table === "customer_messages" ? customerMessages : { insert, update },
  },
}));
mock.module("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));

let post: (args: { request: Request }) => Promise<Response>;
let emailMode: "ok" | "reject" | "throw" | "timeout" = "ok";
let crmMode: "ok" | "reject" | "throw" | "retry" | "contact-only" = "ok";
let appointmentCalls = 0;
let smsMode: "ok" | "reject" | "throw" | "timeout" | "slow" = "ok";
const smsBodies: Record<string, unknown>[] = [];
const order: string[] = [];
const SMS_URL = "https://services.leadconnectorhq.com/conversations/messages";
const LIVE = "https://topeliteauto.com/api/public/send-booking-email";
const originalSmsFlag = process.env.OWNER_BOOKING_SMS_ENABLED;
const originalSmsContact = process.env.OWNER_SMS_CONTACT_ID;
const calls: string[] = [];
const contactBodies: { customFields: { key: string; field_value: string }[] }[] = [];
const originalFetch = globalThis.fetch;
const originalEmailKey = process.env.RESEND_API_KEY;
const originalCrmKey = process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
const logs = spyOn(console, "error").mockImplementation(() => {});
const payload = {
  name: "Jamie Example",
  phone: "2025550100",
  email: "offline@example.com",
  vehicle: "Test vehicle",
  condition: "Good",
  service: "Full Detail",
  date: "2099-11-02",
  time: "11:00 AM",
};

beforeAll(async () => {
  const module = await import("../src/routes/api/public/send-booking-email");
  post = (module.Route as unknown as { server: { handlers: { POST: typeof post } } }).server
    .handlers.POST;
});

function setup() {
  insertFailure = null;
  emailMode = "ok";
  crmMode = "ok";
  appointmentCalls = 0;
  smsMode = "ok";
  smsBodies.length = 0;
  order.length = 0;
  updateFailure = null;
  updates.length = 0;
  update.mockClear();
  delete process.env.OWNER_BOOKING_SMS_ENABLED;
  delete process.env.OWNER_SMS_CONTACT_ID;
  delete process.env.CUSTOMER_TEXTS_ENABLED;
  textRecords.length = 0;
  textUpdates.length = 0;
  textRecordFailure = false;
  calls.length = 0;
  contactBodies.length = 0;
  insert.mockClear();
  logs.mockClear();
  process.env.RESEND_API_KEY = "offline-placeholder";
  process.env.GHL_PRIVATE_INTEGRATION_TOKEN = "offline-placeholder";
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url === SMS_URL) {
      // The shop text is independent of the CRM mode and only ever follows a save.
      expect(insert).toHaveBeenCalledTimes(1);
      expect(init?.signal).toBeDefined();
      smsBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      order.push("sms-start");
      if (smsMode === "timeout") throw new DOMException("SMS deadline exceeded", "TimeoutError");
      if (smsMode === "throw") throw new Error("SMS network unavailable");
      if (smsMode === "slow") await new Promise((r) => setTimeout(r, 60));
      order.push("sms-end");
      return smsMode === "reject"
        ? new Response("Forbidden", { status: 403 })
        : Response.json({ messageId: "offline-sms" });
    }
    if (url === "https://api.resend.com/emails") {
      order.push("email");
      expect(insert).toHaveBeenCalledTimes(1);
      expect(init?.signal).toBeDefined();
      if (emailMode === "timeout")
        throw new DOMException("Email deadline exceeded", "TimeoutError");
      if (emailMode === "throw") throw new Error("Email network unavailable");
      return emailMode === "reject"
        ? Response.json({ message: "Provider unavailable" }, { status: 503 })
        : Response.json({ id: "offline-email" });
    }
    if (!url.startsWith("https://services.leadconnectorhq.com/")) {
      throw new Error(`Unexpected network attempt: ${url}`);
    }
    if (crmMode === "throw") throw new Error("CRM network unavailable");
    if (url.endsWith("/contacts/upsert")) {
      contactBodies.push(JSON.parse(String(init?.body)));
      return crmMode === "reject"
        ? new Response("Unauthorized", { status: 401 })
        : Response.json({ contact: { id: "offline-contact" } });
    }
    if (url.endsWith("/calendars/events/appointments")) {
      appointmentCalls++;
      if (crmMode === "contact-only") return new Response("Unauthorized", { status: 401 });
      if (crmMode === "retry" && appointmentCalls === 1)
        return new Response("Slot conflict", { status: 400 });
      return Response.json({ id: "offline-appointment" }, { status: 201 });
    }
    return Response.json({ success: true });
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalEmailKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalEmailKey;
  if (originalCrmKey === undefined) delete process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
  else process.env.GHL_PRIVATE_INTEGRATION_TOKEN = originalCrmKey;
  if (originalSmsFlag === undefined) delete process.env.OWNER_BOOKING_SMS_ENABLED;
  else process.env.OWNER_BOOKING_SMS_ENABLED = originalSmsFlag;
  if (originalSmsContact === undefined) delete process.env.OWNER_SMS_CONTACT_ID;
  else process.env.OWNER_SMS_CONTACT_ID = originalSmsContact;
});

function smsOn() {
  process.env.OWNER_BOOKING_SMS_ENABLED = "true";
  process.env.OWNER_SMS_CONTACT_ID = "offline-shop-contact";
}

async function run(body: unknown = payload, url = "https://offline.invalid/") {
  return post({
    request: new Request(url, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  });
}

describe("persisted booking success boundary (offline)", () => {
  for (const transactionalConsent of [true, false]) {
    for (const marketingConsent of [true, false]) {
      test(`contact consent fields: transactional=${transactionalConsent}, marketing=${marketingConsent}`, async () => {
        setup();
        const res = await run({ ...payload, transactionalConsent, marketingConsent });
        expect(res.status).toBe(200);
        expect(contactBodies).toHaveLength(1);
        expect(contactBodies[0]?.customFields).toEqual([
          { key: "vehicle", field_value: payload.vehicle },
          { key: "service_requested", field_value: payload.service },
          { key: "requested_date", field_value: "Monday, November 2" },
          { key: "requested_time", field_value: payload.time },
          { key: "transactional_consent", field_value: transactionalConsent ? "Yes" : "No" },
          { key: "marketing_consent", field_value: marketingConsent ? "Yes" : "No" },
        ]);
      });
    }
  }

  test("absent booking consent defaults to explicit No for both contact fields", async () => {
    setup();
    const res = await run();
    expect(res.status).toBe(200);
    expect(contactBodies).toHaveLength(1);
    expect(contactBodies[0]?.customFields.slice(-2)).toEqual([
      { key: "transactional_consent", field_value: "No" },
      { key: "marketing_consent", field_value: "No" },
    ]);
  });

  test("both successful providers return 200 and true flags", async () => {
    setup();
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      emailSent: true,
      crmSynced: true,
      derrickSmsSent: false,
      customerTextSent: false,
    });
  });

  for (const mode of ["reject", "throw", "timeout", "missing-key"] as const) {
    test(`email ${mode} cannot fail a persisted booking and logs its reference`, async () => {
      setup();
      if (mode === "missing-key") delete process.env.RESEND_API_KEY;
      else emailMode = mode;
      const res = await run();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        emailSent: false,
        crmSynced: true,
        derrickSmsSent: false,
        customerTextSent: false,
      });
      const row = insert.mock.calls[0]?.[0] as { id: string };
      expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
      const failure = logs.mock.calls.find((call) => call[0] === "[booking][email-failed]");
      expect(failure?.[1]).toMatchObject({ bookingId: row.id, email: "offline@example.com" });
      expect((failure?.[1] as { error: unknown }).error).toBeInstanceOf(Error);
    });
  }

  test("email uses a four-second abort deadline", async () => {
    setup();
    const timeout = spyOn(AbortSignal, "timeout");
    try {
      await run();
      // The last deadline is the 3s outcome write; the email's is the one before it.
      expect(timeout.mock.calls.at(-1)).toEqual([3000]);
      expect(timeout.mock.calls.at(-2)).toEqual([4000]);
    } finally {
      timeout.mockRestore();
    }
  });

  for (const mode of ["reject", "throw", "contact-only", "missing-key"] as const) {
    test(`CRM ${mode} returns success with crmSynced false`, async () => {
      setup();
      if (mode === "missing-key") delete process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
      else crmMode = mode;
      const res = await run();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        emailSent: true,
        crmSynced: false,
        derrickSmsSent: false,
        customerTextSent: false,
      });
    });
  }

  test("successful existing appointment retry sets crmSynced true", async () => {
    setup();
    crmMode = "retry";
    const res = await run();
    expect(await res.json()).toEqual({
      success: true,
      emailSent: true,
      crmSynced: true,
      derrickSmsSent: false,
      customerTextSent: false,
    });
    expect(appointmentCalls).toBe(2);
  });

  test("both providers failing still returns 200 success", async () => {
    setup();
    crmMode = "throw";
    emailMode = "throw";
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      emailSent: false,
      crmSynced: false,
      derrickSmsSent: false,
      customerTextSent: false,
    });
  });

  for (const mode of ["error", "throw"] as const) {
    test(`database ${mode} stops downstream operations and returns an error`, async () => {
      setup();
      insertFailure = mode;
      const res = await run();
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ success: false, error: "Unable to save booking" });
      expect(calls).toEqual([]);
      expect(update).not.toHaveBeenCalled();
    });
  }

  test("validation failure remains 400 without a save", async () => {
    setup();
    const res = await run({ ...payload, email: "invalid" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Invalid submission" });
    expect(insert).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  test("invalid JSON remains 400 without a save", async () => {
    setup();
    const res = await post({
      request: new Request("https://offline.invalid/", { method: "POST", body: "{" }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Invalid JSON" });
    expect(insert).not.toHaveBeenCalled();
  });

  test("honeypot behavior stays unchanged and performs no work", async () => {
    setup();
    const res = await run({ ...payload, _hp_url_check: "spam" });
    expect(await res.json()).toEqual({ success: true });
    expect(insert).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(update).not.toHaveBeenCalled();
  });
});

describe("text to the shop on every booking (offline)", () => {
  test("off by default: no text even on the live site", async () => {
    setup();
    process.env.OWNER_SMS_CONTACT_ID = "offline-shop-contact";
    const res = await run(payload, LIVE);
    expect(await res.json()).toMatchObject({ success: true, derrickSmsSent: false });
    expect(calls).not.toContain(SMS_URL);
    expect(updates[0]?.row).toMatchObject({
      owner_sms_sent: false,
      owner_sms_failure: "switched off",
    });
  });

  for (const flag of ["TRUE", "1", "yes", ""]) {
    test(`flag ${JSON.stringify(flag)} is not "true", so no text`, async () => {
      setup();
      smsOn();
      process.env.OWNER_BOOKING_SMS_ENABLED = flag;
      await run(payload, LIVE);
      expect(calls).not.toContain(SMS_URL);
    });
  }

  for (const host of [
    "https://offline.invalid/",
    "http://localhost:8080/",
    "https://top-elite-auto.lovable.app/",
    "https://id-preview--x.lovable.app/",
    "https://topeliteauto.com.evil.example/",
  ]) {
    test(`switched on but on ${host}: forced off`, async () => {
      setup();
      smsOn();
      const res = await run(payload, host);
      expect(await res.json()).toMatchObject({ success: true, derrickSmsSent: false });
      expect(calls).not.toContain(SMS_URL);
    });
  }

  test("switched on, on the live site: exactly one text, from the shop number, no opt-out wording", async () => {
    setup();
    smsOn();
    const res = await run(payload, LIVE);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      emailSent: true,
      crmSynced: true,
      derrickSmsSent: true,
      customerTextSent: false,
    });
    expect(calls.filter((u) => u === SMS_URL)).toHaveLength(1);
    expect(smsBodies[0]).toMatchObject({
      type: "SMS",
      contactId: "offline-shop-contact",
      fromNumber: "+19083410202",
    });
    const message = String(smsBodies[0]?.["message"]);
    for (const part of ["Jamie Example", "Test vehicle", "Full Detail", "Nov 2", "11:00 AM"])
      expect(message).toContain(part);
    expect(message).toMatch(/confirm or decline/i);
    expect(message).not.toMatch(/stop|unsubscribe|opt.?out|top elite/i);
    expect(message.length).toBeLessThanOrEqual(220);
    // It goes to the shop's own contact record, never to the customer's.
    expect(JSON.stringify(smsBodies[0])).not.toContain("offline-contact");
    expect(JSON.stringify(smsBodies[0])).not.toContain("2025550100");
    expect(calls).toContain("https://api.resend.com/emails");
    expect(updates[0]?.row).toMatchObject({ owner_sms_sent: true, owner_sms_failure: null });
  });

  for (const mode of ["reject", "throw", "timeout"] as const) {
    test(`text ${mode}: booking still succeeds, email still goes, failure is logged not thrown`, async () => {
      setup();
      smsOn();
      smsMode = mode;
      const res = await run(payload, LIVE);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        emailSent: true,
        crmSynced: true,
        derrickSmsSent: false,
        customerTextSent: false,
      });
      expect(calls.filter((u) => u === SMS_URL)).toHaveLength(1); // never retried
      expect(logs.mock.calls.some((c) => c[0] === "[booking][owner-sms-failed]")).toBe(true);
      expect(updates[0]?.row["owner_sms_failure"]).toBe(
        mode === "reject" ? "rejected (403)" : mode === "timeout" ? "timed out" : "threw",
      );
    });
  }

  test("a slow text never holds the email back", async () => {
    setup();
    smsOn();
    smsMode = "slow";
    const res = await run(payload, LIVE);
    expect(await res.json()).toMatchObject({ emailSent: true, derrickSmsSent: true });
    expect(order.indexOf("email")).toBeGreaterThan(-1);
    expect(order.indexOf("email")).toBeLessThan(order.indexOf("sms-end"));
  });

  test("the text has its own four-second deadline", async () => {
    setup();
    smsOn();
    const timeout = spyOn(AbortSignal, "timeout");
    try {
      await run(payload, LIVE);
      expect(timeout.mock.calls.filter((c) => c[0] === 4000).length).toBeGreaterThanOrEqual(2);
    } finally {
      timeout.mockRestore();
    }
  });

  test("the text goes out even when the CRM appointment and the email both fail", async () => {
    setup();
    smsOn();
    crmMode = "contact-only";
    emailMode = "reject";
    const res = await run(payload, LIVE);
    expect(await res.json()).toEqual({
      success: true,
      emailSent: false,
      crmSynced: false,
      derrickSmsSent: true,
      customerTextSent: false,
    });
  });

  test("no shop contact configured: skipped with a reason, nothing sent", async () => {
    setup();
    process.env.OWNER_BOOKING_SMS_ENABLED = "true";
    await run(payload, LIVE);
    expect(calls).not.toContain(SMS_URL);
    expect(updates[0]?.row["owner_sms_failure"]).toBe("shop contact not configured");
  });
});

describe("what happened is stored on the booking row (offline)", () => {
  test("a clean booking records success against its own id", async () => {
    setup();
    await run();
    const saved = insert.mock.calls[0]?.[0] as { id: string };
    expect(updates).toHaveLength(1);
    expect(updates[0]?.id).toBe(saved.id);
    expect(updates[0]?.row).toMatchObject({
      crm_synced: true,
      crm_failure: null,
      email_sent: true,
      email_failure: null,
      slot_conflict: false,
    });
    expect(typeof updates[0]?.row["delivery_recorded_at"]).toBe("string");
  });

  test("the insert itself is unchanged: no outcome fields at save time", async () => {
    setup();
    await run();
    const saved = insert.mock.calls[0]?.[0] as Record<string, unknown>;
    for (const k of ["crm_synced", "email_sent", "owner_sms_sent", "slot_conflict"])
      expect(k in saved).toBe(false);
  });

  const crmReasons = {
    reject: "contact upsert failed (401)",
    throw: "contact upsert threw",
    "contact-only": "appointment rejected (401)",
    "missing-key": "CRM token not configured",
  } as const;
  for (const mode of ["reject", "throw", "contact-only", "missing-key"] as const) {
    test(`CRM ${mode} is recorded with its reason`, async () => {
      setup();
      if (mode === "missing-key") delete process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
      else crmMode = mode;
      await run();
      expect(updates[0]?.row).toMatchObject({
        crm_synced: false,
        crm_failure: crmReasons[mode],
        email_sent: true,
      });
    });
  }

  test("an email failure is recorded with the provider's reason", async () => {
    setup();
    emailMode = "reject";
    await run();
    expect(updates[0]?.row).toMatchObject({ crm_synced: true, email_sent: false });
    expect(String(updates[0]?.row["email_failure"])).toContain("Resend error 503");
  });

  test("a slot that was already taken is recorded as a conflict, and still counts as synced", async () => {
    setup();
    crmMode = "retry";
    await run();
    expect(updates[0]?.row).toMatchObject({
      crm_synced: true,
      crm_failure: null,
      slot_conflict: true,
    });
  });

  for (const mode of ["error", "throw"] as const) {
    test(`recording ${mode} can never fail a saved booking`, async () => {
      setup();
      updateFailure = mode;
      const res = await run();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        emailSent: true,
        crmSynced: true,
        derrickSmsSent: false,
        customerTextSent: false,
      });
      expect(logs.mock.calls.some((c) => c[0] === "[booking][outcome-not-recorded]")).toBe(true);
    });
  }
});

describe("booking-received text to the customer (offline)", () => {
  const consenting = { ...payload, transactionalConsent: true };
  const customerTexts = () => smsBodies.filter((b) => b["contactId"] === "offline-contact");
  afterEach(() => {
    delete process.env.CUSTOMER_TEXTS_ENABLED;
  });

  test("off by default: a consenting customer on the live site gets nothing", async () => {
    setup();
    const res = await run(consenting, LIVE);
    expect(await res.json()).toMatchObject({ success: true, customerTextSent: false });
    expect(calls).not.toContain(SMS_URL);
    expect(textRecords).toHaveLength(0);
  });

  for (const host of [
    "https://id-preview--abc.lovable.app/api/public/send-booking-email",
    "https://top-elite-auto.lovable.app/api/public/send-booking-email",
    "http://localhost:8080/api/public/send-booking-email",
  ]) {
    test(`switched on but not the live site (${new URL(host).hostname}): nothing is sent`, async () => {
      setup();
      process.env.CUSTOMER_TEXTS_ENABLED = "true";
      const res = await run(consenting, host);
      expect(await res.json()).toMatchObject({ success: true, customerTextSent: false });
      expect(calls).not.toContain(SMS_URL);
      expect(textRecords).toHaveLength(0);
    });
  }

  test("switched on, live site, box not ticked: no text, even with the marketing box ticked", async () => {
    setup();
    process.env.CUSTOMER_TEXTS_ENABLED = "true";
    const res = await run({ ...payload, marketingConsent: true }, LIVE);
    expect(await res.json()).toMatchObject({ success: true, customerTextSent: false });
    expect(calls).not.toContain(SMS_URL);
    expect(textRecords).toHaveLength(0);
  });

  test("switched on, live site, box ticked: one text to that customer, recorded first", async () => {
    setup();
    process.env.CUSTOMER_TEXTS_ENABLED = "true";
    const res = await run(consenting, LIVE);
    expect(await res.json()).toEqual({
      success: true,
      emailSent: true,
      crmSynced: true,
      derrickSmsSent: false,
      customerTextSent: true,
    });
    expect(customerTexts()).toHaveLength(1);
    const sent = customerTexts()[0]!;
    expect(sent).toMatchObject({ type: "SMS", fromNumber: "+19083410202" });
    const body = String(sent["message"]);
    expect(body).toBe(
      "Hi Jamie, Top Elite Auto here. We got your request: Full Detail for your Test vehicle, Mon, Nov 2 at 11:00 AM. We'll confirm shortly. Need it sooner? Call (908) 293-3934.",
    );
    expect(textRecords).toHaveLength(1);
    expect(textRecords[0]).toMatchObject({ kind: "received", body, status: "sending" });
    expect(textUpdates[0]).toMatchObject({ status: "sent" });
  });

  for (const mode of ["reject", "throw", "timeout"] as const) {
    test(`customer text ${mode}: the booking still succeeds, once, and the failure is recorded`, async () => {
      setup();
      process.env.CUSTOMER_TEXTS_ENABLED = "true";
      smsMode = mode;
      const res = await run(consenting, LIVE);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        success: true,
        emailSent: true,
        crmSynced: true,
        customerTextSent: false,
      });
      expect(customerTexts()).toHaveLength(1);
      expect(textUpdates[0]).toMatchObject({ status: "failed" });
    });
  }

  test("if the text can't be recorded it isn't sent, and the booking still succeeds", async () => {
    setup();
    process.env.CUSTOMER_TEXTS_ENABLED = "true";
    textRecordFailure = true;
    const res = await run(consenting, LIVE);
    expect(await res.json()).toMatchObject({ success: true, customerTextSent: false });
    expect(calls).not.toContain(SMS_URL);
  });

  test("the booking row records why the customer text did not go, so a choice is never mistaken for a failure", async () => {
    setup();
    await run(consenting, LIVE);
    expect(updates[0]?.row).toMatchObject({
      customer_text_sent: false,
      customer_text_failure: "disabled",
    });

    setup();
    process.env.CUSTOMER_TEXTS_ENABLED = "true";
    await run({ ...payload, marketingConsent: true }, LIVE);
    expect(updates[0]?.row).toMatchObject({
      customer_text_sent: false,
      customer_text_failure: "no_consent",
    });

    setup();
    process.env.CUSTOMER_TEXTS_ENABLED = "true";
    smsMode = "reject";
    await run(consenting, LIVE);
    expect(updates[0]?.row).toMatchObject({
      customer_text_sent: false,
      customer_text_failure: "failed",
    });
  });

  test("a customer text that went is recorded as sent, with no reason", async () => {
    setup();
    process.env.CUSTOMER_TEXTS_ENABLED = "true";
    await run(consenting, LIVE);
    expect(updates[0]?.row).toMatchObject({
      customer_text_sent: true,
      customer_text_failure: null,
    });
  });

  test("no CRM contact (CRM down): no text, booking still succeeds", async () => {
    setup();
    process.env.CUSTOMER_TEXTS_ENABLED = "true";
    crmMode = "reject";
    const res = await run(consenting, LIVE);
    expect(await res.json()).toMatchObject({ success: true, customerTextSent: false });
    expect(calls).not.toContain(SMS_URL);
  });
});

describe("closed days at the endpoint", () => {
  test("a booking for Christmas Day is refused before anything is saved or sent", async () => {
    setup();
    const res = await post({
      request: new Request(LIVE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, date: "2099-12-25" }),
      }),
    });
    expect(res.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
  test("the day before is still taken", async () => {
    setup();
    const res = await post({
      request: new Request(LIVE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, date: "2099-12-24" }),
      }),
    });
    expect(res.status).toBe(200);
    expect(insert).toHaveBeenCalledTimes(1);
  });
});

for (const record of [
  { name: "ZZ TEST - DELETE ME" },
  { name: "Jamie Example", phone: "+1 201 452 9152" },
]) {
  test(`test booking ${JSON.stringify(record)} is saved but sends neither shop alert`, async () => {
    setup();
    smsOn();
    const res = await run({ ...payload, ...record }, LIVE);
    expect(await res.json()).toMatchObject({
      success: true,
      emailSent: false,
      derrickSmsSent: false,
    });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(calls).not.toContain(SMS_URL);
    expect(calls.some((u) => u.includes("resend.com"))).toBe(false);
    expect(updates.at(-1)?.row["email_failure"]).toContain("held back: not a customer");
    expect(updates.at(-1)?.row["owner_sms_failure"]).toContain("held back: not a customer");
  });
}
