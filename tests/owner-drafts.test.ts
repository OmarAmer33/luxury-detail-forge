import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createDebouncedSaver,
  draftFingerprint,
  mayClearDraft,
  parseDraftRow,
  shouldSaveDraft,
} from "../src/lib/owner/quote-drafts";
import {
  addLine,
  buildDraftLines,
  FORBIDDEN_TAX_IDS,
  quoteHash,
  requestToInquiry,
  setPrice,
  setQuantity,
  type MapRow,
  type QuoteLine,
} from "../src/lib/owner/quotes";
import {
  consumeSendToken,
  mintSendToken,
  type TokenStore,
} from "../src/server/owner/quote-token.server";
import { listRequests } from "../src/server/owner/requests.server";
import type { Crm } from "../src/server/owner/crm.server";

const ROOT = resolve(import.meta.dir, "..");
const MAP: MapRow[] = [
  {
    service: "Full Detail",
    size: "car",
    pricing_mode: "auto",
    wave_product_id:
      "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2OTg3",
    label: null,
  },
];

/** What the database hands back: JSON through jsonb, timestamps as strings. */
function throughDb(inquiryId: string, size: string | null, lines: QuoteLine[]) {
  return {
    inquiry_id: inquiryId,
    size,
    lines: JSON.parse(JSON.stringify(lines)) as unknown,
    updated_at: "2026-12-06 18:00:00+00",
  };
}

function editedDraft(): QuoteLine[] {
  let ls = buildDraftLines("Full Detail", "car", MAP);
  ls = addLine(ls, "Engine bay");
  ls = setPrice(ls, "l2", "120.50");
  ls = setQuantity(ls, "l1", 2);
  ls = addLine(ls, "Headliner");
  return ls; // l3 still "Price needed"
}

test("a draft round-trips exactly: size, added lines, typed prices, price-needed lines", () => {
  const lines = editedDraft();
  const back = parseDraftRow(throughDb("inq-1", "car", lines));
  expect(back).toEqual({
    inquiryId: "inq-1",
    size: "car",
    lines,
    updatedAt: "2026-12-06T18:00:00.000Z",
  });
  expect(back?.lines[2]?.unitCents).toBeNull();
});

test("a stored draft carrying a forbidden tax or bad data is refused, not half-restored", () => {
  const bad = editedDraft().map((l) => ({ ...l, taxId: FORBIDDEN_TAX_IDS[0]! }));
  expect(parseDraftRow(throughDb("inq-1", "car", bad))).toBeNull();
  expect(
    parseDraftRow({ inquiry_id: "x", size: "huge", lines: [], updated_at: "2026-12-06T00:00:00Z" }),
  ).toBeNull();
});

function fakeTimers() {
  let fn: (() => void) | null = null;
  return {
    timers: {
      set: (f: () => void) => {
        fn = f;
        return 1;
      },
      clear: () => {
        fn = null;
      },
    },
    fire: () => {
      const f = fn;
      fn = null;
      f?.();
    },
    armed: () => fn !== null,
  };
}

test("debounce coalesces rapid edits and saves the last one", async () => {
  const saves: number[] = [];
  const t = fakeTimers();
  const s = createDebouncedSaver<number>(
    async (v) => {
      saves.push(v);
    },
    { timers: t.timers },
  );
  s.push(1);
  s.push(2);
  s.push(3);
  expect(saves).toEqual([]);
  t.fire();
  await s.flush();
  expect(saves).toEqual([3]);
});

test("closing the sheet before the delay still saves the last edit", async () => {
  const saves: number[] = [];
  const t = fakeTimers();
  const s = createDebouncedSaver<number>(
    async (v) => {
      saves.push(v);
    },
    { timers: t.timers },
  );
  s.push(1);
  s.push(2);
  await s.flush(); // sheet closed / phone pocketed
  expect(saves).toEqual([2]);
  expect(t.armed()).toBe(false);
  expect(s.hasPending()).toBe(false);
});

test("an edit made while a save is in flight is saved after it, never lost", async () => {
  const saves: number[] = [];
  let release: () => void = () => {};
  const t = fakeTimers();
  const s = createDebouncedSaver<number>(
    (v) =>
      new Promise<void>((r) => {
        saves.push(v);
        release = r;
      }),
    { timers: t.timers },
  );
  s.push(1);
  const first = s.flush();
  await Promise.resolve();
  s.push(2);
  const second = s.flush();
  release();
  await first;
  await Promise.resolve();
  release();
  await second;
  expect(saves).toEqual([1, 2]);
});

test("a failed save keeps the edit and retries it", async () => {
  const saves: number[] = [];
  let fail = true;
  const s = createDebouncedSaver<number>(
    async (v) => {
      if (fail) throw new Error("offline");
      saves.push(v);
    },
    { timers: fakeTimers().timers },
  );
  s.push(7);
  await s.flush();
  expect(s.hasPending()).toBe(true);
  fail = false;
  await s.flush();
  expect(saves).toEqual([7]);
});

test("a restored draft produces the same send token binding as one built in one sitting", async () => {
  const email = "customer@example.com";
  const oneSitting = editedDraft().map((l) =>
    l.unitCents === null ? { ...l, unitCents: 9000, source: "owner" as const } : l,
  );
  // Same work, but saved halfway, closed, restored, then finished.
  const half = parseDraftRow(throughDb("inq-1", "car", editedDraft()))!;
  const finished = setPrice(half.lines, "l3", "90");
  const restored = parseDraftRow(throughDb("inq-1", "car", finished))!.lines;
  const h1 = await quoteHash(oneSitting, email);
  const h2 = await quoteHash(restored, email);
  expect(h2).toBe(h1);

  const rows = new Map<string, { o: string; h: string; used: boolean }>();
  const store: TokenStore = {
    async insert(r) {
      rows.set("t", { o: r.ownerId, h: r.quoteHash, used: false });
      return "t";
    },
    async consume({ id, ownerId, quoteHash }) {
      const r = rows.get(id);
      if (!r || r.used || r.o !== ownerId || r.h !== quoteHash) return false;
      r.used = true;
      return true;
    },
  };
  const token = await mintSendToken(store, "owner", h1);
  expect(await consumeSendToken(store, { id: token, ownerId: "owner", quoteHash: h2 })).toBe(true);
});

test("drafts are owner-scoped under row-level security for every action", () => {
  const sql = readFileSync(join(ROOT, "drizzle/migrations/0004_quote_drafts.sql"), "utf8");
  expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
  expect(sql).toContain("PRIMARY KEY (owner_id, inquiry_id)");
  for (const cmd of ["SELECT", "INSERT", "UPDATE", "DELETE"])
    expect(sql).toMatch(
      new RegExp(
        `FOR ${cmd} TO authenticated[\\s\\S]*?owner_id = \\(SELECT auth\\.uid\\(\\)\\) AND \\(SELECT public\\.is_owner\\(\\)\\)`,
      ),
    );
  expect(sql).not.toMatch(/TO anon/);
});

test("waiting requests carry the customer's email from the contact record", async () => {
  const now = Date.parse("2026-12-06T17:00:00Z");
  const ev = (id: string, contactId: string) => ({
    id,
    contactId,
    title: "Website request — Full Detail (approx. 3 hrs) — Jane Smith",
    appointmentStatus: "new",
    startTime: "2026-12-08T15:00:00Z",
    endTime: "2026-12-08T15:30:00Z",
    dateAdded: "2026-12-06T16:00:00Z",
  });
  const crm = {
    listEvents: async () => [ev("a", "c1"), ev("b", "c2")],
    getContact: async (id: string) =>
      id === "c1"
        ? { email: "jane@example.com", phone: "+15550100000" }
        : { phone: "+15550100001" },
    vehicleFieldId: async () => null,
  } as unknown as Crm;
  const rs = await listRequests(crm, now);
  expect(rs.map((r) => r.email)).toEqual(["jane@example.com", null]);
  expect(requestToInquiry(rs[0]!).email).toBe("jane@example.com");
  expect(requestToInquiry(rs[1]!).email).toBeNull();
});

test("opening a quote sheet and closing it untouched saves nothing", () => {
  const opened = { size: null, lines: [] as QuoteLine[] };
  const last = { exists: false, print: draftFingerprint(opened) };
  // Re-rendering the same untouched value, however many times, is not an edit.
  expect(shouldSaveDraft(last, { size: null, lines: [] })).toBe(false);
  expect(shouldSaveDraft(last, opened)).toBe(false);
});

test("a draft is created by the first real input: a size, a line or a typed price", () => {
  const last = { exists: false, print: draftFingerprint({ size: null, lines: [] }) };
  expect(shouldSaveDraft(last, { size: "suv", lines: [] })).toBe(true);
  const line = addLine([], "Engine bay");
  expect(shouldSaveDraft(last, { size: null, lines: line })).toBe(true);
  expect(shouldSaveDraft(last, { size: null, lines: setPrice(line, line[0]!.key, "150.00") })).toBe(
    true,
  );
});

test("reopening a stored draft untouched does not rewrite it; an edit does", () => {
  const lines = editedDraft();
  const last = { exists: true, print: draftFingerprint({ size: "car", lines }) };
  expect(shouldSaveDraft(last, { size: "car", lines: [...lines] })).toBe(false);
  expect(shouldSaveDraft(last, { size: "car", lines: [] })).toBe(true);
});

test("a draft holding a price he typed is still kept for good", () => {
  const line = addLine([], "Ceramic top-up");
  const lines = setPrice(line, line[0]!.key, "250.00");
  const draft = { lines, updatedAt: "2020-01-01T00:00:00Z" };
  for (const reason of ["sent", "declined", "stale"] as const)
    expect(mayClearDraft(draft, reason, Date.parse("2026-12-07T12:00:00Z"))).toBe(false);
});
