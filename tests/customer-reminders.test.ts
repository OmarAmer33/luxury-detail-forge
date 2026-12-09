// The reminders endpoint, offline. It must answer nobody without the secret,
// and do nothing while customer texts are switched off.
import { afterEach, beforeAll, expect, mock, test } from "bun:test";

mock.module("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));

let post: (args: { request: Request }) => Promise<Response>;
const originalFetch = globalThis.fetch;
const calls: string[] = [];
const URL_LIVE = "https://topeliteauto.com/api/public/customer-reminders";
const SECRET = "offline-secret-0123456789";

beforeAll(async () => {
  const module = await import("../src/routes/api/public/customer-reminders");
  post = (module.Route as unknown as { server: { handlers: { POST: typeof post } } }).server
    .handlers.POST;
});

function setup() {
  calls.length = 0;
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    calls.push(String(input));
    return Response.json({ events: [] });
  }) as unknown as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.CUSTOMER_REMINDERS_SECRET;
  delete process.env.CUSTOMER_TEXTS_ENABLED;
});

const call = (url: string, secret?: string) =>
  post({
    request: new Request(url, {
      method: "POST",
      ...(secret ? { headers: { "x-reminders-secret": secret } } : {}),
    }),
  });

test("no secret configured, no secret given, or the wrong one: refused, nothing read", async () => {
  setup();
  expect((await call(URL_LIVE, SECRET)).status).toBe(401); // none configured
  process.env.CUSTOMER_REMINDERS_SECRET = SECRET;
  process.env.CUSTOMER_TEXTS_ENABLED = "true";
  expect((await call(URL_LIVE)).status).toBe(401);
  expect((await call(URL_LIVE, "wrong-secret-0123456789")).status).toBe(401);
  expect((await call(URL_LIVE, `${SECRET}x`)).status).toBe(401);
  process.env.CUSTOMER_REMINDERS_SECRET = "short";
  expect((await call(URL_LIVE, "short")).status).toBe(401); // too weak to accept
  expect(calls).toHaveLength(0);
});

test("right secret, texts switched off or not the live site: says so and reads nothing", async () => {
  setup();
  process.env.CUSTOMER_REMINDERS_SECRET = SECRET;
  expect(await (await call(URL_LIVE, SECRET)).json()).toEqual({
    ran: false,
    reason: "switched off",
  });
  process.env.CUSTOMER_TEXTS_ENABLED = "true";
  const preview = await call(
    "https://id-preview--abc.lovable.app/api/public/customer-reminders",
    SECRET,
  );
  expect(await preview.json()).toEqual({ ran: false, reason: "switched off" });
  expect(calls).toHaveLength(0);
});

test("the answer never carries customer details", async () => {
  setup();
  process.env.CUSTOMER_REMINDERS_SECRET = SECRET;
  process.env.CUSTOMER_TEXTS_ENABLED = "true";
  process.env.GHL_PRIVATE_INTEGRATION_TOKEN ??= "offline-placeholder";
  const res = await call(URL_LIVE, SECRET);
  expect(await res.json()).toEqual({ ran: true, due: 0, sent: 0 });
  expect(
    calls.every((u) => u.startsWith("https://services.leadconnectorhq.com/calendars/events?")),
  ).toBe(true);
});
