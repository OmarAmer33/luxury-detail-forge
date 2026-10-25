import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

// All dependencies capable of side effects are replaced before the route loads.
// This suite never sends HTTP requests or writes booking rows.
let insertFailure: "error" | "throw" | null = null;
const insert = mock(async (_row: unknown) => {
  if (insertFailure === "throw") throw new Error("database unavailable");
  return { error: insertFailure === "error" ? { message: "insert rejected" } : null };
});
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({ insert }) },
}));
mock.module("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));

let post: (args: { request: Request }) => Promise<Response>;
let emailMode: "ok" | "reject" | "throw" | "timeout" = "ok";
let crmMode: "ok" | "reject" | "throw" | "retry" | "contact-only" = "ok";
let appointmentCalls = 0;
const calls: string[] = [];
const originalFetch = globalThis.fetch;
const originalEmailKey = process.env.RESEND_API_KEY;
const originalCrmKey = process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
const logs = spyOn(console, "error").mockImplementation(() => {});
const payload = {
  name: "Offline Test",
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
  calls.length = 0;
  insert.mockClear();
  logs.mockClear();
  process.env.RESEND_API_KEY = "offline-placeholder";
  process.env.GHL_PRIVATE_INTEGRATION_TOKEN = "offline-placeholder";
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url === "https://api.resend.com/emails") {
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
});

async function run(body: unknown = payload) {
  return post({
    request: new Request("https://offline.invalid/", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  });
}

describe("persisted booking success boundary (offline)", () => {
  test("both successful providers return 200 and true flags", async () => {
    setup();
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, emailSent: true, crmSynced: true });
  });

  for (const mode of ["reject", "throw", "timeout", "missing-key"] as const) {
    test(`email ${mode} cannot fail a persisted booking and logs its reference`, async () => {
      setup();
      if (mode === "missing-key") delete process.env.RESEND_API_KEY;
      else emailMode = mode;
      const res = await run();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, emailSent: false, crmSynced: true });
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
      expect(timeout.mock.calls.at(-1)).toEqual([4000]);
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
      expect(await res.json()).toEqual({ success: true, emailSent: true, crmSynced: false });
    });
  }

  test("successful existing appointment retry sets crmSynced true", async () => {
    setup();
    crmMode = "retry";
    const res = await run();
    expect(await res.json()).toEqual({ success: true, emailSent: true, crmSynced: true });
    expect(appointmentCalls).toBe(2);
  });

  test("both providers failing still returns 200 success", async () => {
    setup();
    crmMode = "throw";
    emailMode = "throw";
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, emailSent: false, crmSynced: false });
  });

  for (const mode of ["error", "throw"] as const) {
    test(`database ${mode} stops downstream operations and returns an error`, async () => {
      setup();
      insertFailure = mode;
      const res = await run();
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ success: false, error: "Unable to save booking" });
      expect(calls).toEqual([]);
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
  });
});
