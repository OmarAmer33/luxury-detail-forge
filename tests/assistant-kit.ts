// Shared pieces for the assistant's offline tests: a scripted model, an
// in-memory record and made-up shop data. No model, no CRM, no Wave and no
// database is reached.
import { assistantTurn } from "../src/server/assistant/brain.server";
import type { ModelPort, ModelStep } from "../src/server/assistant/model.server";
import type { AnyTool, ToolPorts } from "../src/server/assistant/registry.server";
import type { Appointment, AssistantReads, JobLine } from "../src/server/assistant/reads.server";
import type {
  ActionRecord,
  AssistantStore,
  HeldAction,
  KeptItem,
  KeptRecord,
  RequestRecord,
  StoredMessage,
  ToolCallRecord,
} from "../src/server/assistant/store.server";
import type {
  ActWrites,
  CalendarWrites,
  CustomerSends,
  SendEnd,
} from "../src/server/assistant/writes.server";
import type { SendOutcome, SendRecord } from "../src/server/assistant/store.server";
import { CATALOG_SNAPSHOT } from "../src/lib/owner/quotes-catalog";
import type { MapRow } from "../src/lib/owner/quotes";
import type { Conversation } from "../src/lib/owner/inbox";
import type { OwnerRequest } from "../src/lib/owner/types";

// Saturday 19 December 2026, 11:00 AM in New York.
export const NOW = Date.parse("2026-12-19T16:00:00Z");
export const OWNER = "00000000-0000-4000-8000-0000000000aa";

export const appt = (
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
export const MAP: MapRow[] = [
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

export const PEOPLE = [
  { contactId: "ct-maria", name: "Maria Lopez", phone: "(908) 555-0101", email: null },
  { contactId: "ct-sam", name: "Sam Ortiz", phone: "(908) 555-0102", email: null },
  { contactId: "ct-sam2", name: "Sam Ortega", phone: "(908) 555-0103", email: null },
];
export const APPOINTMENTS: Appointment[] = [
  { ...appt("j1", "Maria Lopez", "2026-12-21T14:30:00Z", 4), status: "confirmed" },
  { ...appt("j3", "Later Week", "2026-12-23T15:00:00Z", 2), status: "confirmed" },
  { ...appt("r1", "Jeffrey Stone", "2026-12-21T16:00:00Z"), status: "new" },
];
export const JOBS: JobLine[] = [
  {
    id: "00000000-0000-4000-8000-00000000j001",
    name: "Maria Lopez",
    vehicle: "2022 Honda Accord",
    service: "Full Detail",
    status: "ready",
    scheduledStart: "2026-12-18T14:30:00Z",
    doneAt: null,
    invoiced: false,
  },
];
const convo = (id: string, name: string, over: Partial<Conversation> = {}): Conversation => ({
  id,
  contactId: `ct-${id}`,
  name,
  phone: "(908) 555-0101",
  email: null,
  preview: "Is Tuesday still good?",
  lastAt: "2026-12-19T13:00:00Z",
  lastDirection: "inbound",
  ...over,
});
export const CONVERSATIONS: Conversation[] = [
  convo("cv1", "Maria Lopez", {
    standing: { state: "waiting", ask: "wrote", askedAt: "2026-12-19T13:00:00Z", notice: false },
  }),
  convo("cv2", "Ana Ruiz", {
    lastAt: "2026-12-18T15:00:00Z",
    standing: { state: "waiting", ask: "requested", askedAt: "2026-12-18T15:00:00Z", notice: true },
  }),
  convo("cv3", "Sam Ortiz", {
    lastDirection: "outbound",
    standing: { state: "answered", ask: null, askedAt: null, notice: false },
  }),
];

/** Reversible writes that only remember what they were asked to do. */
export function fakeActs(over: Partial<ActWrites> = {}): ActWrites & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    finishJob: async (id) => {
      log.push(`finish ${id}`);
      return "ready";
    },
    reopenJob: async (id, to) => void log.push(`reopen ${id} ${to}`),
    blockTime: async (s, e, title) => {
      log.push(`block ${s} ${e} ${title}`);
      return "blk-1";
    },
    unblock: async (id) => void log.push(`unblock ${id}`),
    ...over,
  };
}
/** Calendar writes that only remember. Anything in `log` means a customer's appointment was touched. */
export function fakeCalendar(
  over: Partial<CalendarWrites> = {},
): CalendarWrites & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    book: async (i) => {
      log.push(`book ${i.contactId} ${i.startIso} ${i.endIso} ${i.title}`);
      return "new-appt";
    },
    move: async (id, s, e, status) => void log.push(`move ${id} ${s} ${e} ${status}`),
    cancel: async (id) => void log.push(`cancel ${id}`),
    ...over,
  };
}
/** Sends that only remember. Anything in `log` means something was handed over to go to a customer. */
export function fakeSends(
  over: { text?: (name: string) => SendEnd; quote?: () => SendEnd; again?: () => SendEnd } = {},
): CustomerSends & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    text: async (m) => {
      log.push(`text ${m.contactId} ${m.phone} ${m.body}`);
      return over.text?.(m.name) ?? { state: "sent" };
    },
    quote: async (q) => {
      log.push(
        `quote ${q.email} ${q.lines.map((l) => `${l.productId}:${l.unitCents}:${l.taxId}`).join(",")}${
          q.discount
            ? ` less ${q.discount.kind === "amount" ? q.discount.cents : `${q.discount.percent}%`}`
            : ""
        }`,
      );
      return over.quote?.() ?? { state: "sent", waveId: "est-1", number: "107" };
    },
    again: async (q) => {
      log.push(`again ${q.quoteId} ${q.email} ${q.totalCents}`);
      return over.again?.() ?? { state: "sent", waveId: q.quoteId, number: q.number };
    },
  };
}
export const ports = (over: Partial<ToolPorts> = {}): ToolPorts => ({
  now: NOW,
  reads: fakeReads(),
  acts: fakeActs(),
  calendar: fakeCalendar(),
  sends: fakeSends(),
  ...over,
});

export function fakeReads(
  over: Partial<AssistantReads> = {},
): AssistantReads & { weeks: string[] } {
  const weeks: string[] = [];
  return {
    weeks,
    inquiries: async () => [],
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
    consent: async () => [],
    sendCheck: async () => ({
      textsOn: true,
      quotesOn: true,
      phoneClear: () => true,
      emailClear: () => true,
    }),
    waveCustomers: async () => [
      { id: "wc-maria", name: "Maria Lopez", email: "maria@example.com", phone: "(908) 555-0101" },
    ],
    priceMap: async () => MAP,
    holds: async () => [],
    priceList: async () => CATALOG_SNAPSHOT,
    conversations: async () => CONVERSATIONS,
    thread: async () => [],
    appointments: async (fromMs, toMs) =>
      APPOINTMENTS.filter(
        (a) => Date.parse(a.startTime) >= fromMs && Date.parse(a.startTime) < toMs,
      ),
    people: async (name) =>
      PEOPLE.filter((p) => p.name.toLowerCase().includes(name.toLowerCase().split(" ")[0] ?? "")),
    books: async () => ({
      quotes: [],
      testQuotes: [],
      payments: [],
      moneyNotes: [],
      quoteNotes: [],
    }),
    invoices: async () => [],
    jobs: async () => JOBS.map((j) => ({ ...j })),
    blocks: async () => [],
    ...over,
  };
}

export type Memory = AssistantStore & {
  conversations: { id: string; ownerId: string; channel: string }[];
  messages: (StoredMessage & { conversationId: string })[];
  calls: ToolCallRecord[];
  requests: RequestRecord[];
  actions: (ActionRecord & { id: string; kind: "done" | "undone"; reverses: string | null })[];
  questions: {
    id: string;
    conversationId: string;
    ownerId: string;
    kind: "asked" | "yes" | "no" | "dropped";
    actions: HeldAction[];
    answers: string | null;
    at: number;
  }[];
  keptRows: (KeptItem & { ownerId: string; removed: boolean })[];
  sends: (SendRecord & {
    id: string;
    outcome: SendOutcome | "started";
    waveId: string | null;
    at: number;
  })[];
  /** Makes the next writes of one kind fail, to prove what happens when the record can't be kept. */
  failing: Partial<
    Record<
      "action" | "undone" | "ask" | "answer" | "keep" | "send" | "sendEnd" | "sentRead",
      boolean
    >
  >;
  fail: Partial<Record<"message" | "reply" | "call" | "request", boolean>>;
  /** When a question was asked, for the freshness rule. Tests move it. */
  clock: () => number;
};
export function memory(): Memory {
  const claims = new Set<string>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const m: Memory = {
    conversations: [],
    messages: [],
    calls: [],
    requests: [],
    actions: [],
    questions: [],
    keptRows: [],
    sends: [],
    async startSend(row) {
      if (m.failing.send) throw new Error("send record down");
      const r = { ...row, id: id(), waveId: null, at: m.clock() };
      m.sends.push(r);
      return r.id;
    },
    async finishSend(sendId, _owner, end) {
      if (m.failing.sendEnd) throw new Error("send outcome down");
      const r = m.sends.find((x) => x.id === sendId && x.outcome === "started");
      if (!r) throw new Error("no started send");
      r.outcome = end.outcome;
      r.reason = end.reason;
      r.waveId = end.waveId ?? null;
    },
    failing: {},
    fail: {},
    clock: () => NOW,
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
    async question(questionId, ownerId) {
      const asked = m.questions.find(
        (q) => q.id === questionId && q.ownerId === ownerId && q.kind === "asked",
      );
      if (!asked) return null;
      const answer = m.questions.find((q) => q.answers === questionId)?.kind ?? null;
      return {
        id: asked.id,
        askedAt: new Date(asked.at).toISOString(),
        actions: asked.actions,
        answer: answer === "asked" ? null : answer,
      };
    },
    async quoteSends(since) {
      if (m.failing.sentRead) throw new Error("send record down");
      return m.sends
        .filter(
          (r) =>
            r.kind === "quote" &&
            (r.outcome === "sent" || r.outcome === "unsure" || r.outcome === "started") &&
            r.at >= Date.parse(since),
        )
        .sort((a, b) => b.at - a.at)
        .map((r) => ({
          at: new Date(r.at).toISOString(),
          outcome: r.outcome as "sent" | "unsure" | "started",
          recipient: r.recipient,
          recipientName: r.recipientName,
          basis: r.basis,
          // As the database gives it back: plain JSON.
          detail: r.detail === undefined ? null : JSON.parse(JSON.stringify(r.detail)),
          waveId: r.waveId,
        }));
    },
    async replacedQuotes() {
      return m.sends.flatMap((r) => {
        const old = (r.detail as { replaces?: { id?: string } } | undefined)?.replaces?.id;
        return r.outcome === "sent" && r.waveId && old ? [{ oldId: old, newId: r.waveId }] : [];
      });
    },
    async recordToolCall(row) {
      if (m.fail.call) throw new Error("db down");
      m.calls.push(row);
    },
    async recordAction(row) {
      if (m.failing.action) throw new Error("db down");
      const r = { ...row, id: id(), kind: "done" as const, reverses: null };
      m.actions.push(r);
      return r.id;
    },
    async claimUndo(actionId, turn) {
      const key = `${turn.ownerId}:${turn.conversationId}:${actionId}`;
      if (claims.has(key)) return false;
      claims.add(key);
      return true;
    },
    async releaseUndo(actionId, ownerId) {
      for (const key of claims)
        if (key.startsWith(`${ownerId}:`) && key.endsWith(`:${actionId}`)) claims.delete(key);
    },
    async recordUndone(action, turn) {
      if (m.failing.undone) throw new Error("db down");
      if (m.actions.some((a) => a.reverses === action.id)) throw new Error("already undone");
      m.actions.push({
        ...turn,
        id: id(),
        kind: "undone",
        reverses: action.id,
        tool: action.tool,
        permission: action.permission,
        summary: action.summary,
        arguments: {},
        undo: null,
      });
    },
    async lastActions(conversationId, ownerId) {
      const mine = m.actions.filter(
        (a) => a.conversationId === conversationId && a.ownerId === ownerId,
      );
      const back = new Set(mine.map((a) => a.reverses).filter(Boolean));
      const left = mine.filter((a) => a.kind === "done" && !back.has(a.id)).reverse();
      const first = left[0];
      return first ? left.filter((a) => a.messageId === first.messageId) : [];
    },
    async ask(row) {
      if (m.failing.ask) throw new Error("db down");
      const q = { ...row, id: id(), kind: "asked" as const, answers: null, at: m.clock() };
      m.questions.push(q);
      return q.id;
    },
    async openQuestion(conversationId, ownerId) {
      const mine = m.questions.filter(
        (q) => q.conversationId === conversationId && q.ownerId === ownerId,
      );
      const asked = [...mine].reverse().find((q) => q.kind === "asked");
      if (!asked || mine.some((q) => q.answers === asked.id)) return null;
      return { id: asked.id, askedAt: new Date(asked.at).toISOString(), actions: asked.actions };
    },
    async answer(questionId, kind, turn) {
      if (m.failing.answer) throw new Error("db down");
      if (m.questions.some((q) => q.answers === questionId)) throw new Error("already answered");
      m.questions.push({
        ...turn,
        id: id(),
        kind,
        actions: [],
        answers: questionId,
        at: m.clock(),
      });
    },
    async keep(row: KeptRecord) {
      if (m.failing.keep) throw new Error("db down");
      const k = {
        id: id(),
        kind: row.kind,
        customerKey: row.customerKey,
        customerName: row.customerName,
        body: row.body,
        dueAt: row.dueAt,
        createdAt: new Date(NOW).toISOString(),
        ownerId: row.ownerId,
        removed: false,
      };
      m.keptRows.push(k);
      return k.id;
    },
    async setKeptRemoved(keptId, ownerId, removed) {
      const k = m.keptRows.find((x) => x.id === keptId && x.ownerId === ownerId);
      if (!k) throw new Error("not found");
      k.removed = removed;
    },
    async kept(ownerId, kind) {
      return m.keptRows.filter((k) => k.ownerId === ownerId && k.kind === kind && !k.removed);
    },
    async captureRequest(row) {
      if (m.fail.request) throw new Error("db down");
      m.requests.push(row);
      return id();
    },
  };
  return m;
}

export const say = (text: string): ModelStep => ({ text, calls: [] });
export const call = (name: string, args: unknown, id = "c1"): ModelStep => ({
  text: "",
  calls: [{ id, name, arguments: typeof args === "string" ? args : JSON.stringify(args) }],
});
/** A model that plays back fixed steps and keeps what it was sent. */
export function scripted(...steps: (ModelStep | Error)[]) {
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

export const ask = (
  text: string,
  deps: {
    model: ModelPort;
    store: Memory;
    reads?: AssistantReads;
    acts?: ActWrites;
    calendar?: CalendarWrites;
    sends?: CustomerSends;
    tools?: readonly AnyTool[];
    now?: number;
  },
  conversationId: string | null = null,
  ownerId: string = OWNER,
) =>
  assistantTurn(
    { ownerId, channel: "test_channel", conversationId, text },
    {
      model: deps.model,
      store: deps.store,
      reads: deps.reads ?? fakeReads(),
      acts: deps.acts ?? fakeActs(),
      calendar: deps.calendar ?? fakeCalendar(),
      sends: deps.sends ?? fakeSends(),
      now: () => deps.now ?? NOW,
      ...(deps.tools ? { tools: deps.tools } : {}),
    },
  );
