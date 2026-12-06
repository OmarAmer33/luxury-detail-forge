import { afterEach, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const FORBIDDEN = [/send-booking-email/, /booking-rules/];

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
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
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
  await r.rescheduleRequest(crm, { id: "e1", date: "2099-11-03", minutes: 600, lengthMinutes: 30 });
  await r.declineRequest(crm, "e1");
  expect(urls.length).toBeGreaterThan(3);
  for (const u of urls) {
    expect(u).not.toContain("send-booking-email");
    expect(u.startsWith("https://services.leadconnectorhq.com/")).toBe(true);
  }
});
