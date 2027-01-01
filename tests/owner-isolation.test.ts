import { afterEach, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
// The website's request-a-quote endpoint writes real lead rows too, so the
// owner app is kept away from it and from its server module in the same way.
const FORBIDDEN = [
  /send-booking-email/,
  /booking-rules/,
  /api\/public\/request-quote/,
  /quote-request\.server/,
];

function ownerFiles(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n)) out.push(p);
    }
  };
  for (const d of ["src/server/owner", "src/lib/owner", "src/components/owner"])
    walk(join(ROOT, d));
  for (const n of readdirSync(join(ROOT, "src/routes")))
    if (/^app([._].*)?\.tsx$/.test(n)) out.push(join(ROOT, "src/routes", n));
  return out;
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(ROOT, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null;
  for (const c of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ])
    if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}

test("owner files exist", () => {
  expect(ownerFiles().length).toBeGreaterThan(5);
});

test("no owner file mentions or transitively imports the booking endpoint", () => {
  const seen = new Set<string>();
  const stack = ownerFiles();
  for (const f of stack) {
    const src = readFileSync(f, "utf8");
    expect({ f, hit: src.includes("send-booking-email") }).toEqual({ f, hit: false });
  }
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const re of FORBIDDEN) expect({ f, bad: re.test(f) }).toEqual({ f, bad: false });
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(
      /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g,
    )) {
      const spec = m[1] ?? m[2] ?? "";
      for (const re of FORBIDDEN)
        expect({ f, spec, bad: re.test(spec) }).toEqual({ f, spec, bad: false });
      const r = resolveImport(f, spec);
      if (r) stack.push(r);
    }
  }
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("owner request actions never request the booking endpoint", async () => {
  const urls: string[] = [];
  let kept: unknown = {};
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    // The read-back after a write: the calendar answers with what it was last sent.
    if (init?.method === "PUT") kept = JSON.parse(String(init.body));
    if ((init?.method ?? "GET") === "GET" && url.includes("/calendars/events/appointments/"))
      return Response.json({ appointment: kept });
    if (url.includes("/calendars/events?"))
      return Response.json({
        events: [
          {
            id: "e1",
            title: "Website request — Full Detail (approx. 3 hrs) — Jane Doe",
            appointmentStatus: "new",
            contactId: "c1",
            startTime: "2099-11-02T11:00:00-05:00",
            endTime: "2099-11-02T11:30:00-05:00",
          },
        ],
      });
    if (url.includes("/customFields")) return Response.json({ customFields: [] });
    if (url.includes("/contacts/")) return Response.json({ contact: { firstName: "Jane" } });
    return Response.json({});
  }) as unknown as typeof fetch;
  const { createCrm } = await import("../src/server/owner/crm.server");
  const r = await import("../src/server/owner/requests.server");
  const crm = createCrm("offline-placeholder");
  await r.listRequests(crm);
  await r.confirmRequest(crm, {
    id: "e1",
    startTime: "2099-11-02T16:00:00Z",
    choice: { kind: "hours", hours: 2 },
  });
  await r.rescheduleRequest(crm, {
    id: "e1",
    date: "2099-11-03",
    minutes: 600,
    choice: { kind: "hours", hours: 2 },
  });
  await r.declineRequest(crm, "e1");
  expect(urls.length).toBeGreaterThan(3);
  for (const u of urls) {
    expect(u).not.toContain("send-booking-email");
    expect(u.startsWith("https://services.leadconnectorhq.com/")).toBe(true);
  }
});

// ---- Preview-only demo -----------------------------------------------------
import { isDemoHost } from "../src/lib/owner/demo-host";

test("demo is refused on every non-preview host", () => {
  for (const h of [
    "topeliteauto.com",
    "www.topeliteauto.com",
    "top-elite-auto.com",
    "lovable.app.evil.com",
    "evil-lovable.app",
    "lovable.app",
    "localhost.evil.com",
    // The published address: must never rely on its redirect to the custom domain.
    "top-elite-auto.lovable.app",
    "TOP-ELITE-AUTO.lovable.app.",
    "top-elite-auto.lovable.app:443",
    "",
    null,
    undefined,
  ])
    expect({ h, ok: isDemoHost(h) }).toEqual({ h, ok: false });
  for (const h of [
    "id-preview-1--abc.lovable.app",
    "id-preview--1f172757-97e6-47a0-82b8-6b4008559e2e.lovable.app",
    "localhost:8080",
    "LOCALHOST",
  ])
    expect({ h, ok: isDemoHost(h) }).toEqual({ h, ok: true });
});

test("demo route gates data on the server with the host check", () => {
  const src = readFileSync(join(ROOT, "src/routes/app_.demo.tsx"), "utf8");
  // The fixtures are loaded only inside a server function, after the host check.
  const handler = src.slice(src.indexOf("createServerFn"), src.indexOf("export const Route"));
  expect(handler).toContain("isDemoHost(host)");
  expect(handler.indexOf("throw notFound()")).toBeGreaterThan(-1);
  expect(handler.indexOf("throw notFound()")).toBeLessThan(handler.indexOf("demo-fixtures"));
  expect(src).toContain("loader: () => loadDemo()");
  // No static import of the fixtures, so they never ship in the page code.
  expect(src).not.toMatch(/^import[^\n]*demo-fixtures/m);
  // Demo actions call no owner server function.
  expect(src).not.toContain("requests.functions");
  expect(src).not.toContain("useServerFn");
});

test("demo-fixtures is imported by nothing but the demo route", () => {
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (
        /\.(ts|tsx)$/.test(n) &&
        readFileSync(p, "utf8").includes("demo-fixtures") &&
        !p.endsWith("demo-fixtures.ts")
      )
        hits.push(p.slice(ROOT.length + 1));
    }
  };
  walk(join(ROOT, "src"));
  expect(hits).toEqual(["src/routes/app_.demo.tsx"]);
});

test("demo fixtures are invented requests covering the edge cases", async () => {
  const { makeDemoRequests } = await import("../src/lib/owner/demo-fixtures");
  const now = Date.parse("2026-12-07T15:00:00Z");
  const rs = makeDemoRequests(now);
  expect(rs).toHaveLength(9);
  expect(rs.some((r) => r.vehicle === null)).toBe(true);
  expect(rs.some((r) => r.createdAt && now - Date.parse(r.createdAt) === 40 * 60000)).toBe(true);
  expect(rs.some((r) => r.createdAt && now - Date.parse(r.createdAt) === 9 * 86400000)).toBe(true);
  for (const r of rs) expect(r.phone ?? "").toMatch(/^\(555\) 010-/);
});
