import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  addLine,
  buildDraftLines,
  canonicalQuote,
  chaseList,
  FORBIDDEN_TAX_IDS,
  guessSize,
  quoteHash,
  quoteState,
  removeLine,
  sendBlockers,
  setPrice,
  setQuantity,
  sortQuotes,
  STATE_TAX_ID,
  toCents,
  totals,
  type MapRow,
  type SentQuote,
} from "../src/lib/owner/quotes";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import { quoteSendingEnabled } from "../src/server/owner/quote-switch.server";
import {
  consumeSendToken,
  mintSendToken,
  type TokenStore,
} from "../src/server/owner/quote-token.server";
// A test may load the send module, to prove its switch and its token offline.
// eslint-disable-next-line no-restricted-imports
import { sendQuote } from "../src/server/owner/quote-send.server";

const ROOT = resolve(import.meta.dir, "..");
// The rows the migration seeds into quote_service_map.
const MIG = readFileSync(join(ROOT, "drizzle/migrations/0003_quotes_engine_phase1.sql"), "utf8");
const MAP: MapRow[] = [
  ...MIG.matchAll(
    /\('([^']+)','(car|suv|xl)','(auto|manual)',(?:'([^']+)'|NULL),(?:'([^']+)'|NULL)\)/g,
  ),
].map((m) => ({
  service: m[1]!,
  size: m[2]!,
  pricing_mode: m[3]!,
  wave_product_id: m[4] ?? null,
  label: m[5] ?? null,
}));

const NOW = Date.parse("2026-12-06T17:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

test("map table seeds every service at every size, and auto rows point at catalogue products", () => {
  expect(MAP.length).toBe(30);
  for (const r of MAP.filter((r) => r.pricing_mode === "auto"))
    expect(CATALOG_SNAPSHOT[r.wave_product_id!]).toBeDefined();
});

test("catalogue snapshot matches the Wave export exactly", () => {
  const exp = JSON.parse(readFileSync(join(ROOT, ".lovable/wave/products.json"), "utf8")) as {
    id: string;
    unitPrice: string;
  }[];
  for (const p of Object.values(CATALOG_SNAPSHOT))
    expect(exp.find((e) => e.id === p.id)?.unitPrice).toBe(p.unitPrice);
});

test("vehicle size guess", () => {
  expect(guessSize("2022 Chevrolet Tahoe")).toBe("xl");
  expect(guessSize("2020 Ford F-150")).toBe("xl");
  expect(guessSize("2024 Porsche Macan")).toBe("suv");
  expect(guessSize("2019 Honda Civic")).toBe("car");
  expect(guessSize(null)).toBeNull();
});

test("clean services auto-price from the catalogue by size", () => {
  expect(buildDraftLines("Full Detail", "suv", MAP)[0]).toMatchObject({
    unitCents: 38000,
    source: "catalog",
    taxId: STATE_TAX_ID,
  });
  expect(buildDraftLines("Full Detail", "car", MAP)[0]?.unitCents).toBe(33000);
  expect(buildDraftLines("Interior Detail", "xl", MAP)[0]?.unitCents).toBe(25500);
});

test("unpriceable work never gets a number", () => {
  for (const s of [
    "Paint Protection Film (PPF)",
    "Vinyl Wrap",
    "Window Tint",
    "Not sure — recommend something",
    "Something unmapped",
  ]) {
    const lines = buildDraftLines(s, "car", MAP);
    expect(lines.every((l) => l.unitCents === null && l.source === "needed")).toBe(true);
    expect(sendBlockers(lines, "a@example.com")).toContain("Every line needs a price.");
  }
  expect(buildDraftLines("VIP Detail (Top Tier)", "xl", MAP)[0]?.unitCents).toBeNull();
});

test("a combination prices what it can and leaves the rest as price needed", () => {
  const lines = buildDraftLines("Interior Detail + Ceramic Coating", "car", MAP);
  expect(lines.map((l) => l.unitCents)).toEqual([20500, null]);
});

test("editing lines", () => {
  let ls = buildDraftLines("Full Detail", "car", MAP);
  ls = addLine(ls, "Engine bay");
  expect(ls[1]).toMatchObject({ key: "l2", unitCents: null, source: "needed" });
  ls = setPrice(ls, "l2", "120");
  expect(ls[1]).toMatchObject({ unitCents: 12000, source: "owner" });
  ls = setPrice(ls, "l2", "abc");
  expect(ls[1]?.unitCents).toBeNull(); // unreadable -> back to price needed, never a guess
  ls = setQuantity(ls, "l1", 0);
  expect(ls[0]?.quantity).toBe(1);
  ls = setQuantity(ls, "l1", 2);
  ls = removeLine(ls, "l2");
  expect(totals(ls)).toEqual({ subtotal: 66000, discount: 0, tax: 4373, total: 70373 });
});

test("money parsing", () => {
  expect(toCents("99.99")).toBe(9999);
  expect(toCents("$350")).toBe(35000);
  expect(toCents("-1")).toBeNull();
  expect(toCents("")).toBeNull();
});

test("only State Tax is ever attached", () => {
  for (const s of new Set(MAP.map((r) => r.service)))
    for (const size of ["car", "suv", "xl"] as const)
      for (const l of buildDraftLines(s, size, MAP)) {
        expect(l.taxId === null || l.taxId === STATE_TAX_ID).toBe(true);
        expect(FORBIDDEN_TAX_IDS).not.toContain(l.taxId);
      }
  const bad = buildDraftLines("Full Detail", "car", MAP).map((l) => ({
    ...l,
    taxId: FORBIDDEN_TAX_IDS[0]!,
  }));
  expect(sendBlockers(bad, "a@example.com")).toContain("A line has a tax other than State Tax.");
  expect(totals(bad).tax).toBe(0);
});

test("the quote hash changes when anything that would be sent changes", async () => {
  const ls = buildDraftLines("Full Detail", "car", MAP);
  const h = await quoteHash(ls, "a@example.com");
  expect(await quoteHash(ls, "A@Example.com ")).toBe(h);
  expect(await quoteHash(setQuantity(ls, "l1", 2), "a@example.com")).not.toBe(h);
  expect(await quoteHash(setPrice(ls, "l1", "329"), "a@example.com")).not.toBe(h);
  expect(await quoteHash(ls, "b@example.com")).not.toBe(h);
  expect(canonicalQuote(ls, "a@example.com")).toContain(String(totals(ls).total));
});

function memStore(): TokenStore & {
  rows: Map<string, { ownerId: string; quoteHash: string; expiresAt: Date; used: boolean }>;
} {
  const rows = new Map<
    string,
    { ownerId: string; quoteHash: string; expiresAt: Date; used: boolean }
  >();
  let n = 0;
  return {
    rows,
    async insert(r) {
      const id = `t${++n}`;
      rows.set(id, { ...r, used: false });
      return id;
    },
    async consume({ id, ownerId, quoteHash, now }) {
      const r = rows.get(id);
      if (!r || r.used || r.ownerId !== ownerId || r.quoteHash !== quoteHash || r.expiresAt <= now)
        return false;
      r.used = true;
      return true;
    },
  };
}

test("send tokens are single-use and bound to owner and quote", async () => {
  const s = memStore();
  const now = new Date(NOW);
  const id = await mintSendToken(s, "owner-1", "h1", now);
  expect(await consumeSendToken(s, { id, ownerId: "owner-2", quoteHash: "h1" }, now)).toBe(false);
  expect(await consumeSendToken(s, { id, ownerId: "owner-1", quoteHash: "h2" }, now)).toBe(false);
  expect(
    await consumeSendToken(
      s,
      { id, ownerId: "owner-1", quoteHash: "h1" },
      new Date(NOW + 11 * 60_000),
    ),
  ).toBe(false);
  expect(await consumeSendToken(s, { id, ownerId: "owner-1", quoteHash: "h1" }, now)).toBe(true);
  expect(await consumeSendToken(s, { id, ownerId: "owner-1", quoteHash: "h1" }, now)).toBe(false);
});

test("the switch is off by default and always off in previews", () => {
  expect(quoteSendingEnabled(undefined, "topeliteauto.com")).toBe(false);
  expect(quoteSendingEnabled("1", "topeliteauto.com")).toBe(false);
  expect(quoteSendingEnabled("true", "id-preview-1--x.lovable.app")).toBe(false);
  expect(quoteSendingEnabled("true", "top-elite-auto.lovable.app")).toBe(false);
  expect(quoteSendingEnabled("true", "localhost")).toBe(false);
  expect(quoteSendingEnabled("true", "topeliteauto.com.evil.com")).toBe(false);
  expect(quoteSendingEnabled("true", "www.topeliteauto.com")).toBe(true);
});

test("the send module: off by switch without using the token, and with Wave not linked nothing is called", async () => {
  const s = memStore();
  const lines = buildDraftLines("Full Detail", "car", MAP);
  const email = "a@example.com";
  const token = await mintSendToken(s, "o", await quoteHash(lines, email));
  const base = { store: s, ownerId: "o", token, lines, email, customerName: "A Person", holds: [] };
  expect(await sendQuote({ ...base, flag: undefined, host: "topeliteauto.com" })).toEqual({
    sent: false,
    reason: "disabled",
  });
  expect(await sendQuote({ ...base, flag: "true", host: "x.lovable.app" })).toEqual({
    sent: false,
    reason: "disabled",
  });
  expect(s.rows.get(token)?.used).toBe(false); // switch off does not burn the token
  const realFetch = globalThis.fetch;
  const keys = [process.env["LOVABLE_API_KEY"], process.env["WAVEAPPS_API_KEY"]];
  delete process.env["LOVABLE_API_KEY"];
  delete process.env["WAVEAPPS_API_KEY"];
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response("{}");
  }) as unknown as typeof fetch;
  try {
    expect(await sendQuote({ ...base, flag: "true", host: "topeliteauto.com" })).toEqual({
      sent: false,
      reason: "not_connected",
    });
    expect(await sendQuote({ ...base, flag: "true", host: "topeliteauto.com" })).toEqual({
      sent: false,
      reason: "bad_token",
    });
  } finally {
    globalThis.fetch = realFetch;
    if (keys[0] !== undefined) process.env["LOVABLE_API_KEY"] = keys[0];
    if (keys[1] !== undefined) process.env["WAVEAPPS_API_KEY"] = keys[1];
  }
  expect(calls).toBe(0);
});

const q = (id: string, events: SentQuote["events"], dueDays = 10): SentQuote => ({
  id,
  number: id,
  customer: "Test Person",
  email: "t@example.com",
  service: "Full Detail",
  totalCents: 100,
  dueDate: iso(NOW + dueDays * DAY).slice(0, 10),
  events,
});

test("quote states and order", () => {
  expect(
    quoteState(
      q("a", [
        { type: "sent", at: iso(NOW - DAY) },
        { type: "accepted", at: iso(NOW) },
      ]),
      NOW,
    ),
  ).toBe("accepted");
  expect(quoteState(q("b", [{ type: "sent", at: iso(NOW - DAY) }]), NOW)).toBe("sent");
  expect(
    quoteState(
      q("c", [
        { type: "sent", at: iso(NOW - 2 * DAY) },
        { type: "viewed", at: iso(NOW - DAY) },
      ]),
      NOW,
    ),
  ).toBe("viewed");
  expect(quoteState(q("d", [{ type: "sent", at: iso(NOW - 3 * DAY) }]), NOW)).toBe("quiet");
  expect(quoteState(q("e", [{ type: "sent", at: iso(NOW - DAY) }], -3), NOW)).toBe("expired");
  const list = [
    q("x", [{ type: "sent", at: iso(NOW - DAY) }], -3),
    q("s", [{ type: "sent", at: iso(NOW - DAY) }]),
    q("qu", [{ type: "sent", at: iso(NOW - 5 * DAY) }]),
    q("ac", [{ type: "accepted", at: iso(NOW) }]),
  ];
  expect(sortQuotes(list, NOW).map((x) => x.id)).toEqual(["ac", "qu", "s", "x"]);
  expect(chaseList(list, NOW).map((x) => x.id)).toEqual(["qu"]);
});

test("demo fixtures show one quote at each status", async () => {
  const { makeDemoQuotes } = await import("../src/lib/owner/demo-fixtures");
  expect(new Set(makeDemoQuotes(NOW).map((x) => quoteState(x, NOW)))).toEqual(
    new Set(["accepted", "quiet", "viewed", "sent", "expired"]),
  );
});

function srcFiles(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n)) out.push(p);
    }
  };
  walk(join(ROOT, "src"));
  return out;
}

test("one file imports the send module: the assistant's confirm bridge, and nothing else", () => {
  const hits = srcFiles()
    .filter((f) => !f.endsWith("quote-send.server.ts"))
    .filter((f) =>
      /from\s+["'][^"']*quote-send\.server|import\(\s*["'][^"']*quote-send\.server/.test(
        readFileSync(f, "utf8"),
      ),
    )
    .map((f) => relative(ROOT, f));
  expect(hits).toEqual(["src/server/assistant/writes.server.ts"]);
});

// Wave is now read. One file may name the Wave connection, and it may only
// ask questions; no owner file anywhere may contain a write.
const WAVE_READER = "src/server/owner/wave.server.ts";
// Since 10 Dec there is exactly one file that can change Wave: the locked
// payment module (tests/owner-jobs.test.tsx covers it). Everything else still
// cannot, and no file anywhere can create, change, send or delete a quote.
const WAVE_WRITER = "src/server/owner/wave-write.server.ts";
// Since 19 Dec there is one more: the quote send module, which can add a
// customer, write a quote and remove its own unsent quote, and nothing else.
const QUOTE_WRITER = "src/server/owner/quote-send.server.ts";
// The one pure check on a quote's link names Wave's hosts only to compare against them.
const WAVE_LINK_CHECK = "src/lib/owner/wave-link.ts";
test("no owner code can write to Wave except the payment module and the quote module, each with its own short list", () => {
  for (const f of srcFiles().filter((f) => /src\/(server|lib|components)\/owner\//.test(f))) {
    const s = readFileSync(f, "utf8");
    const reader = relative(ROOT, f) === WAVE_READER;
    const writer = relative(ROOT, f) === WAVE_WRITER;
    const quotes = relative(ROOT, f) === QUOTE_WRITER;
    expect({
      f,
      quote:
        !quotes &&
        /gql\.waveapps|estimateSend|estimateCreate|estimatePatch|estimateDelete|estimateDeposit/.test(
          s,
        ),
      mutates: !writer && !quotes && /\bmutation\s*[{(A-Za-z]/.test(s),
      names:
        !reader &&
        !writer &&
        !quotes &&
        relative(ROOT, f) !== WAVE_LINK_CHECK &&
        /waveapps/.test(s),
    }).toEqual({ f, quote: false, mutates: false, names: false });
  }
  // The quote module: exactly these four changes, and no money, invoice or price-list call.
  const q = readFileSync(join(ROOT, QUOTE_WRITER), "utf8");
  expect([...q.matchAll(/"mutation\(\$input:\w+!\)\{ (\w+)\(/g)].map((m) => m[1])).toEqual([
    "customerCreate",
    "estimateCreate",
    "estimateDelete",
    // Wave refuses to email a draft: it is approved first (20 Dec 2026).
    "estimateApprove",
    // Tells Wave the quote went, after the app's own email. It reaches nobody.
    "estimateMarkSent",
  ]);
  expect(q.match(/\bmutation\b/g)?.length).toBe(5);
  // The only tax a line can carry out of here is State Tax, by its pinned id.
  expect(q.match(/salesTaxId/g)?.length).toBe(1);
  expect(q).toContain("taxes: l.taxId === STATE_TAX_ID ? [{ salesTaxId: STATE_TAX_ID }] : [],");
  expect(q.replace(/^\s*\/\/.*$/gm, "")).not.toMatch(
    /invoice|payment|refund|convertEstimate|product(Create|Patch|Archive)|salesTax(Create|Patch|Archive)|customer(Patch|Delete)|estimate(Patch|Clone|Send|MarkAccepted|ResetAcceptance|Deposit)|moneyTransaction/i,
  );
  // The payment module still has no quote call.
  expect(readFileSync(join(ROOT, WAVE_WRITER), "utf8")).not.toMatch(
    /estimateCreate|estimateSend|estimateDelete|customerCreate/,
  );
});
test("the link check is pure: it compares an address and reaches nothing", () => {
  const s = readFileSync(join(ROOT, WAVE_LINK_CHECK), "utf8");
  expect(s).not.toMatch(/\bfetch\b|\bimport\b|process\.env|mutation|query\(/);
});
