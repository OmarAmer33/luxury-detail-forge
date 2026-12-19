// The assistant can look and cannot touch. This file is the fence: it reads
// the assistant's own source and fails if any of it reaches a write path, a
// message provider or the send gate. Same idea as tests/send-allowlist.test.ts:
// one door, held shut by a test that scans the code. If this starts failing,
// fix the code, never the test.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { PERMISSIONS } from "../src/lib/assistant/contract";
import { RUNNABLE, TOOLS } from "../src/server/assistant/registry.server";
import { lookOnly } from "../src/server/assistant/reads.server";
import type { Crm } from "../src/server/owner/crm.server";

const ROOT = resolve(import.meta.dir, "..");
const rel = (p: string) => relative(ROOT, p).replaceAll("\\", "/");

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

const STORE = "src/server/assistant/store.server.ts";
const READS = "src/server/assistant/reads.server.ts";
const MODEL = "src/server/assistant/model.server.ts";

/** Every file that is the assistant: its brain, its tools, its adapter and its screen. */
const ASSISTANT = [
  ...walk(join(ROOT, "src/server/assistant")),
  ...walk(join(ROOT, "src/lib/assistant")),
  join(ROOT, "src/lib/owner/assistant.functions.ts"),
  join(ROOT, "src/components/owner/AssistantView.tsx"),
  join(ROOT, "src/routes/app.assistant.tsx"),
].map(rel);

const source = (f: string) => readFileSync(join(ROOT, f), "utf8");
/** Code only: a comment may name the thing it forbids. */
const code = (f: string) =>
  source(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const holding = (re: RegExp) => ASSISTANT.filter((f) => re.test(code(f)));

const IMPORT =
  /(?:import|export)\s+(type\s+)?([^'"]*?)\s*from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(ROOT, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(join(ROOT, from)), spec);
  else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")])
    if (existsSync(c) && statSync(c).isFile()) return rel(c);
  return null;
}

describe("the assistant's files", () => {
  test("are all found, so the scans below are scanning something", () => {
    expect(ASSISTANT.length).toBeGreaterThanOrEqual(12);
    for (const f of [STORE, READS, MODEL, "src/server/assistant/brain.server.ts"])
      expect(ASSISTANT).toContain(f);
  });
});

describe("it cannot write", () => {
  test("only the store writes, it only inserts, and only into the assistant's own four tables", () => {
    expect(holding(/\.(insert|upsert|update|delete)\(/)).toEqual([STORE]);
    const store = code(STORE);
    expect(store).not.toMatch(/\.(upsert|update|delete|rpc)\(/);
    const tables = [...store.matchAll(/\.from\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThan(0);
    expect([...new Set(tables)].sort()).toEqual([
      "assistant_conversations",
      "assistant_messages",
      "assistant_requests",
      "assistant_tool_calls",
    ]);
    // No table name is built at run time.
    expect(store).not.toMatch(/\.from\((?!")/);
  });

  test("the only other tables it names are read, with select and nothing else", () => {
    expect(holding(/\.from\(/).sort()).toEqual([READS, STORE].sort());
    const reads = code(READS);
    const named = [...reads.matchAll(/\.from\("([^"]+)"\)\s*\.(\w+)\(/g)].map((m) => [m[1], m[2]]);
    expect(named).toEqual([
      ["quote_service_map", "select"],
      ["service_holds", "select"],
    ]);
  });

  test("no database function, no privileged client, no secret and no network call of its own", () => {
    expect(holding(/\.rpc\(/)).toEqual([]);
    expect(holding(/supabaseAdmin|client\.server|service_role/i)).toEqual([]);
    expect(holding(/process\.env|import\.meta\.env/)).toEqual([]);
    expect(holding(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/)).toEqual([]);
  });

  test("it never calls a changing method on the appointments client, and the client it is given has none", async () => {
    expect(holding(/\.(updateAppointment|deleteEvent)\(/)).toEqual([]);
    let touched = 0;
    const real = {
      listEvents: async () => [],
      getContact: async () => null,
      vehicleFieldId: async () => null,
      searchConversations: async () => [],
      listMessages: async () => [],
      updateAppointment: async () => {
        touched++;
      },
      deleteEvent: async () => {
        touched++;
      },
    } satisfies Crm;
    const safe = lookOnly(real);
    await expect(safe.updateAppointment("a", { appointmentStatus: "confirmed" })).rejects.toThrow(
      /cannot change an appointment/,
    );
    await expect(safe.deleteEvent("a")).rejects.toThrow(/cannot delete an appointment/);
    expect(touched).toBe(0);
    expect(await safe.listEvents(0, 1)).toEqual([]);
    // Every use of the client in the live reads goes through lookOnly.
    expect(code(READS).match(/crm\(\)/g)?.length).toBe(
      code(READS).match(/lookOnly\(crm\(\)\)/g)?.length,
    );
  });
});

describe("it cannot send", () => {
  test("no assistant file names the send gate, its list, a message provider or a channel", () => {
    expect(
      holding(
        /send-gate|SEND_ALLOWLIST|clearSms|postSms|sendEmail|clearEmail|resend|twilio|leadconnector|\bsms\b|whatsapp|telegram|OWNER_SMS|RESEND_API_KEY/i,
      ),
    ).toEqual([]);
  });

  test("no assistant file names a send, payment, booking or sign-in module", () => {
    expect(
      holding(
        /inbox-send|quote-send|quote-token|customer-sms|owner-sms|owner-nudge|nudge-run|wave-write|login\.server|send-booking-email|request-quote|quote-request\.server|booking-rules|jobs\.server|jobs\.functions/,
      ),
    ).toEqual([]);
  });
});

describe("what it is allowed to import", () => {
  // Everything the assistant takes from the rest of the app, name by name.
  // Adding to this list is a decision: each name must be a read.
  const ALLOWED: Record<string, string[]> = {
    "@/server/owner/calendar.server": ["listCalendar"],
    "@/server/owner/requests.server": ["listRequests"],
    "@/server/owner/wave.server": ["readWaveCatalogUnnoted"],
    "@/server/owner/crm.server": ["Crm"],
    "@/server/owner/guard.server": ["assertOwner", "crmFromEnv"],
    "@/integrations/supabase/auth-middleware": ["requireSupabaseAuth"],
    "@/integrations/supabase/types": ["Database"],
    "@/lib/owner/quotes": [
      "CatalogProduct",
      "MapRow",
      "SIZES",
      "SIZE_LABELS",
      "VehicleSize",
      "buildDraftLines",
      "formatCents",
      "guessSize",
      "splitServices",
      "totals",
    ],
    "@/lib/owner/holds": ["ServiceHold", "heldBy", "holdLine", "toHolds"],
    "@/lib/owner/calendar": ["validCalendarDate", "workingMonday"],
    "@/lib/owner/time": ["OWNER_TZ", "addDays", "nyInstant"],
    "@/lib/owner/types": ["OwnerRequest"],
    "@/lib/owner/head": ["ownerHeadMeta"],
    "@/lib/owner/use-online": ["useOnline"],
  };
  const PACKAGES = [
    "@lovable.dev/ai-gateway",
    "@supabase/supabase-js",
    "@tanstack/react-query",
    "@tanstack/react-router",
    "@tanstack/react-start",
    "react",
    "zod",
  ];
  const inside = (spec: string, from: string) => {
    const to = resolveImport(from, spec);
    return to !== null && ASSISTANT.includes(to);
  };

  test("every import from outside the assistant is on the list, by name", () => {
    const seen: Record<string, Set<string>> = {};
    for (const f of ASSISTANT)
      for (const m of source(f).matchAll(IMPORT)) {
        const spec = m[3] ?? m[4] ?? "";
        if (inside(spec, f) || spec === "./OwnerShell") continue;
        if (!spec.startsWith("@/") && !spec.startsWith(".")) {
          expect({ f, spec, known: PACKAGES.includes(spec) }).toEqual({ f, spec, known: true });
          continue;
        }
        // A dynamic import takes a whole module, so none is allowed from outside.
        expect({ f, spec, dynamic: m[4] !== undefined }).toEqual({ f, spec, dynamic: false });
        const names = (m[2] ?? "")
          .replace(/[{}]/g, "")
          .split(",")
          .map(
            (n) =>
              n
                .trim()
                .replace(/^type\s+/, "")
                .split(/\s+as\s+/)[0] ?? "",
          )
          .filter(Boolean);
        (seen[spec] ??= new Set()).add("");
        for (const n of names) seen[spec]!.add(n);
      }
    const found = Object.fromEntries(
      Object.entries(seen).map(([spec, names]) => [spec, [...names].filter(Boolean).sort()]),
    );
    const allowed = Object.fromEntries(Object.entries(ALLOWED).map(([k, v]) => [k, [...v].sort()]));
    expect(found).toEqual(allowed);
  });

  test("the model is reached from one file only", () => {
    expect(holding(/@lovable\.dev\/ai-gateway/)).toEqual([MODEL]);
  });

  test("the brain knows nothing about how a message arrived", () => {
    const brain = source("src/server/assistant/brain.server.ts");
    expect(brain).not.toMatch(/@tanstack|createServerFn|getRequest|requireSupabaseAuth|react/);
    expect(brain).not.toMatch(/lib\/owner\/|components\/|routes\//);
    // And it holds no client of its own: everything arrives as a port.
    expect(brain).not.toMatch(/supabase|crm/i);
  });

  test("nothing it can reach by following imports is a send, payment or booking path", () => {
    const FORBIDDEN =
      /send-gate\.server|send-refusals|inbox-send|quote-send|quote-token|customer-sms|owner-sms|owner-nudge|nudge-run|wave-write|login\.server|send-booking-email|request-quote|quote-request\.server|booking-rules|jobs\.server|jobs\.functions|scheduled-run/;
    const seen = new Set<string>();
    const stack = [...ASSISTANT];
    while (stack.length) {
      const f = stack.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      expect({ f, bad: FORBIDDEN.test(f) }).toEqual({ f, bad: false });
      for (const m of source(f).matchAll(IMPORT)) {
        const spec = m[3] ?? m[4] ?? "";
        // The one known side road: the price list reader can note Wave's
        // health, which is a write. The assistant's entry never takes it (next
        // test), so it is not followed here.
        if (f === "src/server/owner/wave.server.ts" && /wave-health\.server/.test(spec)) continue;
        const to = resolveImport(f, spec);
        if (to) stack.push(to);
      }
    }
    expect(seen.size).toBeGreaterThan(ASSISTANT.length);
  });

  test("its price list read leaves no health note behind", () => {
    const wave = source("src/server/owner/wave.server.ts");
    // It hands the reader its own deps, and a read given deps returns before any note is written.
    expect(wave).toMatch(
      /export async function readWaveCatalogUnnoted\(\)[^{]*\{\s*return loadWaveCatalog\(depsFromEnv\(\)\);\s*\}/,
    );
    expect(wave).toMatch(/async function noted<T>\([\s\S]*?\{\s*if \(deps\) return run\(\);/);
    // Wave itself can only be read: every document must be a query.
    expect(wave).toMatch(/assertReadOnly/);
  });
});

describe("the registry", () => {
  test("permission classes are exactly read, confirm and never", () => {
    expect([...PERMISSIONS]).toEqual(["read", "confirm", "never"]);
  });

  test("in this build every tool is read, and only read may run", () => {
    expect(TOOLS.map((t) => [t.name, t.permission])).toEqual([
      ["calendar_for", "read"],
      ["unconfirmed_upcoming", "read"],
      ["price_for", "read"],
    ]);
    expect([...RUNNABLE]).toEqual(["read"]);
  });

  test("every tool has a unique name, a one-line description, a schema and a closed parameter shape", () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    for (const t of TOOLS) {
      expect(t.name).toMatch(/^[a-z_]+$/);
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.description).not.toContain("\n");
      expect(typeof t.schema.safeParse).toBe("function");
      expect(t.parameters["additionalProperties"]).toBe(false);
    }
  });

  test("tools are run from one place, and the brain never runs one itself", () => {
    expect(holding(/\.run\(/)).toEqual(["src/server/assistant/registry.server.ts"]);
    expect(holding(/\brunTool\(/).sort()).toEqual([
      "src/server/assistant/brain.server.ts",
      "src/server/assistant/registry.server.ts",
    ]);
  });

  test("a tool file takes its data from the reads port and imports no reader of its own", () => {
    for (const f of ASSISTANT.filter((x) => x.includes("/tools/")))
      expect({ f, bad: /@\/server\/|supabase/.test(source(f)) }).toEqual({ f, bad: false });
  });
});
