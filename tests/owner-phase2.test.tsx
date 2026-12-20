import { describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { RequestsView, type RequestActions } from "../src/components/owner/RequestsView";
import { TodayView } from "../src/components/owner/TodayView";
import { makeDemoJobs, makeDemoRequests } from "../src/lib/owner/demo-fixtures";
import { shouldShowIosWalkthrough, type DeviceInfo } from "../src/lib/owner/standalone";
import { canRegisterServiceWorker } from "../src/lib/owner/sw-register";

const ROOT = resolve(import.meta.dir, "..");
const ORIGIN = "https://topeliteauto.com";

// ---- Service worker -----------------------------------------------------------
function loadWorker() {
  const listeners: Record<string, (e: unknown) => void> = {};
  const puts: string[] = [];
  const cache = {
    put: mock(async (key: Request | string) => {
      puts.push(typeof key === "string" ? key : key.url);
    }),
    match: mock(async () => undefined),
    add: mock(async () => {}),
  };
  const fakeSelf = {
    location: { origin: ORIGIN },
    addEventListener: (t: string, fn: (e: unknown) => void) => (listeners[t] = fn),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
  };
  const fakeCaches = { open: async () => cache, keys: async () => [], delete: async () => true };
  const fakeFetch = mock(async () => new Response("ok", { status: 200 }));
  const src = readFileSync(join(ROOT, "public/app/sw.js"), "utf8");
  new Function("self", "caches", "fetch", "Request", "Response", "URL", src)(
    fakeSelf,
    fakeCaches,
    fakeFetch,
    Request,
    Response,
    URL,
  );
  async function dispatch(url: string, init: { method?: string; mode?: string } = {}) {
    let responded: Promise<Response> | null = null;
    const request = { url, method: init.method ?? "GET", mode: init.mode ?? "cors" };
    listeners["fetch"]?.({
      request,
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    if (responded) await responded;
    await new Promise((r) => setTimeout(r, 0));
    return responded !== null;
  }
  return { dispatch, puts };
}

describe("service worker", () => {
  test("never handles or caches server function, API, sign-in or data calls", async () => {
    const w = loadWorker();
    const dataCalls: [string, { method?: string; mode?: string }][] = [
      [`${ORIGIN}/_serverFn/abc123?payload=x`, {}],
      [`${ORIGIN}/_serverFn/abc123`, { method: "POST" }],
      [`${ORIGIN}/app/_serverFn/abc`, {}],
      [`${ORIGIN}/api/public/send-booking-email`, { method: "POST" }],
      [`${ORIGIN}/api/anything`, {}],
      ["https://example.supabase.co/rest/v1/owner_allowlist", {}],
      ["https://example.supabase.co/auth/v1/user", {}],
      ["https://services.leadconnectorhq.com/calendars/events", {}],
      [`${ORIGIN}/app/demo`, { mode: "navigate" }],
      [`${ORIGIN}/app?sw=off`, { mode: "navigate" }],
    ];
    for (const [url, init] of dataCalls)
      expect({ url, handled: await w.dispatch(url, init) }).toEqual({ url, handled: false });
    expect(w.puts).toEqual([]);
  });

  test("caches only the page shell and static files", async () => {
    const w = loadWorker();
    expect(await w.dispatch(`${ORIGIN}/app/requests`, { mode: "navigate" })).toBe(true);
    expect(await w.dispatch(`${ORIGIN}/assets/index-abc123.js`)).toBe(true);
    expect(await w.dispatch(`${ORIGIN}/`, { mode: "navigate" })).toBe(false); // marketing pages untouched
    for (const p of w.puts) expect(p).not.toContain("_serverFn");
  });

  test("registers only on the real site", () => {
    const base = { prod: true, inIframe: false, search: "" };
    expect(canRegisterServiceWorker({ ...base, hostname: "topeliteauto.com" })).toBe(true);
    expect(canRegisterServiceWorker({ ...base, hostname: "www.topeliteauto.com" })).toBe(true);
    for (const hostname of [
      "id-preview-1--abc.lovable.app",
      "top-elite-auto.lovable.app",
      "localhost",
    ])
      expect(canRegisterServiceWorker({ ...base, hostname })).toBe(false);
    expect(
      canRegisterServiceWorker({ ...base, hostname: "topeliteauto.com", inIframe: true }),
    ).toBe(false);
    expect(canRegisterServiceWorker({ ...base, hostname: "topeliteauto.com", prod: false })).toBe(
      false,
    );
    expect(
      canRegisterServiceWorker({ ...base, hostname: "topeliteauto.com", search: "?sw=off" }),
    ).toBe(false);
  });
});

// ---- Offline ------------------------------------------------------------------
const noop: RequestActions = {
  confirm: async () => {},
  reschedule: async () => {},
  decline: async () => {},
};
function buttons(html: string) {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({
    disabled: /\sdisabled=""/.test(m[1] ?? ""),
    /** A row's own line: opening it to read is allowed offline; what is inside is not. */
    row: /\saria-expanded=/.test(m[1] ?? ""),
    text: (m[2] ?? "").replace(/<[^>]+>/g, "").trim(),
  }));
}

describe("offline", () => {
  const now = Date.now();
  test("Requests: Confirm, Reschedule and Decline are all disabled", () => {
    const html = renderToStaticMarkup(
      <RequestsView
        requests={makeDemoRequests(now)}
        status="success"
        checkedAt={now}
        actions={noop}
        offline
      />,
    );
    const actions = buttons(html).filter((b) =>
      /^(Confirm appointment|Reschedule appointment|Decline request)/.test(b.text),
    );
    expect(actions.length).toBeGreaterThan(9);
    for (const b of actions) expect(b).toEqual({ ...b, disabled: true });
  });
  test("Requests: actions are enabled online", () => {
    const html = renderToStaticMarkup(
      <RequestsView
        requests={makeDemoRequests(now)}
        status="success"
        checkedAt={now}
        actions={noop}
      />,
    );
    const actions = buttons(html).filter((b) =>
      /^(Confirm appointment|Reschedule appointment|Decline request)/.test(b.text),
    );
    for (const b of actions) expect(b).toEqual({ ...b, disabled: false });
  });
  test("Today: every needs-you row is disabled", () => {
    const html = renderToStaticMarkup(
      <TodayView
        allOpen
        needs={makeDemoRequests(now)}
        today={makeDemoJobs(now)}
        fetchedAt={now}
        status="success"
        offline
        actions={noop}
        onRefresh={() => {}}
      />,
    );
    const controls = buttons(html).filter((b) => !b.row);
    expect(controls.length).toBeGreaterThan(16);
    for (const control of controls) expect(control.disabled).toBe(true);
  });
});

// ---- Installed-app check ------------------------------------------------------
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const dev = (o: Partial<DeviceInfo>): DeviceInfo => ({
  userAgent: IPHONE_SAFARI,
  maxTouchPoints: 5,
  displayStandalone: false,
  navigatorStandalone: false,
  ...o,
});

test("iOS walkthrough never shows inside the installed app", () => {
  expect(shouldShowIosWalkthrough(dev({ navigatorStandalone: true }), false)).toBe(false);
  expect(shouldShowIosWalkthrough(dev({ displayStandalone: true }), false)).toBe(false);
  expect(shouldShowIosWalkthrough(dev({}), false)).toBe(true); // Safari, not installed
  expect(shouldShowIosWalkthrough(dev({}), true)).toBe(false); // already seen
  expect(
    shouldShowIosWalkthrough(
      dev({ userAgent: IPHONE_SAFARI.replace("Version/17.5", "CriOS/126") }),
      false,
    ),
  ).toBe(false);
  expect(
    shouldShowIosWalkthrough(
      dev({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36",
      }),
      false,
    ),
  ).toBe(false);
});

// ---- Today ordering -----------------------------------------------------------
test("Today puts next requests above elapsed requests and today's jobs", () => {
  const now = Date.parse("2026-12-07T15:00:00Z");
  const html = renderToStaticMarkup(
    <TodayView
      allOpen
      needs={makeDemoRequests(now)}
      today={makeDemoJobs(now)}
      fetchedAt={now}
      status="success"
      offline={false}
      actions={noop}
      onRefresh={() => {}}
    />,
  );
  const needsAt = html.indexOf('id="needs-you"');
  const todayAt = html.indexOf('id="today-jobs"');
  expect(needsAt).toBeGreaterThan(-1);
  expect(needsAt).toBeLessThan(todayAt);
  const needIds = [...html.matchAll(/data-need="([^"]+)"/g)];
  const jobIds = [...html.matchAll(/data-job="([^"]+)"/g)];
  const lastNeed = Math.max(...needIds.map((m) => m.index ?? 0));
  const firstJob = Math.min(...jobIds.map((m) => m.index ?? 0));
  expect(lastNeed).toBeLessThan(firstJob);
  expect(needIds.slice(0, 2).map((m) => m[1])).toEqual(["demo-9", "demo-1"]); // next first
  expect(needIds.some((m) => m[1] === "demo-8")).toBe(false); // several days stale: Requests only
  expect([...html.matchAll(/data-job-state="([^"]+)"/g)].map((m) => m[1])).toEqual([
    "now",
    "next",
    "done",
  ]);
});

test("empty day says so plainly", () => {
  const now = Date.now();
  const html = renderToStaticMarkup(
    <TodayView
      allOpen
      needs={[]}
      today={[]}
      fetchedAt={now}
      status="success"
      offline={false}
      actions={noop}
      onRefresh={() => {}}
    />,
  );
  expect(html).toContain("You&#x27;re clear — go work");
  expect(html).toContain("Nothing booked today");
});

test("manifest is linked only from shop-app pages", () => {
  for (const n of readdirSync(join(ROOT, "src/routes")).filter((f) => f.endsWith(".tsx"))) {
    const src = readFileSync(join(ROOT, "src/routes", n), "utf8");
    if (src.includes("manifest.webmanifest") || src.includes("ownerHeadLinks"))
      expect({ n, ok: /^app[._]/.test(n) || n === "app.tsx" }).toEqual({ n, ok: true });
  }
});
