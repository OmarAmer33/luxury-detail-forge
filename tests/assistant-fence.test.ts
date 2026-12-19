// What the assistant can and cannot touch. This file is the fence: it reads
// the assistant's own source and fails if any of it reaches a message
// provider, the send gate, money, or a write outside the short list below.
//
// The classes are about whether a thing can be taken back:
// - act: runs with no prompt. It may change this app's own records, a job's
//   status, and time blocked out with nobody attached. Never a customer's
//   appointment, never a message, never money. Every change has its reversal.
// - confirm: a customer's appointment. Run only after his yes.
// - never: no code behind it at all. Same idea as tests/send-allowlist.test.ts:
// one door, held shut by a test that scans the code. If this starts failing,
// fix the code, never the test.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { PERMISSIONS } from "../src/lib/assistant/contract";
import { TOOLS, runTool } from "../src/server/assistant/registry.server";
import { NEVER_TOOLS } from "../src/server/assistant/tools/never.server";
import { fakeActs, fakeReads, memory, NOW } from "./assistant-kit";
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
const WRITES = "src/server/assistant/writes.server.ts";
const REGISTRY = "src/server/assistant/registry.server.ts";
const BRAIN = "src/server/assistant/brain.server.ts";
const CALENDAR_TOOLS = "src/server/assistant/tools/appointments.server.ts";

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
    for (const f of [STORE, READS, MODEL, WRITES, REGISTRY, BRAIN, CALENDAR_TOOLS])
      expect(ASSISTANT).toContain(f);
  });
});

describe("what it can write", () => {
  test("only the store writes its own records: inserts, and one update that marks a kept item removed", () => {
    expect(holding(/\.(insert|upsert|update|delete)\(/)).toEqual([STORE]);
    const store = code(STORE);
    expect(store).not.toMatch(/\.(upsert|rpc)\(/);
    expect(store.match(/\.delete\(/g)?.length).toBe(1);
    expect(store).toMatch(/\.from\("assistant_undo_claims"\)[\s\S]*?\.delete\(/);
    const updates = [...store.matchAll(/\.from\("([^"]+)"\)\s*\.update\(\{\s*(\w+)/g)].map((m) => [
      m[1],
      m[2],
    ]);
    expect(updates).toEqual([["assistant_kept", "removed_at"]]);
    expect(store.match(/\.update\(/g)?.length).toBe(1);
    const tables = [...store.matchAll(/\.from\("([^"]+)"\)/g)].map((m) => m[1]);
    expect([...new Set(tables)].sort()).toEqual([
      "assistant_actions",
      "assistant_confirmations",
      "assistant_conversations",
      "assistant_kept",
      "assistant_messages",
      "assistant_requests",
      "assistant_tool_calls",
      "assistant_undo_claims",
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
      ["jobs", "select"],
    ]);
  });

  test("outside its own records it changes things from one file, through a short named list", () => {
    // Database functions: two, both about a job's status, and nowhere else.
    expect(holding(/\.rpc\(/)).toEqual([WRITES]);
    const writes = code(WRITES);
    expect([...writes.matchAll(/\.rpc\("([^"]+)"/g)].map((m) => m[1])).toEqual([
      "assistant_finish_job",
      "assistant_reopen_job",
    ]);
    expect(writes).not.toMatch(/\.rpc\((?!")/);
    expect(writes).not.toMatch(/\.from\(/);
    // Changing calls on the appointments client: only here.
    expect(holding(/\.(updateAppointment|deleteEvent|createAppointment|createBlock)\(/)).toEqual([
      WRITES,
    ]);
    expect(holding(/supabaseAdmin|client\.server|service_role/i)).toEqual([
      "src/lib/owner/assistant.functions.ts",
    ]);
    const adapter = code("src/lib/owner/assistant.functions.ts");
    expect(adapter.match(/await assertOwner\(context\.supabase\);/g)?.length).toBe(2);
    expect(
      adapter.match(/await import\("@\/integrations\/supabase\/client\.server"\)/g)?.length,
    ).toBe(2);
    expect(adapter).toMatch(
      /assertOwner\(context\.supabase\);\s*const \{ supabaseAdmin \} = await import/,
    );
    expect(adapter.match(/dbStore\(supabaseAdmin, context\.userId\)/g)?.length).toBe(2);
    expect(holding(/process\.env|import\.meta\.env/)).toEqual([]);
    expect(holding(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/)).toEqual([]);
  });

  test("the reversible half of that file never touches a customer's appointment", () => {
    const writes = code(WRITES);
    const acts = writes.slice(
      writes.indexOf("export function liveActs"),
      writes.indexOf("export function liveCalendar"),
    );
    const calendar = writes.slice(writes.indexOf("export function liveCalendar"));
    expect(acts.length).toBeGreaterThan(200);
    // A job's status, and blocked time with nobody attached. Nothing else.
    expect(acts).not.toMatch(
      /updateAppointment|createAppointment|searchContacts|getContact|listMessages/,
    );
    expect(
      [...acts.matchAll(/\.(\w+)\(/g)]
        .map((m) => m[1])
        .filter((n) => /Block|Event|Appointment|rpc/.test(n ?? ""))
        .sort(),
    ).toEqual(["createBlock", "deleteEvent", "listBlocks", "rpc", "rpc"].sort());
    // The one delete is of blocked time only: it is checked against the list of blocks first.
    expect(acts).toMatch(
      /listBlocks\([\s\S]*?if \(!blocks\.some\(\(b\) => b\.id === id\)\)\s*throw[\s\S]*?deleteEvent\(id\)/,
    );
    // The customer half is the only place an appointment is made, moved or removed.
    expect(calendar).toMatch(/createAppointment/);
    expect(calendar).toMatch(/updateAppointment/);
    expect(calendar).not.toMatch(/\.rpc\(/);
  });

  test("the appointments client builds no appointment write itself: it hands each one to the write module", () => {
    const crm = code("src/server/owner/crm.server.ts");
    expect(crm).not.toMatch(/calendars\/events\/appointments/);
    expect(crm).toMatch(/writes\.create\(input\)/);
    expect(crm).toMatch(/writes\.update\(id, patch\)/);
    expect(crm).toMatch(/writes\.remove\(id\)/);
    // Booking through the assistant names its status where it is called.
    expect(code(WRITES)).toMatch(/createAppointment\(\{[^}]*appointmentStatus: "confirmed"/);
    expect(code(WRITES)).toMatch(/updateAppointment\(id, \{[^}]*appointmentStatus: status/);
  });

  test("a look-up is given an appointments client with every changing call taken out", async () => {
    let touched = 0;
    const bump = async () => {
      touched++;
      return "x";
    };
    const real = {
      listEvents: async () => [],
      getContact: async () => null,
      vehicleFieldId: async () => null,
      searchConversations: async () => [],
      listMessages: async () => [],
      searchContacts: async () => [],
      listBlocks: async () => [],
      updateAppointment: async () => void touched++,
      deleteEvent: async () => void touched++,
      createAppointment: bump,
      createBlock: bump,
    } satisfies Crm;
    const safe = lookOnly(real);
    await expect(safe.updateAppointment("a", { appointmentStatus: "confirmed" })).rejects.toThrow(
      /cannot change an appointment/,
    );
    await expect(safe.deleteEvent("a")).rejects.toThrow(/cannot delete an appointment/);
    await expect(
      safe.createAppointment({
        contactId: "c",
        startTime: "",
        endTime: "",
        title: "",
        appointmentStatus: "confirmed",
      }),
    ).rejects.toThrow(/cannot book an appointment/);
    await expect(safe.createBlock({ startTime: "", endTime: "", title: "" })).rejects.toThrow(
      /cannot block out time/,
    );
    expect(touched).toBe(0);
    expect(await safe.listEvents(0, 1)).toEqual([]);
    // Every use of the client in the live reads goes through lookOnly.
    expect(code(READS).match(/crm\(\)/g)?.length).toBe(
      code(READS).match(/lookOnly\(crm\(\)\)/g)?.length,
    );
    // Every method that is not a read is one lookOnly takes out.
    const changing = Object.keys(real).filter((k) => !/^(list|get|search|vehicleFieldId)/.test(k));
    expect(changing.sort()).toEqual([
      "createAppointment",
      "createBlock",
      "deleteEvent",
      "updateAppointment",
    ]);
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
    "@/server/owner/requests.server": ["listRequests", "customerEvents", "enrich"],
    "@/server/owner/inbox.server": ["listConversations"],
    "@/server/owner/wave.server": [
      "readWaveCatalogUnnoted",
      "readWaveBooksUnnoted",
      "readWaveInvoicesUnnoted",
      "WaveOwed",
    ],
    "@/lib/owner/inbox": [
      "Conversation",
      "Message",
      "cleanReply",
      "normalizeMessage",
      "standingOf",
      "waitingLabel",
      "waitingMinutes",
    ],
    "@/lib/owner/wave-map": ["WaveBooks", "waveCents"],
    "@/lib/owner/customer": ["customerKey"],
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
      "quoteState",
      "splitServices",
      "totals",
    ],
    "@/lib/owner/holds": ["ServiceHold", "heldBy", "holdLine", "toHolds"],
    "@/lib/owner/calendar": ["validCalendarDate", "workingMonday"],
    "@/lib/owner/time": ["OWNER_TZ", "addDays", "nyInstant", "nyWall"],
    "@/lib/owner/types": ["OwnerRequest"],
    "@/lib/owner/head": ["ownerHeadMeta"],
    "@/lib/owner/use-online": ["useOnline"],
    "@/lib/owner/use-live-clock": ["useLiveClock"],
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
        const serverStore =
          f === "src/lib/owner/assistant.functions.ts" &&
          spec === "@/integrations/supabase/client.server";
        if (serverStore) continue;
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
  const acts = TOOLS.filter((t) => t.permission === "act");
  const changing = acts.filter((t) => t.changes);
  const turn = {
    conversationId: "c",
    messageId: "m",
    ownerId: "00000000-0000-4000-8000-0000000000aa",
  };
  const src = (t: { name: string }) =>
    ASSISTANT.filter((f) => f.includes("/tools/")).find((f) =>
      new RegExp(`name: "${t.name}"`).test(source(f)),
    );

  test("permission classes are exactly act, confirm and never", () => {
    expect([...PERMISSIONS]).toEqual(["act", "confirm", "never"]);
  });

  test("the class of every tool, written out: changing one is a decision, not an edit", () => {
    expect(
      TOOLS.map((t) => [t.name, t.permission, t.permission === "act" ? t.changes : null]),
    ).toEqual([
      ["calendar_for", "act", false],
      ["unconfirmed_upcoming", "act", false],
      ["price_for", "act", false],
      ["waiting_on_reply", "act", false],
      ["has_replied", "act", false],
      ["money_owed", "act", false],
      ["money_taken", "act", false],
      ["customer_history", "act", false],
      ["kept_for_me", "act", false],
      ["add_customer_note", "act", true],
      ["set_reminder", "act", true],
      ["draft_reply", "act", true],
      ["mark_job_finished", "act", true],
      ["block_time", "act", true],
      ["book_appointment", "confirm", null],
      ["move_appointment", "confirm", null],
      ["cancel_appointment", "confirm", null],
      ["move_money_out", "never", null],
      ["change_price_list", "never", null],
      ["change_automatic_messages", "never", null],
      ["change_texting_registration", "never", null],
      ["delete_customer", "never", null],
    ]);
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

  test("every act that changes something has its reversal registered, and one that changes nothing has none", () => {
    expect(changing.length).toBe(5);
    for (const t of acts) {
      const keys = Object.keys(t);
      if (t.changes) {
        expect({ t: t.name, reverse: typeof t.reverse }).toEqual({
          t: t.name,
          reverse: "function",
        });
        expect(typeof t.undoSchema.safeParse).toBe("function");
        // The undo it hands back is one its own reversal accepts.
        expect(source(src(t)!)).toMatch(/async reverse\(/);
      } else expect(keys.filter((k) => /reverse|undo|execute|preview/.test(k))).toEqual([]);
    }
  });

  test("an act cannot reach a customer: no act tool's file knows the calendar writes, and its context has none", () => {
    for (const t of acts) {
      const f = src(t)!;
      expect({
        f,
        calendar:
          /ctx\.calendar|calendar\.(book|move|cancel)|ConfirmContext|CalendarWrites|ConfirmTool/.test(
            code(f),
          ),
      }).toEqual({
        f,
        calendar: false,
      });
    }
    // The three calendar tools live in a file of their own, and every tool in it is confirm.
    expect(TOOLS.filter((t) => src(t) === CALENDAR_TOOLS).map((t) => t.permission)).toEqual([
      "confirm",
      "confirm",
      "confirm",
    ]);
    const registry = code(REGISTRY);
    const actContext = registry.slice(
      registry.indexOf("export type ActContext"),
      registry.indexOf("export type ConfirmContext"),
    );
    expect(actContext).not.toMatch(/calendar/i);
    // The calendar port is handed over in exactly one place: inside runHeld.
    expect(registry.match(/ports\.calendar/g)?.length).toBe(1);
    const held = registry.slice(
      registry.indexOf("export async function runHeld"),
      registry.indexOf("async function undoLast"),
    );
    expect(held).toMatch(/calendar: ports\.calendar/);
    // No tool file names a messaging word at all (the send fence above covers every file).
  });

  test("an act cannot reach a customer, run for real: every changing act, with a calendar that counts", async () => {
    let touched = 0;
    const calendar = {
      book: async () => {
        touched++;
        return "x";
      },
      move: async () => void touched++,
      cancel: async () => void touched++,
    };
    const samples: Record<string, unknown> = {
      add_customer_note: { name: "Maria Lopez", note: "Likes the car back by noon" },
      set_reminder: { what: "Order pads", date: "2026-12-22", time: "09:30" },
      draft_reply: { name: "Maria Lopez", text: "Tuesday is fine." },
      mark_job_finished: { name: "Maria Lopez" },
      block_time: { date: "2026-12-22", from: "13:00", to: "15:00", why: "Dentist" },
    };
    expect(Object.keys(samples).sort()).toEqual(changing.map((t) => t.name).sort());
    for (const t of changing) {
      const store = memory();
      const out = await runTool(
        t.name,
        samples[t.name],
        turn,
        { now: NOW, reads: fakeReads(), acts: fakeActs(), calendar },
        store,
      );
      expect({ t: t.name, did: out.did.length }).toEqual({ t: t.name, did: 1 });
      expect(store.actions).toHaveLength(1);
    }
    expect(touched).toBe(0);
  });

  test("a confirm tool asked for by the model is looked at and held, never run", async () => {
    let touched = 0;
    const calendar = {
      book: async () => {
        touched++;
        return "x";
      },
      move: async () => void touched++,
      cancel: async () => void touched++,
    };
    const store = memory();
    const out = await runTool(
      "cancel_appointment",
      { name: "Maria Lopez", date: null },
      turn,
      { now: NOW, reads: fakeReads(), acts: fakeActs(), calendar },
      store,
    );
    expect(out.outcome).toBe("held");
    expect(touched).toBe(0);
    expect(store.calls.map((c) => [c.tool, c.permission, c.outcome])).toEqual([
      ["cancel_appointment", "confirm", "held"],
    ]);
    // Held changes are run from one place, after his yes and nowhere else.
    expect(holding(/\brunHeld\(/).sort()).toEqual([BRAIN, REGISTRY].sort());
    const brain = code(BRAIN);
    expect(brain.match(/\brunHeld\(/g)?.length).toBe(1);
    const at = (text: string) => brain.indexOf(text);
    expect(at('if (kind === "yes")')).toBeGreaterThan(0);
    expect(at("runHeld(")).toBeGreaterThan(at('if (kind === "yes")'));
    expect(at("runHeld(")).toBeLessThan(at("await model("));
    // And yes is his own word, checked by code: the model is not asked.
    expect(brain).toMatch(/const yes = isYes\(said\);/);
    expect(brain.indexOf("isYes(said)")).toBeLessThan(brain.indexOf("await model("));
  });

  test("a never tool refuses with its reason, is recorded, and has nothing behind it to run", async () => {
    expect(NEVER_TOOLS.map((t) => t.name)).toEqual([
      "move_money_out",
      "change_price_list",
      "change_automatic_messages",
      "change_texting_registration",
      "delete_customer",
    ]);
    for (const t of NEVER_TOOLS) {
      expect(Object.keys(t).filter((k) => /run|execute|preview|reverse/.test(k))).toEqual([]);
      expect(t.reason.length).toBeGreaterThan(40);
      const store = memory();
      const acts = fakeActs();
      const out = await runTool(
        t.name,
        { anything: true },
        turn,
        {
          now: NOW,
          reads: fakeReads(),
          acts,
          calendar: { book: async () => "x", move: async () => {}, cancel: async () => {} },
        },
        store,
      );
      expect(out.outcome).toBe("refused");
      expect(out.never).toBe(t.reason);
      expect(acts.log).toEqual([]);
      expect(store.calls).toHaveLength(1);
      expect(store.calls[0]).toMatchObject({
        permission: "never",
        outcome: "refused",
        error: t.reason,
      });
    }
    // The file that holds them imports nothing that could act.
    expect(source("src/server/assistant/tools/never.server.ts")).not.toMatch(
      /from ["'].*(?:reads|writes|store)/,
    );
  });

  test("tools are run from one place, and the brain never runs one itself", () => {
    expect(holding(/\.(run|execute|preview)\(|\btool\.reverse\(/)).toEqual([REGISTRY]);
    expect(holding(/\brunTool\(/).sort()).toEqual([BRAIN, REGISTRY].sort());
  });

  test("undo takes nothing from the model: what to take back comes from the ledger alone", () => {
    const registry = code(REGISTRY);
    expect(registry).toMatch(
      /if \(name === UNDO\) return undoLast\(turn, ports, store, tools, write\);/,
    );
    const undo = registry.slice(registry.indexOf("async function undoLast"));
    expect(undo).not.toMatch(/rawArgs/);
    expect(undo).toMatch(/store\.lastActions\(turn\.conversationId, turn\.ownerId\)/);
    // Only a reversible act the registry itself holds is ever reversed.
    expect(undo).toMatch(
      /action\.permission !== "act" \|\| !tool \|\| tool\.permission !== "act" \|\| !tool\.changes/,
    );
    // The ledger is written in the registry and nowhere else.
    expect(holding(/\.recordAction\(/)).toEqual([REGISTRY]);
    expect(holding(/\.recordUndone\(/)).toEqual([REGISTRY]);
  });

  test("a tool file takes its data from the ports it is handed and imports no reader or writer of its own", () => {
    for (const f of ASSISTANT.filter((x) => x.includes("/tools/")))
      expect({
        f,
        bad: /@\/server\/|supabase|writes\.server|store\.server/.test(source(f)),
      }).toEqual({ f, bad: false });
  });
});
