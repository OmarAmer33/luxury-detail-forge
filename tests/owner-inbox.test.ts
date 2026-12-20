import { afterEach, expect, mock, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  addLine,
  buildDraftLines,
  setPrice,
  type MapRow,
  type QuoteLine,
} from "../src/lib/owner/quotes";
import { mayClearDraft, ownerPriceRecords, STALE_DRAFT_DAYS } from "../src/lib/owner/quote-drafts";
import { partitionStale } from "../src/server/owner/drafts.server";
import {
  isOverdue,
  normalizeConversation,
  openQuoteFor,
  replyUrgency,
  sortConversations,
  waitingLabel,
  waitingMinutes,
  type Conversation,
} from "../src/lib/owner/inbox";

const ROOT = resolve(import.meta.dir, "..");
const LIVE = { flag: "true", host: "topeliteauto.com" } as const;
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-06T18:00:00Z");
const MAP: MapRow[] = [
  { service: "Full Detail", size: "car", pricing_mode: "auto", wave_product_id: "p1", label: null },
];

const catalogOnly = (): QuoteLine[] => buildDraftLines("Full Detail", "car", MAP);
const withTypedPrice = (): QuoteLine[] =>
  setPrice(addLine(catalogOnly(), "PPF full front"), "l2", "1800");
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

// ---- Draft keeping rules ----------------------------------------------------

test("send and decline clear a draft with no typed price", () => {
  const d = { lines: catalogOnly(), updatedAt: at(1) };
  expect(mayClearDraft(d, "sent", NOW)).toBe(true);
  expect(mayClearDraft(d, "declined", NOW)).toBe(true);
});

test("untouched drafts clear at 90 days, not before", () => {
  expect(STALE_DRAFT_DAYS).toBe(90);
  expect(mayClearDraft({ lines: catalogOnly(), updatedAt: at(89.9) }, "stale", NOW)).toBe(false);
  expect(mayClearDraft({ lines: catalogOnly(), updatedAt: at(90) }, "stale", NOW)).toBe(true);
});

test("a draft holding a price he typed is never cleared, for any reason or age", () => {
  const d = { lines: withTypedPrice(), updatedAt: at(400) };
  for (const r of ["sent", "declined", "stale"] as const)
    expect(mayClearDraft(d, r, NOW)).toBe(false);
  const { keep, stale } = partitionStale(
    [
      { inquiryId: "a", size: "car", lines: withTypedPrice(), updatedAt: at(400) },
      { inquiryId: "b", size: "car", lines: catalogOnly(), updatedAt: at(120) },
      { inquiryId: "c", size: "car", lines: catalogOnly(), updatedAt: at(10) },
    ],
    NOW,
  );
  expect(stale).toEqual(["b"]);
  expect(keep.map((d) => d.inquiryId)).toEqual(["a", "c"]);
});

test("typed prices are recorded with service, size, price and date", () => {
  const recs = ownerPriceRecords(
    {
      inquiryId: "inq-9",
      size: "suv",
      lines: withTypedPrice(),
      service: "Paint Protection Film (PPF)",
    },
    "2026-12-06T18:00:00.000Z",
  );
  expect(recs).toEqual([
    {
      inquiry_id: "inq-9",
      line_key: "l2",
      line_name: "PPF full front",
      service: "Paint Protection Film (PPF)",
      size: "suv",
      quantity: 1,
      unit_cents: 180000,
      set_at: "2026-12-06T18:00:00.000Z",
    },
  ]);
  // Catalogue prices and "Price needed" lines are not his own numbers.
  expect(ownerPriceRecords({ inquiryId: "x", size: "car", lines: catalogOnly() }, "t")).toEqual([]);
});

test("decline clears the started quote through the keeping rules", () => {
  const src = readFileSync(join(ROOT, "src/lib/owner/requests.functions.ts"), "utf8");
  expect(src).toContain(
    'clearDraftIfAllowed(context.supabase, context.userId, data.id, "declined")',
  );
});

// ---- Inbox logic ------------------------------------------------------------

const conv = (
  minAgo: number,
  dir: "inbound" | "outbound",
  extra: Partial<Conversation> = {},
): Conversation => ({
  id: `c${minAgo}`,
  contactId: null,
  name: "X",
  phone: null,
  email: null,
  preview: "",
  lastAt: new Date(NOW - minAgo * 60000).toISOString(),
  lastDirection: dir,
  ...extra,
});

test("waiting time counts only unanswered conversations; over an hour is overdue", () => {
  expect(waitingMinutes(conv(20, "inbound"), NOW)).toBe(20);
  expect(waitingMinutes(conv(300, "outbound"), NOW)).toBeNull();
  expect(isOverdue(conv(60, "inbound"), NOW)).toBe(false);
  expect(isOverdue(conv(61, "inbound"), NOW)).toBe(true);
  expect(isOverdue(conv(600, "outbound"), NOW)).toBe(false);
  expect(waitingLabel(20)).toBe("Waiting 20m");
  expect(waitingLabel(95)).toBe("Waiting 1h 35m");
  expect(waitingLabel(2 * 1440)).toBe("Waiting 2d");
  expect(replyUrgency(conv(20, "inbound"), NOW)).toBe("routine");
  expect(replyUrgency(conv(95, "inbound"), NOW)).toBe("watch");
  expect(replyUrgency(conv(2 * 1440, "inbound"), NOW)).toBe("urgent");
  expect(replyUrgency(conv(2 * 1440, "outbound"), NOW)).toBeNull();
});

test("conversations sort like Today: longest wait first, then answered, newest first", () => {
  const s = sortConversations([
    conv(5, "inbound"),
    conv(600, "outbound"),
    conv(300, "inbound"),
    conv(60, "outbound"),
  ]);
  expect(s.map((c) => c.id)).toEqual(["c300", "c5", "c60", "c600"]);
});

test("call entries never become inbox rows: calls are not tracked", () => {
  const base = { id: "a", lastMessageDate: NOW, lastMessageDirection: "inbound", fullName: "A" };
  expect(normalizeConversation({ ...base, lastMessageType: "TYPE_CALL" })).toBeNull();
  expect(normalizeConversation({ ...base, lastMessageType: "TYPE_SMS" })?.name).toBe("A");
});

test("open quotes match by email or phone", () => {
  const q = [
    { label: "E-1", email: "Hana.K@example.com", phone: null },
    { label: "E-2", email: null, phone: "555-010-2290" },
  ];
  expect(openQuoteFor(conv(1, "inbound", { email: "hana.k@example.com" }), q)?.label).toBe("E-1");
  expect(openQuoteFor(conv(1, "inbound", { phone: "+1 (555) 010-2290" }), q)?.label).toBe("E-2");
  expect(openQuoteFor(conv(1, "inbound", { phone: "(555) 010-9999" }), q)).toBeNull();
});

test("demo fixtures: answered, 20 min, two days, and one with a quote open", async () => {
  const { makeDemoConversations, makeDemoQuotes } = await import("../src/lib/owner/demo-fixtures");
  const cs = makeDemoConversations(NOW);
  const waits = cs.map((c) => waitingMinutes(c, NOW));
  expect(waits).toContain(null);
  expect(waits).toContain(20);
  expect(waits).toContain(2 * 1440);
  const open = makeDemoQuotes(NOW).map((q) => ({ label: q.number, email: q.email, phone: null }));
  expect(cs.some((c) => openQuoteFor(c, open))).toBe(true);
  for (const c of cs) expect(c.phone ?? "(555) 010-").toMatch(/^\(555\) 010-/);
});

// ---- Reply send isolation ---------------------------------------------------

/** Source without comments, so a mention in a comment is not an import or call. */
const code = (f: string) =>
  readFileSync(f, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

function srcFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|js)$/.test(n)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

test("only the owner's send function imports the reply send module", () => {
  const hits = srcFiles(join(ROOT, "src"))
    .filter((f) => !f.endsWith("inbox-send.server.ts") && code(f).includes("inbox-send"))
    .map((f) => f.slice(ROOT.length + 1));
  expect(hits).toEqual(["src/lib/owner/inbox.functions.ts"]);
});

test("the send function is called only from the Waiting screen, never from API routes or jobs", () => {
  const hits = srcFiles(join(ROOT, "src"))
    .filter((f) => !f.endsWith("inbox.functions.ts") && code(f).includes("ownerSendReply"))
    .map((f) => f.slice(ROOT.length + 1));
  // The Inbox became part of Waiting: its page is now the one place the send is wired.
  expect(hits).toEqual(["src/routes/app.waiting.tsx"]);
  const page = readFileSync(join(ROOT, "src/routes/app.waiting.tsx"), "utf8");
  expect(page).not.toMatch(/setInterval|setTimeout|useEffect/);
  const view = readFileSync(join(ROOT, "src/components/owner/InboxView.tsx"), "utf8");
  // sendReply runs from the Send button handler only.
  expect(view.match(/actions\.sendReply\(/g)?.length).toBe(1);
  expect(view.slice(view.indexOf("async function onSend"))).toContain("actions.sendReply(");
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("a reply makes exactly one send, to the conversation's own contact, and never retries", async () => {
  const calls: { url: string; method: string; body?: string }[] = [];
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      ...(init?.body ? { body: String(init.body) } : {}),
    });
    if (url.endsWith("/conversations/conv-1"))
      return Response.json({ conversation: { contactId: "contact-1" } });
    return new Response("boom", { status: 500 });
  }) as unknown as typeof fetch;
  const { sendReply } = await import("../src/server/owner/inbox-send.server");
  expect(await sendReply("offline", { conversationId: "conv-1", message: "   ", ...LIVE })).toEqual(
    {
      sent: false,
      reason: "empty",
    },
  );
  expect(calls).toHaveLength(0);
  const r = await sendReply("offline", {
    conversationId: "conv-1",
    message: " On my way ",
    ...LIVE,
  });
  expect(r).toEqual({ sent: false, reason: "failed" });
  const posts = calls.filter((c) => c.method === "POST");
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0]!.body!)).toEqual({
    type: "SMS",
    contactId: "contact-1",
    message: "On my way",
  });
  for (const c of calls) expect(c.url).not.toContain("send-booking-email");
});

const LIVE_HOST = "topeliteauto.com";
const NOT_LIVE = [
  "id-preview-1--abc.lovable.app",
  "top-elite-auto.lovable.app",
  "localhost",
  "localhost:8080",
  "127.0.0.1",
  "topeliteauto.com.evil.com",
  "evil-topeliteauto.com",
  "",
  null,
];

test("reply sending is off by default and forced off on every preview or local host", async () => {
  const { repliesSendingEnabled } = await import("../src/server/owner/reply-switch.server");
  expect(repliesSendingEnabled(undefined, LIVE_HOST)).toBe(false);
  expect(repliesSendingEnabled("1", LIVE_HOST)).toBe(false);
  expect(repliesSendingEnabled("true", LIVE_HOST)).toBe(true);
  expect(repliesSendingEnabled("true", "www.topeliteauto.com")).toBe(true);
  for (const h of NOT_LIVE)
    expect({ h, on: repliesSendingEnabled("true", h) }).toEqual({ h, on: false });
});

test("no reply can be sent from a preview or local host: zero network calls", async () => {
  const calls: string[] = [];
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    calls.push(String(input));
    return Response.json({ contactId: "contact-1" });
  }) as unknown as typeof fetch;
  const { sendReply } = await import("../src/server/owner/inbox-send.server");
  for (const host of NOT_LIVE) {
    const r = await sendReply("offline", {
      conversationId: "conv-1",
      message: "Hi",
      flag: "true",
      host,
    });
    expect(r).toEqual({ sent: false, reason: "disabled" });
  }
  expect(
    await sendReply("offline", {
      conversationId: "conv-1",
      message: "Hi",
      flag: undefined,
      host: LIVE_HOST,
    }),
  ).toEqual({ sent: false, reason: "disabled" });
  expect(calls).toHaveLength(0);
  // The server function checks the switch from the request URL before loading the send module.
  const fn = readFileSync(join(ROOT, "src/lib/owner/inbox.functions.ts"), "utf8");
  const h = fn.slice(fn.indexOf("ownerSendReply"));
  expect(h.indexOf("repliesSendingEnabled(flag, host)")).toBeGreaterThan(-1);
  expect(h.indexOf("repliesSendingEnabled(flag, host)")).toBeLessThan(
    h.indexOf("inbox-send.server"),
  );
});

test("a reply refused on permissions says so, distinct from a failure", async () => {
  globalThis.fetch = mock(async (input: string | URL | Request) =>
    String(input).endsWith("/conversations/conv-1")
      ? Response.json({ contactId: "contact-1" })
      : new Response("forbidden", { status: 403 }),
  ) as unknown as typeof fetch;
  const { sendReply } = await import("../src/server/owner/inbox-send.server");
  expect(await sendReply("offline", { conversationId: "conv-1", message: "Hi", ...LIVE })).toEqual({
    sent: false,
    reason: "no_access",
  });
});

test("one customer's number in three formats matches; a different number never does", () => {
  const formats = ["9082933934", "908-293-3934", "+1 (908) 293-3934"];
  for (const a of formats)
    for (const b of formats) {
      const q = [{ label: "E-7", email: null, phone: a }];
      expect(openQuoteFor(conv(1, "inbound", { phone: b }), q)?.label).toBe("E-7");
    }
  const q = [{ label: "E-7", email: null, phone: "908-293-3934" }];
  expect(openQuoteFor(conv(1, "inbound", { phone: "908-293-3935" }), q)).toBeNull();
  expect(openQuoteFor(conv(1, "inbound", { phone: "293-3934" }), q)).toBeNull();
  expect(
    openQuoteFor(conv(1, "inbound", { phone: null }), [{ label: "x", email: null, phone: null }]),
  ).toBeNull();
});
