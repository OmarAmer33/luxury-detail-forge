// The scheduled-run endpoint, offline. It must answer nobody without the
// secret, and each job inside it must do nothing while its switch is off.
import { afterEach, beforeAll, expect, mock, test } from "bun:test";

mock.module("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));

// A stand-in database: every read is empty, every write is noted.
const writes: { table: string; op: string }[] = [];
function table(name: string) {
  const result = { data: [] as unknown[], error: null };
  const p: unknown = new Proxy(() => undefined, {
    get(_t, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok(result);
      return (..._args: unknown[]) => {
        if (prop === "insert" || prop === "update" || prop === "delete")
          writes.push({ table: name, op: String(prop) });
        if (prop === "single") return Promise.resolve({ data: { id: "run-1" }, error: null });
        return p;
      };
    },
  });
  return p;
}
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (name: string) => table(name),
    // The day the shop started using the app.
    rpc: () => ({ abortSignal: async () => ({ data: "2026-01-01T12:00:00Z", error: null }) }),
  },
}));

let post: (args: { request: Request }) => Promise<Response>;
const originalFetch = globalThis.fetch;
const calls: { url: string; method: string }[] = [];
const URL_LIVE = "https://topeliteauto.com/api/public/scheduled-run";
const SECRET = "offline-secret-0123456789";

beforeAll(async () => {
  const module = await import("../src/routes/api/public/scheduled-run");
  post = (module.Route as unknown as { server: { handlers: { POST: typeof post } } }).server
    .handlers.POST;
});

function setup() {
  calls.length = 0;
  writes.length = 0;
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET" });
    return Response.json({ events: [], conversations: [] });
  }) as unknown as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.SCHEDULED_RUN_SECRET;
  delete process.env.CUSTOMER_TEXTS_ENABLED;
  delete process.env.OWNER_NUDGES_ENABLED;
  delete process.env.OWNER_SMS_CONTACT_ID;
});

const call = (url: string, secret?: string) =>
  post({
    request: new Request(url, {
      method: "POST",
      ...(secret ? { headers: { "x-run-secret": secret } } : {}),
    }),
  });

test("no secret configured, no secret given, or the wrong one: refused, nothing read or logged", async () => {
  setup();
  expect((await call(URL_LIVE, SECRET)).status).toBe(401); // none configured
  process.env.SCHEDULED_RUN_SECRET = SECRET;
  process.env.CUSTOMER_TEXTS_ENABLED = "true";
  process.env.OWNER_NUDGES_ENABLED = "true";
  expect((await call(URL_LIVE)).status).toBe(401);
  expect((await call(URL_LIVE, "wrong-secret-0123456789")).status).toBe(401);
  expect((await call(URL_LIVE, `${SECRET}x`)).status).toBe(401);
  process.env.SCHEDULED_RUN_SECRET = "short";
  expect((await call(URL_LIVE, "short")).status).toBe(401); // too weak to accept
  expect(calls).toHaveLength(0);
  expect(writes).toHaveLength(0);
});

test("right secret, both switches off: the run is logged and nothing else happens", async () => {
  setup();
  process.env.SCHEDULED_RUN_SECRET = SECRET;
  expect(await (await call(URL_LIVE, SECRET)).json()).toEqual({
    logged: true,
    missedMinutes: null,
    reminders: { ran: false, reason: "switched off" },
    nudges: { ran: false, reason: "switched off" },
    notices: { on: false },
    // The one thing a run always does on the live site: ask Wave if it still answers.
    wave: { checked: true, ok: false },
  });
  expect(calls.map((c) => c.url)).toEqual([
    "https://connector-gateway.lovable.dev/waveapps/graphql/public",
  ]);
  // Only the run log is written to (the Wave record is an upsert of our own row).
  expect(new Set(writes.map((w) => w.table))).toEqual(new Set(["scheduled_runs"]));
});

test("both switches on but not the live site: still off, nothing read", async () => {
  setup();
  process.env.SCHEDULED_RUN_SECRET = SECRET;
  process.env.CUSTOMER_TEXTS_ENABLED = "true";
  process.env.OWNER_NUDGES_ENABLED = "true";
  process.env.OWNER_SMS_CONTACT_ID = "shop-contact";
  for (const host of [
    "https://id-preview--abc.lovable.app",
    "https://top-elite-auto.lovable.app",
    "http://localhost:8080",
  ]) {
    const res = await (await call(`${host}/api/public/scheduled-run`, SECRET)).json();
    expect(res.reminders).toEqual({ ran: false, reason: "switched off" });
    expect(res.nudges).toEqual({ ran: false, reason: "switched off" });
    // A preview's read of Wave proves nothing about the live site, so none is made.
    expect(res.wave).toEqual({ checked: false });
  }
  expect(calls).toHaveLength(0);
});

test("switched on, on the live site, with nothing waiting: reads only, and the answer carries no customer details", async () => {
  setup();
  process.env.SCHEDULED_RUN_SECRET = SECRET;
  process.env.CUSTOMER_TEXTS_ENABLED = "true";
  process.env.OWNER_NUDGES_ENABLED = "true";
  process.env.OWNER_SMS_CONTACT_ID = "shop-contact";
  process.env.GHL_DASHBOARD_TOKEN ??= "offline-placeholder";
  const res = await (await call(URL_LIVE, SECRET)).json();
  expect(res.reminders).toEqual({ ran: true, due: 0, sent: 0 });
  expect(res.nudges).toMatchObject({ ran: true, due: 0, sent: 0, failed: 0, held: 0 });
  expect(Object.keys(res).sort()).toEqual([
    "logged",
    "missedMinutes",
    "notices",
    "nudges",
    "reminders",
    "wave",
  ]);
  // Nothing was posted anywhere: no text left.
  expect(calls.filter((c) => c.url.includes("/conversations/messages"))).toHaveLength(0);
  expect(
    calls
      .filter((c) => c.url.startsWith("https://services.leadconnectorhq.com"))
      .every((c) => c.method === "GET"),
  ).toBe(true);
  expect(writes.every((w) => w.table === "scheduled_runs")).toBe(true);
});
