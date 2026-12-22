// Ask and the Waiting screen say the same thing. Offline: no provider, no send.
//
// 21 Dec 2026, the owner's first evening: where_things_stand said total 0 with
// "customersWaitingOnAReply: 5" beside it, and offered the same five people
// twice, once as missed bookings and once as replies. They were the same five
// (each conversation's only ask was its missed website request). These tests
// hold the two rules that came out of it, for any state:
//   1. the parts printed beside the total add up to it;
//   2. no two offers cover the same piece of work.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Conversation } from "../src/lib/owner/inbox";
import type { Inquiry } from "../src/lib/owner/quotes";
import type { OwnerRequest } from "../src/lib/owner/types";
import {
  MISSED_HEADING,
  WAITING_HEADINGS,
  waitingCounts,
  waitingLists,
  waitingPiles,
  waitingTotal,
} from "../src/lib/owner/waiting";
import { runTool } from "../src/server/assistant/registry.server";
import {
  NOW,
  OWNER,
  appt,
  fakeActs,
  fakeCalendar,
  fakeReads,
  fakeSends,
  memory,
} from "./assistant-kit";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const turn = { conversationId: "cv", messageId: "message", ownerId: OWNER };
const ports = (reads = fakeReads()) => ({
  now: NOW,
  reads,
  acts: fakeActs(),
  calendar: fakeCalendar(),
  sends: fakeSends(),
});
const noBooks = { quotes: [], testQuotes: [], payments: [], quoteNotes: [], moneyNotes: [] };

type How = "wrote" | "requested" | "answered";
const conv = (id: string, how: How, at: number): Conversation => ({
  id,
  contactId: `contact-${id}`,
  name: `Person ${id}`,
  phone: null,
  email: null,
  preview: "",
  lastAt: iso(at),
  lastDirection: how === "wrote" ? "inbound" : "outbound",
  standing:
    how === "answered"
      ? { state: "answered", ask: "wrote", askedAt: iso(at), notice: false }
      : { state: "waiting", ask: how, askedAt: iso(at), notice: how === "requested" },
});
const inquiry = (id: string, at: number): Inquiry => ({
  id,
  name: `Person ${id}`,
  email: null,
  phone: null,
  service: "Tint",
  vehicle: null,
  receivedAt: iso(at),
  source: "website",
});

/** A small repeatable random source, so a failure can be run again. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type State = {
  requests: OwnerRequest[];
  inquiries: Inquiry[];
  conversations: Conversation[];
  /** The piece of work each record stands for, keyed as the offer names it. */
  work: Map<string, string>;
};

/**
 * People in every combination: a booking request (to come, just passed, or
 * long gone), a quote asked for (its own, or the same record as the request),
 * and a conversation where they wrote, only asked through the website, or were
 * answered. A conversation whose only ask is the website request is the same
 * work as that request.
 */
function anyState(seed: number): State {
  const r = rng(seed);
  const state: State = { requests: [], inquiries: [], conversations: [], work: new Map() };
  const people = Math.floor(r() * 9);
  for (let i = 0; i < people; i++) {
    const p = `p${seed}-${i}`;
    let requestId: string | null = null;
    if (r() < 0.6) {
      requestId = `req-${p}`;
      const start = NOW + [3 * DAY, -1 * DAY, -10 * DAY][Math.floor(r() * 3)]!;
      state.requests.push(appt(requestId, `Person ${p}`, iso(start)));
      state.work.set(requestId, `request:${requestId}`);
      if (r() < 0.5) state.inquiries.push(inquiry(requestId, NOW - DAY));
    }
    if (r() < 0.4) {
      const id = `inq-${p}`;
      state.inquiries.push(inquiry(id, NOW - 2 * DAY));
      state.work.set(id, `inquiry:${id}`);
    }
    if (r() < 0.7) {
      const id = `conv-${p}`;
      const how: How = requestId
        ? (["wrote", "requested", "answered"] as const)[Math.floor(r() * 3)]!
        : r() < 0.5
          ? "wrote"
          : "answered";
      state.conversations.push(conv(id, how, NOW - Math.floor(r() * 5 * DAY)));
      state.work.set(id, how === "requested" ? `request:${requestId}` : `message:${id}`);
    }
  }
  return state;
}

const readsOf = (s: State) =>
  fakeReads({
    week: async () => ({ jobs: [], requests: [] }),
    unconfirmed: async () => s.requests,
    conversations: async () => s.conversations,
    books: async () => noBooks,
    inquiries: async () => s.inquiries,
  });

type Standing = {
  waitingOnHim: { total: number; confirmABooking: number; priceAJob: number; reply: number };
  missedCloseTheseOut: number;
  mayOffer: { offer: string; about: string }[];
  names: string;
};
const stand = async (s: State, store = memory()) =>
  (await runTool("where_things_stand", {}, turn, ports(readsOf(s)), store)).forModel as Standing;

/** Which pile each offer speaks for, so its records can be checked. */
const OFFER_PILE = {
  confirm_bookings: "confirm",
  price_jobs: "price",
  reply_waiting: "reply",
  close_missed: "missed",
} as const;

describe("the night it went wrong: five missed bookings, and the same five people's conversations", () => {
  const five: State = { requests: [], inquiries: [], conversations: [], work: new Map() };
  for (let i = 0; i < 5; i++) {
    five.requests.push(appt(`req-${i}`, `Person ${i}`, iso(NOW - (20 + i) * DAY)));
    five.conversations.push(conv(`conv-${i}`, "requested", NOW - (22 + i) * DAY));
  }

  test("Ask says what Waiting shows: nothing counted, Reply 0, five under Missed, and they are offered once", async () => {
    const out = await stand(five);
    expect(out.waitingOnHim).toEqual({ total: 0, confirmABooking: 0, priceAJob: 0, reply: 0 });
    expect(out.missedCloseTheseOut).toBe(5);
    expect(out.mayOffer.map((o) => o.offer)).toEqual(["close_missed"]);
    expect(out.mayOffer[0]?.about).toContain(MISSED_HEADING);
    expect(JSON.stringify(out)).not.toMatch(/waiting on a reply/i);
  });

  test("asking who is waiting on a reply names nobody: a website request is a booking, not a message", async () => {
    const out = (await runTool("waiting_on_reply", {}, turn, ports(readsOf(five)), memory()))
      .forModel as { waiting: unknown[]; waitingCount: number; group: string };
    expect(out).toMatchObject({ waiting: [], waitingCount: 0, group: WAITING_HEADINGS.reply });
  });

  test("the bookings look-up puts them under Missed too, and nothing under Confirm", async () => {
    const out = (await runTool("unconfirmed_upcoming", {}, turn, ports(readsOf(five)), memory()))
      .forModel as Record<string, unknown>;
    expect(out).toMatchObject({
      upcomingCount: 0,
      timeJustPassedStillToConfirm: 0,
      missedCloseTheseOut: 5,
    });
  });
});

describe("for any state", () => {
  const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);

  test("the parts printed beside the total add up to it, and each equals the Waiting screen's own group", async () => {
    for (const seed of SEEDS) {
      const s = anyState(seed);
      const out = await stand(s);
      const w = out.waitingOnHim;
      expect({ seed, sum: w.confirmABooking + w.priceAJob + w.reply }).toEqual({
        seed,
        sum: w.total,
      });
      // Every number under waitingOnHim is either the total or one of its parts.
      expect(Object.keys(w).sort()).toEqual(["confirmABooking", "priceAJob", "reply", "total"]);
      const screen = waitingLists(s, NOW);
      expect({ seed, ...w, missed: out.missedCloseTheseOut }).toEqual({
        seed,
        total: waitingTotal(waitingCounts(screen))!,
        confirmABooking: screen.confirm.length,
        priceAJob: screen.price.length,
        reply: screen.reply.length,
        missed: screen.missed.length,
      });
    }
  });

  test("no two offers cover the same work, and the look-ups give the same numbers", async () => {
    let offered = 0;
    for (const seed of SEEDS) {
      const s = anyState(seed);
      const out = await stand(s);
      const piles = waitingPiles(s, NOW);
      const seen = new Map<string, string>();
      for (const o of out.mayOffer) {
        const pile = OFFER_PILE[o.offer as keyof typeof OFFER_PILE];
        expect({ seed, offer: o.offer, known: pile !== undefined }).toEqual({
          seed,
          offer: o.offer,
          known: true,
        });
        const ids = piles[pile] ?? [];
        // The number in the offer's words is the number of records under it.
        expect({ seed, about: o.about, says: Number(/\d+/.exec(o.about)?.[0]) }).toEqual({
          seed,
          about: o.about,
          says: ids.length,
        });
        for (const id of ids) {
          const work = s.work.get(id)!;
          expect({ seed, work, alsoUnder: seen.get(work) ?? null }).toEqual({
            seed,
            work,
            alsoUnder: null,
          });
          seen.set(work, o.offer);
          offered++;
        }
      }
      const reply = (await runTool("waiting_on_reply", {}, turn, ports(readsOf(s)), memory()))
        .forModel as { waitingCount: number };
      expect({ seed, reply: reply.waitingCount }).toEqual({ seed, reply: out.waitingOnHim.reply });
      const bookings = (
        await runTool("unconfirmed_upcoming", {}, turn, ports(readsOf(s)), memory())
      ).forModel as {
        upcomingCount: number;
        timeJustPassedStillToConfirm: number;
        missedCloseTheseOut: number;
      };
      expect({
        seed,
        confirm: bookings.upcomingCount + bookings.timeJustPassedStillToConfirm,
        missed: bookings.missedCloseTheseOut,
      }).toEqual({
        seed,
        confirm: out.waitingOnHim.confirmABooking,
        missed: out.missedCloseTheseOut,
      });
    }
    // The states are not all empty: the check above really ran.
    expect(offered).toBeGreaterThan(300);
  });

  test("a pile that could not be read is unknown, and so is the total: never a confident zero beside a number", async () => {
    const s = anyState(7);
    const broken = fakeReads({
      week: async () => ({ jobs: [], requests: [] }),
      unconfirmed: async () => s.requests,
      conversations: async () => {
        throw new Error("unread");
      },
      books: async () => noBooks,
      inquiries: async () => s.inquiries,
    });
    const out = (await runTool("where_things_stand", {}, turn, ports(broken), memory()))
      .forModel as { waitingOnHim: Record<string, unknown>; mayOffer: { offer: string }[] };
    expect(out.waitingOnHim["reply"]).toBe("could not be read just now");
    expect(out.waitingOnHim["total"]).toBe("could not be read just now");
    expect(out.mayOffer.map((o) => o.offer)).not.toContain("reply_waiting");
  });
});

describe("one name for each pile, the screen's", () => {
  test("Ask is handed the Waiting screen's headings, and the tool takes its piles from the one place", () => {
    const src = readFileSync(
      join(import.meta.dir, "../src/server/assistant/tools/standing.server.ts"),
      "utf8",
    );
    expect(src).toContain("waitingPiles(");
    // The looser rule that counted a website request as a reply is not used by any tool.
    for (const f of ["standing", "messages", "unconfirmed"])
      expect(
        readFileSync(join(import.meta.dir, `../src/server/assistant/tools/${f}.server.ts`), "utf8"),
      ).not.toMatch(/waitingMinutes|missedBookingRequests|customersWaitingOnAReply/);
  });
  test("the words handed to the model name all four headings", async () => {
    const out = await stand(anyState(3));
    for (const h of [...Object.values(WAITING_HEADINGS), MISSED_HEADING])
      expect(out.names).toContain(h);
  });
});
