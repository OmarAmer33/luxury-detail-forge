// The assistant's behaviour, offline: a scripted model, an in-memory record and
// made-up shop data. No model, no CRM, no Wave and no database is reached.
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";
import {
  MAX_STEPS,
  NOTED,
  NOT_NOTED,
  NO_ANSWER,
  NO_FIGURE,
  NO_RECORD,
  amountsIn,
  saysNoted,
  soundsLikeRefusal,
  ungroundedAmounts,
} from "../src/lib/assistant/contract";
import { PASS_ON, assistantInstructions, todayLine } from "../src/lib/assistant/instructions";
import { assistantTurn } from "../src/server/assistant/brain.server";
import type { ModelPort, ModelStep } from "../src/server/assistant/model.server";
import { AuditError, TOOLS, runTool, type AnyTool } from "../src/server/assistant/registry.server";
import type { AssistantReads } from "../src/server/assistant/reads.server";
import type {
  AssistantStore,
  RequestRecord,
  StoredMessage,
  ToolCallRecord,
} from "../src/server/assistant/store.server";
import { calendarTool } from "../src/server/assistant/tools/calendar.server";
import { priceTool } from "../src/server/assistant/tools/price.server";
import { unconfirmedTool } from "../src/server/assistant/tools/unconfirmed.server";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import type { MapRow } from "../src/lib/owner/quotes";
import type { OwnerRequest } from "../src/lib/owner/types";
import { ASSISTANT_STARTERS, AssistantView } from "../src/components/owner/AssistantView";
import { OWNER_TAB_PATHS, ownerLocationTitle, ownerTabForPath } from "../src/lib/owner/navigation";

// Saturday 19 December 2026, 11:00 AM in New York.
const NOW = Date.parse("2026-12-19T16:00:00Z");
const OWNER = "00000000-0000-4000-8000-0000000000aa";

const appt = (
  id: string,
  name: string,
  start: string,
  hours = 1,
  more: Partial<OwnerRequest> = {},
): OwnerRequest => ({
  id,
  name,
  service: "Full Detail",
  vehicle: "2022 Honda Accord",
  phone: "(908) 555-0101",
  startTime: start,
  endTime: new Date(Date.parse(start) + hours * 3_600_000).toISOString(),
  createdAt: "2026-12-17T15:00:00Z",
  ...more,
});

const ids = Object.keys(CATALOG_SNAPSHOT);
const MAP: MapRow[] = [
  {
    service: "Full Detail",
    size: "car",
    pricing_mode: "auto",
    wave_product_id: ids[0]!,
    label: null,
  },
  {
    service: "Full Detail",
    size: "suv",
    pricing_mode: "auto",
    wave_product_id: ids[1]!,
    label: null,
  },
  {
    service: "Full Detail",
    size: "xl",
    pricing_mode: "auto",
    wave_product_id: ids[2]!,
    label: null,
  },
  ...["car", "suv", "xl"].map((size) => ({
    service: "Ceramic Coating",
    size,
    pricing_mode: "manual",
    wave_product_id: null,
    label: "Ceramic coating",
  })),
];

function fakeReads(over: Partial<AssistantReads> = {}): AssistantReads & { weeks: string[] } {
  const weeks: string[] = [];
  return {
    weeks,
    week: async (date) => {
      weeks.push(date);
      return {
        jobs: [
          appt("j1", "Maria Lopez", "2026-12-21T14:30:00Z", 4),
          // Starts Friday, runs into Monday: a carry-in job.
          appt("j2", "Sam Ortiz", "2026-12-18T15:00:00Z", 72),
          appt("j3", "Later Week", "2026-12-23T15:00:00Z", 2),
        ],
        requests: [appt("r1", "Jeffrey Stone", "2026-12-21T16:00:00Z")],
      };
    },
    unconfirmed: async () => [
      appt("r2", "Ana Ruiz", "2026-12-10T16:00:00Z"),
      appt("r1", "Jeffrey Stone", "2026-12-21T16:00:00Z"),
    ],
    priceMap: async () => MAP,
    holds: async () => [],
    priceList: async () => CATALOG_SNAPSHOT,
    ...over,
  };
}

type Memory = AssistantStore & {
  conversations: { id: string; ownerId: string; channel: string }[];
  messages: (StoredMessage & { conversationId: string })[];
  calls: ToolCallRecord[];
  requests: RequestRecord[];
  fail: Partial<Record<"message" | "reply" | "call" | "request", boolean>>;
};
function memory(): Memory {
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const m: Memory = {
    conversations: [],
    messages: [],
    calls: [],
    requests: [],
    fail: {},
    async startConversation(ownerId, channel) {
      const c = { id: id(), ownerId, channel };
      m.conversations.push(c);
      return c.id;
    },
    async ownsConversation(conversationId, ownerId) {
      return m.conversations.some((c) => c.id === conversationId && c.ownerId === ownerId);
    },
    async saveMessage(conversationId, _owner, role, body) {
      if (role === "owner" && m.fail.message) throw new Error("db down");
      if (role === "assistant" && m.fail.reply) throw new Error("db down");
      const row = { id: id(), conversationId, role, body, at: new Date(NOW + n).toISOString() };
      m.messages.push(row);
      return row.id;
    },
    async history(conversationId, limit) {
      return m.messages.filter((x) => x.conversationId === conversationId).slice(-limit);
    },
    async latestConversation() {
      return m.conversations.at(-1)?.id ?? null;
    },
    async recordToolCall(row) {
      if (m.fail.call) throw new Error("db down");
      m.calls.push(row);
    },
    async captureRequest(row) {
      if (m.fail.request) throw new Error("db down");
      m.requests.push(row);
      return id();
    },
  };
  return m;
}

const say = (text: string): ModelStep => ({ text, calls: [] });
const call = (name: string, args: unknown, id = "c1"): ModelStep => ({
  text: "",
  calls: [{ id, name, arguments: typeof args === "string" ? args : JSON.stringify(args) }],
});
/** A model that plays back fixed steps and keeps what it was sent. */
function scripted(...steps: (ModelStep | Error)[]) {
  const seen: Parameters<ModelPort>[0][] = [];
  const model: ModelPort = async (request) => {
    seen.push({ ...request, items: [...request.items] });
    const next = steps.shift();
    if (!next) throw new Error("the script ran out");
    if (next instanceof Error) throw next;
    return next;
  };
  return { model, seen };
}

const ask = (
  text: string,
  deps: { model: ModelPort; store: Memory; reads?: AssistantReads; tools?: readonly AnyTool[] },
  conversationId: string | null = null,
) =>
  assistantTurn(
    { ownerId: OWNER, channel: "test_channel", conversationId, text },
    {
      model: deps.model,
      store: deps.store,
      reads: deps.reads ?? fakeReads(),
      now: () => NOW,
      ...(deps.tools ? { tools: deps.tools } : {}),
    },
  );

describe("the conversation is kept, every message in and out", () => {
  test("a first message starts a conversation and both sides are saved word for word", async () => {
    const store = memory();
    const { model, seen } = scripted(say("Nothing on."));
    const reply = await ask("  What's on today?  ", { model, store });
    expect(store.conversations).toEqual([
      { id: reply.conversationId, ownerId: OWNER, channel: "test_channel" },
    ]);
    expect(store.messages.map((m) => [m.role, m.body])).toEqual([
      ["owner", "What's on today?"],
      ["assistant", "Nothing on."],
    ]);
    expect(reply).toEqual({
      conversationId: reply.conversationId,
      text: "Nothing on.",
      noted: false,
      lookups: 0,
    });
    // The model is told the date, and is given the three tools plus pass_on.
    expect(seen[0]!.instructions).toContain("Saturday, December 19, 2026 (2026-12-19)");
    expect(seen[0]!.tools.map((t) => t.name)).toEqual([
      "calendar_for",
      "unconfirmed_upcoming",
      "price_for",
      PASS_ON,
    ]);
  });

  test("a second message continues it and the model is sent what was said before", async () => {
    const store = memory();
    const first = await ask("One", { ...scripted(say("First answer.")), store });
    const { model, seen } = scripted(say("Second answer."));
    const second = await ask("Two", { model, store }, first.conversationId);
    expect(second.conversationId).toBe(first.conversationId);
    expect(store.conversations).toHaveLength(1);
    expect(seen[0]!.items).toEqual([
      { kind: "owner", text: "One" },
      { kind: "assistant", text: "First answer." },
      { kind: "owner", text: "Two" },
    ]);
  });

  test("another owner's conversation is never continued: a new one is started", async () => {
    const store = memory();
    const theirs = await store.startConversation("someone-else", "test_channel");
    const reply = await ask("Hello", { ...scripted(say("Hello.")), store }, theirs);
    expect(reply.conversationId).not.toBe(theirs);
    expect(store.messages.every((m) => m.conversationId === reply.conversationId)).toBe(true);
  });

  test("if his message can't be saved nothing is asked at all", async () => {
    const store = memory();
    store.fail.message = true;
    const { model, seen } = scripted(say("never"));
    await expect(ask("Hello", { model, store })).rejects.toThrow("db down");
    expect(seen).toHaveLength(0);
  });

  test("a reply that can't be saved is not given", async () => {
    const store = memory();
    store.fail.reply = true;
    const reply = await ask("Hello", { ...scripted(say("Maria is in at 9:30.")), store });
    expect(reply.text).toBe(NO_RECORD);
    expect(reply.text).not.toContain("Maria");
  });

  test("when the model fails he is told plainly, nothing is invented and the reply is still saved", async () => {
    const store = memory();
    const reply = await ask("Hello", { ...scripted(new Error("gateway 500")), store });
    expect(reply.text).toBe(NO_ANSWER);
    expect(store.messages.at(-1)).toMatchObject({ role: "assistant", body: NO_ANSWER });
  });
});

describe("every tool call is written down", () => {
  const turn = { conversationId: "c", messageId: "m", ownerId: OWNER };
  const ctx = () => ({ now: NOW, reads: fakeReads() });
  const ticking = () => {
    let t = 1000;
    return () => (t += 40);
  };

  test("a call that worked: tool, arguments, result, time taken, owner, conversation and message", async () => {
    const store = memory();
    const out = await runTool("unconfirmed_upcoming", {}, turn, ctx(), store, TOOLS, ticking());
    expect(out.outcome).toBe("ok");
    expect(store.calls).toHaveLength(1);
    expect(store.calls[0]).toMatchObject({
      conversationId: "c",
      messageId: "m",
      ownerId: OWNER,
      tool: "unconfirmed_upcoming",
      permission: "read",
      arguments: {},
      outcome: "ok",
      error: null,
      durationMs: 40,
    });
    expect(store.calls[0]!.result).toEqual(out.forModel);
  });

  test("a call that failed is a row too, with the error, and the model gets no data", async () => {
    const store = memory();
    const reads = fakeReads({
      unconfirmed: async () => {
        throw new Error("appointments could not be read");
      },
    });
    const out = await runTool("unconfirmed_upcoming", {}, turn, { now: NOW, reads }, store);
    expect(out).toEqual({
      outcome: "error",
      forModel: { failed: true, why: "appointments could not be read" },
    });
    expect(store.calls[0]).toMatchObject({
      outcome: "error",
      error: "appointments could not be read",
      result: null,
    });
  });

  test("bad arguments are refused before the tool runs, and recorded", async () => {
    const store = memory();
    const reads = fakeReads();
    const out = await runTool(
      "calendar_for",
      { from: "tomorrow", to: null },
      turn,
      { now: NOW, reads },
      store,
    );
    expect(out.outcome).toBe("refused");
    expect(reads.weeks).toEqual([]);
    expect(store.calls[0]).toMatchObject({
      tool: "calendar_for",
      outcome: "refused",
      arguments: { from: "tomorrow", to: null },
    });
    expect(store.calls[0]!.error).toContain("not valid");
  });

  test("a tool that does not exist is refused and recorded", async () => {
    const store = memory();
    const out = await runTool("confirm_appointment", { id: "r1" }, turn, ctx(), store);
    expect(out.outcome).toBe("refused");
    expect(store.calls[0]).toMatchObject({
      tool: "confirm_appointment",
      permission: "unknown",
      outcome: "refused",
      arguments: { id: "r1" },
    });
  });

  test("a confirm or never tool cannot run in this build, even if it is registered", async () => {
    for (const permission of ["confirm", "never"] as const) {
      const store = memory();
      let ran = 0;
      const tool: AnyTool = {
        name: "move_appointment",
        description: "Would move an appointment to another time.",
        permission,
        schema: z.object({}),
        parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
        run: async () => {
          ran++;
          return { moved: true };
        },
      };
      const out = await runTool("move_appointment", {}, turn, ctx(), store, [tool]);
      expect(out.outcome).toBe("refused");
      expect(ran).toBe(0);
      expect(store.calls[0]).toMatchObject({ permission, outcome: "refused", result: null });
    }
  });

  test("no record, no result: if the row can't be written the result is withheld", async () => {
    const store = memory();
    store.fail.call = true;
    await expect(runTool("unconfirmed_upcoming", {}, turn, ctx(), store)).rejects.toBeInstanceOf(
      AuditError,
    );
  });

  test("in a turn, an unrecorded lookup stops the answer and none of its data reaches him", async () => {
    const store = memory();
    store.fail.call = true;
    const { model, seen } = scripted(
      call("unconfirmed_upcoming", {}),
      say("Jeffrey Stone is waiting."),
    );
    const reply = await ask("Who needs confirming?", { model, store });
    expect(reply.text).toBe(NO_RECORD);
    expect(seen).toHaveLength(1);
  });

  test("a turn records each lookup against the message that led to it, and feeds the result back", async () => {
    const store = memory();
    const { model, seen } = scripted(
      {
        text: "",
        calls: [
          { id: "a", name: "unconfirmed_upcoming", arguments: "{}" },
          { id: "b", name: "calendar_for", arguments: '{"from":"2026-12-21","to":null}' },
        ],
      },
      say("Jeffrey Stone, Mon, Dec 21, 11:00 AM."),
    );
    const reply = await ask("Who needs confirming Monday?", { model, store });
    expect(reply.lookups).toBe(2);
    const asked = store.messages[0]!;
    expect(store.calls.map((c) => [c.tool, c.outcome, c.messageId, c.conversationId])).toEqual([
      ["unconfirmed_upcoming", "ok", asked.id, reply.conversationId],
      ["calendar_for", "ok", asked.id, reply.conversationId],
    ]);
    const second = seen[1]!.items;
    expect(second.filter((i) => i.kind === "call").map((i) => i.kind === "call" && i.id)).toEqual([
      "a",
      "b",
    ]);
    const result = second.find((i) => i.kind === "result" && i.id === "a");
    expect(result && result.kind === "result" && result.output).toContain("Jeffrey Stone");
    // Every step of one message carries the same run id: the message's own.
    expect(seen.map((s) => s.runId)).toEqual([asked.id, asked.id]);
  });

  test("arguments the model garbled are refused and recorded, not guessed at", async () => {
    const store = memory();
    const { model } = scripted(
      call("calendar_for", '{"from": "2026-12'),
      say("The lookup failed. Nothing was changed."),
    );
    await ask("What's on Monday?", { model, store });
    expect(store.calls[0]).toMatchObject({ tool: "calendar_for", outcome: "refused" });
  });
});

describe("the calendar tool", () => {
  const run = (args: { from: string; to: string | null }, reads = fakeReads()) =>
    calendarTool.run(args, { now: NOW, reads }) as Promise<{
      inTheCalendar: { customer: string; starts: string; ends: string }[];
      inTheCalendarCount: number;
      waitingToBeConfirmed: { customer: string; starts: string }[];
      waitingToBeConfirmedCount: number;
      from: string;
    }>;

  test("one day: jobs that run on it (a carry-in job included) and requests that start on it, in shop time", async () => {
    const out = await run({ from: "2026-12-21", to: null });
    expect(out.from).toBe("Monday, Dec 21, 2026");
    expect(out.inTheCalendar.map((j) => j.customer)).toEqual(["Sam Ortiz", "Maria Lopez"]);
    expect(out.inTheCalendar[1]).toMatchObject({
      starts: "Mon, Dec 21, 9:30 AM",
      ends: "Mon, Dec 21, 1:30 PM",
    });
    expect(out.inTheCalendarCount).toBe(2);
    expect(out.waitingToBeConfirmed.map((r) => [r.customer, r.starts])).toEqual([
      ["Jeffrey Stone", "Mon, Dec 21, 11:00 AM"],
    ]);
  });

  test("an empty day says zero, not nothing", async () => {
    const out = await run({ from: "2026-12-25", to: null });
    expect(out).toMatchObject({ inTheCalendarCount: 0, waitingToBeConfirmedCount: 0 });
  });

  test("a range reads each week it touches once and no more", async () => {
    const reads = fakeReads();
    await run({ from: "2026-12-19", to: "2026-12-29" }, reads);
    expect(reads.weeks).toEqual(["2026-12-14", "2026-12-21", "2026-12-28"]);
  });

  test("more than fourteen days, or a range the wrong way round, is an error and reads nothing", async () => {
    const reads = fakeReads();
    await expect(run({ from: "2026-12-01", to: "2026-12-15" }, reads)).rejects.toThrow(
      "At most 14",
    );
    await expect(run({ from: "2026-12-10", to: "2026-12-09" }, reads)).rejects.toThrow("before");
    expect(reads.weeks).toEqual([]);
    expect(calendarTool.schema.safeParse({ from: "2026-02-30", to: null }).success).toBe(false);
  });
});

describe("the unconfirmed tool", () => {
  test("lists only what is still to come, soonest first, and counts the ones that went by", async () => {
    const out = (await unconfirmedTool.run({}, { now: NOW, reads: fakeReads() })) as {
      upcoming: { customer: string; timeAlreadyTaken: boolean }[];
      upcomingCount: number;
      missedCount: number;
    };
    expect(out.upcoming.map((r) => r.customer)).toEqual(["Jeffrey Stone"]);
    expect(out.upcoming[0]!.timeAlreadyTaken).toBe(false);
    expect(out).toMatchObject({ upcomingCount: 1, missedCount: 1 });
  });
});

describe("the price tool uses the quote builder's engine and never invents a price", () => {
  type Priced = {
    service: string;
    sizeCameFrom: string;
    bySize: {
      size: string;
      lines: { name: string; price: string | null; priceNeeded?: true }[];
      total: { beforeTax: string; stateTax: string; withTax: string } | null;
    }[];
    onHold: string | null;
    knownServices: string[];
  };
  const price = (
    args: { service: string; vehicle: string | null; size: "car" | "suv" | "xl" | null },
    reads = fakeReads(),
  ) => priceTool.run(args, { now: NOW, reads }) as Promise<Priced>;

  test("a mapped service comes back with his list price and State Tax only", async () => {
    const out = await price({ service: "full detail", vehicle: "2021 Toyota RAV4", size: null });
    expect(out.service).toBe("Full Detail");
    expect(out.sizeCameFrom).toBe("a guess from the car, not confirmed");
    expect(out.bySize).toEqual([
      {
        size: "SUV",
        lines: [{ name: "Elite Full Detail (SUV/Pick Ups)", price: "$380.00", taxed: true }],
        total: { beforeTax: "$380.00", stateTax: "$25.18", withTax: "$405.18" },
      },
    ] as never);
  });

  test("a size he said himself is used as given", async () => {
    const out = await price({ service: "Full Detail", vehicle: "2021 Toyota RAV4", size: "xl" });
    expect(out.sizeCameFrom).toBe("he said the size");
    expect(out.bySize.map((s) => [s.size, s.lines[0]!.price])).toEqual([
      ["Large SUV or truck", "$430.00"],
    ]);
  });

  test("with no car and no size every size is shown rather than one being picked", async () => {
    const out = await price({ service: "Full Detail", vehicle: null, size: null });
    expect(out.bySize.map((s) => [s.size, s.lines[0]!.price])).toEqual([
      ["Car", "$330.00"],
      ["SUV", "$380.00"],
      ["Large SUV or truck", "$430.00"],
    ]);
  });

  test("a service with no price on his list has no number anywhere in the result", async () => {
    const out = await price({ service: "Ceramic Coating", vehicle: "Tahoe", size: null });
    expect(out.bySize).toEqual([
      {
        size: "Large SUV or truck",
        lines: [{ name: "Ceramic coating (Large SUV or truck)", price: null, priceNeeded: true }],
        total: null,
      },
    ]);
    expect(amountsIn(JSON.stringify(out))).toEqual([]);
  });

  test("a service that is not on the map at all is price needed, and the known names are offered", async () => {
    const out = await price({ service: "Headlight restoration", vehicle: null, size: "car" });
    expect(out.bySize[0]!.lines).toEqual([
      { name: "Headlight restoration (Car)", price: null, priceNeeded: true },
    ]);
    expect(out.knownServices).toEqual(["Ceramic Coating", "Full Detail"]);
  });

  test("one unpriced line hides the total for the whole job", async () => {
    const out = await price({
      service: "Full Detail + Ceramic Coating",
      vehicle: null,
      size: "car",
    });
    expect(out.bySize[0]!.lines.map((l) => l.price)).toEqual(["$330.00", null]);
    expect(out.bySize[0]!.total).toBeNull();
  });

  test("a product missing from today's price list is price needed, not the old figure", async () => {
    const out = await price(
      { service: "Full Detail", vehicle: null, size: "car" },
      fakeReads({ priceList: async () => ({}) }),
    );
    expect(out.bySize[0]!.lines[0]).toMatchObject({ price: null, priceNeeded: true });
  });

  test("if his price list can't be read the lookup fails: there is no stand-in list", async () => {
    const store = memory();
    const reads = fakeReads({
      priceList: async () => {
        throw new Error("Wave couldn't be read");
      },
    });
    const out = await runTool(
      "price_for",
      { service: "Full Detail", vehicle: null, size: "car" },
      { conversationId: "c", messageId: "m", ownerId: OWNER },
      { now: NOW, reads },
      store,
    );
    expect(out).toEqual({
      outcome: "error",
      forModel: { failed: true, why: "Wave couldn't be read" },
    });
    expect(JSON.stringify(store.calls[0])).not.toContain("$");
  });

  test("a service on hold is named with its reason", async () => {
    const out = await price(
      { service: "Ceramic Coating", vehicle: null, size: "car" },
      fakeReads({
        holds: async () => [
          {
            name: "Ceramic Coating",
            matchWords: ["ceramic"],
            reason: "The installer is away.",
            onHold: true,
            changedAt: "2026-12-13T00:00:00Z",
          },
        ],
      }),
    );
    expect(out.onHold).toBe("Ceramic Coating is on hold. The installer is away.");
  });
});

describe("a figure no lookup returned is never sent", () => {
  test("the check itself", () => {
    const results = ['{"price":"$380.00","withTax":"$405.18"}'];
    expect(ungroundedAmounts("It's $380 before tax, $405.18 with tax.", results)).toEqual([]);
    expect(ungroundedAmounts("Two of them is $760.", results)).toEqual(["$760"]);
    expect(ungroundedAmounts("About $400.", results)).toEqual(["$400"]);
    expect(ungroundedAmounts("It is $1,250.00.", ['{"price":"$1,250.00"}'])).toEqual([]);
    expect(ungroundedAmounts("It is $380.", [])).toEqual(["$380"]);
    expect(ungroundedAmounts("No price on your list for that.", [])).toEqual([]);
  });

  test("a price the model made up is replaced, and the draft is kept in the audit", async () => {
    const store = memory();
    const reply = await ask("How much is ceramic on a Tahoe?", {
      ...scripted(
        call("price_for", { service: "Ceramic Coating", vehicle: "Tahoe", size: null }),
        say("Ceramic coating on a Tahoe is usually around $1,200."),
      ),
      store,
    });
    expect(reply.text).toBe(NO_FIGURE);
    expect(store.messages.at(-1)!.body).toBe(NO_FIGURE);
    expect(store.calls.at(-1)).toMatchObject({
      tool: "reply_check",
      outcome: "refused",
      arguments: { draft: "Ceramic coating on a Tahoe is usually around $1,200." },
    });
    expect(store.calls.at(-1)!.error).toContain("$1,200");
  });

  test("a price remembered from earlier in the conversation is not enough: it must be read again", async () => {
    const store = memory();
    const first = await ask("Full detail on an SUV?", {
      ...scripted(
        call("price_for", { service: "Full Detail", vehicle: null, size: "suv" }),
        say("Full Detail, SUV: $380.00 before tax."),
      ),
      store,
    });
    expect(first.text).toBe("Full Detail, SUV: $380.00 before tax.");
    const second = await ask(
      "Say that again",
      { ...scripted(say("It was $380.00 before tax.")), store },
      first.conversationId,
    );
    expect(second.text).toBe(NO_FIGURE);
  });

  test("a total the model added up itself is not sent", async () => {
    const store = memory();
    const reply = await ask("Two SUVs, full detail?", {
      ...scripted(
        call("price_for", { service: "Full Detail", vehicle: null, size: "suv" }),
        say("Each is $380.00, so two is $760.00 before tax."),
      ),
      store,
    });
    expect(reply.text).toBe(NO_FIGURE);
  });
});

describe("it never just says no: what it can't do is written down", () => {
  test("pass_on writes his own words, the conversation, the message and an open request", async () => {
    const store = memory();
    const reply = await ask("Book Maria in for Friday at 10", {
      ...scripted(
        call(PASS_ON, { what: "Book Maria for Friday at 10." }),
        say("That's noted and passed on."),
      ),
      store,
    });
    expect(reply).toMatchObject({ noted: true, lookups: 0, text: "That's noted and passed on." });
    expect(store.requests).toEqual([
      {
        conversationId: reply.conversationId,
        messageId: store.messages[0]!.id,
        ownerId: OWNER,
        asked: "Book Maria in for Friday at 10",
        summary: "Book Maria for Friday at 10.",
        notedBy: "assistant",
      },
    ]);
    // pass_on is not a registry tool and touches nothing else.
    expect(TOOLS.some((t) => t.name === PASS_ON)).toBe(false);
    expect(store.calls).toEqual([]);
  });

  test("if the model turns him down without noting it, the code notes it and says so", async () => {
    const store = memory();
    const reply = await ask("Text Jeffrey that I'm running late", {
      ...scripted(say("I can’t send texts from here.")),
      store,
    });
    expect(reply.noted).toBe(true);
    expect(reply.text).toBe(`I can’t send texts from here.\n\n${NOTED}`);
    expect(store.requests[0]).toMatchObject({
      asked: "Text Jeffrey that I'm running late",
      summary: null,
      notedBy: "safety_net",
    });
  });

  test("if the model notes it but forgets to say so, he is still told", async () => {
    const store = memory();
    const reply = await ask("Move Ana to Tuesday", {
      ...scripted(call(PASS_ON, { what: "Move Ana to Tuesday." }), say("Okay.")),
      store,
    });
    expect(reply.text).toBe(`Okay.\n\n${NOTED}`);
  });

  test("one message makes one request, however many times the model asks", async () => {
    const store = memory();
    await ask("Do two things", {
      ...scripted(
        {
          text: "",
          calls: [
            { id: "a", name: PASS_ON, arguments: '{"what":"First."}' },
            { id: "b", name: PASS_ON, arguments: '{"what":"Second."}' },
          ],
        },
        say("Both are noted and passed on."),
      ),
      store,
    });
    expect(store.requests).toHaveLength(1);
  });

  test("if it can't be written down he is told that, never that it was passed on", async () => {
    const store = memory();
    store.fail.request = true;
    const reply = await ask("Refund Sam", {
      ...scripted(say("I'm not able to refund payments.")),
      store,
    });
    expect(reply.noted).toBe(false);
    expect(reply.text).toBe(`I'm not able to refund payments.\n\n${NOT_NOTED}`);
    expect(reply.text).not.toContain("passed it on");
  });

  test("a model that never settles on an answer is stopped, and the question is noted", async () => {
    const store = memory();
    const steps = Array.from({ length: MAX_STEPS + 2 }, (_, i) =>
      call("unconfirmed_upcoming", {}, `c${i}`),
    );
    const { model, seen } = scripted(...steps);
    const reply = await ask("Loop", { model, store });
    expect(seen).toHaveLength(MAX_STEPS);
    expect(reply).toMatchObject({ text: NOTED, noted: true, lookups: MAX_STEPS });
    expect(store.calls).toHaveLength(MAX_STEPS);
  });

  test("an empty answer is noted rather than sent as a blank", async () => {
    const store = memory();
    const reply = await ask("Hm", { ...scripted(say("   ")), store });
    expect(reply.text).toBe(NOTED);
    expect(store.requests).toHaveLength(1);
  });

  test("what counts as turning him down", () => {
    for (const s of [
      "I can't do that.",
      "I cannot move appointments.",
      "I’m not able to send texts.",
      "I am unable to refund that.",
    ])
      expect({ s, refusal: soundsLikeRefusal(s) }).toEqual({ s, refusal: true });
    for (const s of [
      "There's no price on your list for that.",
      "I don't have that.",
      "Nothing on today.",
      "The lookup failed. Nothing was changed.",
    ])
      expect({ s, refusal: soundsLikeRefusal(s) }).toEqual({ s, refusal: false });
    expect(saysNoted("That's noted and passed on.")).toBe(true);
    expect(saysNoted("Your question has been passed on.")).toBe(true);
    expect(saysNoted("Okay.")).toBe(false);
  });
});

describe("what it is told on every message", () => {
  const rules = assistantInstructions(NOW);

  test("it holds nothing about the people who build and run the app, and passes such questions on", () => {
    expect(rules).toContain("THE PEOPLE WHO BUILD AND RUN THIS APP");
    expect(rules).toContain("You hold no information about them");
    for (const word of ["fees", "delivery", "performance", "what they have or have not done"])
      expect(rules).toContain(word);
    expect(rules).toContain("do not speculate");
    expect(rules).toMatch(new RegExp(`Call ${PASS_ON} with his question`));
  });

  test("it states nothing it has not read from a tool", () => {
    expect(rules).toContain("FACTS COME ONLY FROM TOOLS");
    expect(rules).toMatch(
      /Never state a price, a date, a time, a total, a count or a customer detail/,
    );
    expect(rules).toContain("unless a tool returned it for this message");
    expect(rules).toContain("If a tool did not return it, say you do not have it.");
    expect(rules).toContain("give no number at all");
  });

  test("it is told it can only look things up and must never say I can't and stop", () => {
    expect(rules).toContain("You can only look things up");
    expect(rules).toContain(`Never answer "I can't do that"`);
  });

  test("it carries nothing about the agency itself, so there is nothing to leak", () => {
    expect(rules).not.toMatch(/agency|invoice|retainer|per month|contract/i);
    expect(rules).not.toMatch(/\$\d/);
  });

  test("the date it is given is the shop's day, not the server's", () => {
    // 03:30 UTC on the 20th is still Saturday evening the 19th in New York.
    expect(todayLine(Date.parse("2026-12-20T03:30:00Z"))).toBe(
      "Right now it is Saturday, December 19, 2026 (2026-12-19), 10:30 PM, shop time (New York).",
    );
  });
});

describe("wording he reads", () => {
  const BANNED =
    /leveraged|spearheaded|utilized|synergy|passionate|results-driven|thought leader|!/i;
  const NAMES = /\bAI\b|assistant|GPT|OpenAI|Lovable|GoHighLevel|HighLevel|chatbot|\bbot\b/i;

  test("the fixed sentences are plain, with no exclamation marks and no banned words", () => {
    for (const s of [NOTED, NOT_NOTED, NO_FIGURE, NO_RECORD, NO_ANSWER, ...ASSISTANT_STARTERS]) {
      expect({ s, bad: BANNED.test(s) }).toEqual({ s, bad: false });
      expect({ s, named: NAMES.test(s) }).toEqual({ s, named: false });
    }
  });

  const view = (over: Partial<Parameters<typeof AssistantView>[0]> = {}) =>
    renderToStaticMarkup(
      <AssistantView
        lines={[]}
        status="success"
        draft=""
        onDraft={() => {}}
        onSend={() => {}}
        onNew={() => {}}
        waitingFor={null}
        failed={false}
        online
        {...over}
      />,
    );
  const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'");

  test("the empty screen says what it does and that it changes nothing", () => {
    const text = words(view());
    expect(text).toContain("It only looks things up; it changes nothing.");
    expect(text).toContain("written down and passed on");
    for (const q of ASSISTANT_STARTERS) expect(text).toContain(q);
    expect(BANNED.test(text)).toBe(false);
    expect(NAMES.test(text)).toBe(false);
  });

  test("a conversation shows both sides in order and hides the starters", () => {
    const html = view({
      lines: [
        { id: "1", role: "owner", body: "What's on today?" },
        { id: "2", role: "assistant", body: "Nothing in the calendar today." },
      ],
    });
    expect(html.indexOf("What&#x27;s on today?")).toBeLessThan(
      html.indexOf("Nothing in the calendar today."),
    );
    expect(words(html)).not.toContain("Try one of these");
    expect(words(html)).toContain("Start a new conversation");
  });

  test("a failed send says so and says his words are kept; offline locks the button and says why", () => {
    expect(words(view({ failed: true, draft: "What's on?" }))).toContain(
      "That didn't send. Your message is still in the box below.",
    );
    const offline = view({ online: false, draft: "What's on?" });
    expect(words(offline)).toContain(
      "Offline. You can't ask right now. What you've typed stays in the box.",
    );
    expect(offline).toMatch(/<button type="submit" disabled=""/);
    expect(view({ draft: "What's on?" })).not.toMatch(/<button type="submit" disabled=""/);
    // Nothing to send, nothing to tap.
    expect(view()).toMatch(/<button type="submit" disabled=""/);
  });

  test("while an answer is being looked up his message is shown and the button is locked", () => {
    const html = view({ waitingFor: "Who needs confirming?", draft: "next" });
    expect(words(html)).toContain("Who needs confirming?");
    expect(words(html)).toContain("Looking that up…");
    expect(html).toMatch(/<button type="submit" disabled=""/);
  });

  test("it is a tab of its own beside the others", () => {
    expect(OWNER_TAB_PATHS).toContain("/app/assistant");
    expect(ownerTabForPath("/app/assistant")).toBe("/app/assistant");
    expect(ownerLocationTitle("/app/assistant")).toBe("Ask");
  });
});
