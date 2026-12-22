// Everything that needs the owner, whatever kind of thing it is. Pure.
//
// One definition feeds the Waiting screen, the count on its tab and the line
// on Today, so the three can never disagree about whether he is clear.
import type { Conversation } from "./inbox";
import { unansweredSince } from "./inbox";
import type { Inquiry } from "./quotes";
import { OWNER_TZ, nyWall, timeOfDay } from "./time";
import type { OwnerRequest } from "./types";

export const WAITING_GROUPS = ["confirm", "price", "reply"] as const;
export type WaitingGroup = (typeof WAITING_GROUPS)[number];

/** The headings on the Waiting screen, in the order they are shown. */
export const WAITING_HEADINGS: Record<WaitingGroup, string> = {
  confirm: "Confirm a booking",
  price: "Price a job",
  reply: "Reply",
};

/** The heading of the fourth list: requests whose time is long gone. Never counted. */
export const MISSED_HEADING = "Missed — close these out";

/**
 * The line between live and dead. A booking request whose asked-for time went
 * by longer ago than this is no longer something to do today: it leaves the
 * count and is listed under MISSED_HEADING to be closed out. Two days, so a
 * Saturday-morning request is still live when the shop reopens on Monday
 * (Sunday is closed). The only place this number is written.
 */
export const MISSED_AFTER_MS = 48 * 60 * 60 * 1000;

/** Past the line. A time that cannot be read is never missed: it stays counted. */
export function isMissed(r: Pick<OwnerRequest, "startTime">, now: number): boolean {
  return now - Date.parse(r.startTime) > MISSED_AFTER_MS;
}

export type WaitingReply = { c: Conversation; since: string };

export type WaitingLists = {
  confirm: OwnerRequest[];
  /** Outside the count: see MISSED_AFTER_MS. */
  missed: OwnerRequest[];
  price: Inquiry[];
  reply: WaitingReply[];
};

/** When a booking request started waiting: when it was asked, as far as is known. */
export function askedAt(r: Pick<OwnerRequest, "createdAt" | "startTime">): string {
  return r.createdAt ?? r.startTime;
}

const oldestFirst = (a: string, b: string) => Date.parse(a) - Date.parse(b);

const soonestFirst = (a: OwnerRequest, b: OwnerRequest) =>
  (Date.parse(a.startTime) || 0) - (Date.parse(b.startTime) || 0);

/**
 * The three counted groups, in the order each needs doing, and the missed list.
 * - confirm: a booking request not yet confirmed whose time has not long gone
 *   (isMissed). By the time asked for, soonest first, so tomorrow morning is
 *   never under something further off.
 * - missed: the rest of the unconfirmed requests, asked longest ago first.
 *   Listed, never counted.
 * - price: a quote asked for that has no price yet. A booking request is
 *   listed once, as the request, even though a quote can be built for it.
 *   Asked longest ago first.
 * - reply: someone who wrote and no person has answered. A website request
 *   that only automatic notices answered is already listed as the request.
 *   Waiting longest first.
 */
export function waitingLists(
  input: {
    requests: OwnerRequest[];
    inquiries: Inquiry[];
    conversations: Conversation[];
  },
  now: number,
): WaitingLists {
  const requestIds = new Set(input.requests.map((r) => r.id));
  return {
    confirm: input.requests.filter((r) => !isMissed(r, now)).sort(soonestFirst),
    missed: input.requests
      .filter((r) => isMissed(r, now))
      .sort((a, b) => oldestFirst(askedAt(a), askedAt(b))),
    price: input.inquiries
      .filter((q) => !requestIds.has(q.id))
      .sort((a, b) => oldestFirst(a.receivedAt, b.receivedAt)),
    reply: input.conversations
      .map((c) => ({ c, since: unansweredSince(c) }))
      .filter((x): x is WaitingReply => x.since !== null)
      .sort((a, b) => oldestFirst(a.since, b.since)),
  };
}

/**
 * The same piles as waitingLists, as record ids, for anything that speaks
 * about them away from the Waiting screen (the assistant). A pile is null when
 * what it is built from could not be read: unknown, never zero.
 *
 * Every record is in at most one pile, and the total is the three counted
 * piles added up and nothing else. A customer whose only ask is a website
 * booking request is that request (confirm or missed), never also a reply.
 * tests/owner-waiting-agree.test.ts holds both.
 */
export type WaitingPiles = Record<WaitingGroup | "missed", string[] | null> & {
  total: number | null;
};

export function waitingPiles(
  input: {
    requests: OwnerRequest[] | null;
    inquiries: Inquiry[] | null;
    conversations: Conversation[] | null;
  },
  now: number,
): WaitingPiles {
  const lists = waitingLists(
    {
      requests: input.requests ?? [],
      inquiries: input.inquiries ?? [],
      conversations: input.conversations ?? [],
    },
    now,
  );
  const confirm = input.requests ? lists.confirm.map((r) => r.id) : null;
  // Pricing leaves out anything already listed as a request, so it needs both.
  const price = input.requests && input.inquiries ? lists.price.map((q) => q.id) : null;
  const reply = input.conversations ? lists.reply.map((x) => x.c.id) : null;
  return {
    confirm,
    price,
    reply,
    missed: input.requests ? lists.missed.map((r) => r.id) : null,
    total: waitingTotal(waitingCounts({ confirm, price, reply })),
  };
}

/** A group's count, or null while it has not loaded or could not be read. */
export type WaitingCounts = Record<WaitingGroup, number | null>;

/**
 * The number on the Waiting tab. Null unless all three groups are known: a
 * total that leaves a group out would say he is clear when he may not be.
 */
export function waitingTotal(counts: WaitingCounts): number | null {
  let total = 0;
  for (const g of WAITING_GROUPS) {
    const n = counts[g];
    if (n === null) return null;
    total += n;
  }
  return total;
}

export function waitingCounts(lists: {
  confirm: unknown[] | null;
  price: unknown[] | null;
  reply: unknown[] | null;
}): WaitingCounts {
  return {
    confirm: lists.confirm?.length ?? null,
    price: lists.price?.length ?? null,
    reply: lists.reply?.length ?? null,
  };
}

/** The sentence that names the number: on Today, and under the Waiting title. */
export function waitingLine(total: number | null): string {
  if (total === null) return "Waiting count not loaded";
  return total === 0 ? "Nothing waiting on you" : `${total} waiting on you`;
}

/** What the tab's badge reads: the number, or "?" while it is not known. */
export function waitingBadge(total: number | null): string {
  return total === null ? "?" : total > 99 ? "99+" : String(total);
}

/** How long something has waited, short enough for the left of a row: 5m, 3h, 2d. */
export function waitedShort(sinceIso: string, now: number): string {
  const ms = now - Date.parse(sinceIso);
  if (!Number.isFinite(ms) || ms < 0) return "new";
  const min = Math.floor(ms / 60000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/**
 * A moment, short enough for the left of a row: the time when it is today
 * (shop time), the weekday and time within a week either side, else the date.
 */
export function shortWhen(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  if (nyWall(at).date === nyWall(now).date) return timeOfDay(at);
  const near = Math.abs(at - now) < 6 * 86_400_000;
  return new Intl.DateTimeFormat(
    "en-US",
    near
      ? { timeZone: OWNER_TZ, weekday: "short", hour: "numeric", minute: "2-digit" }
      : { timeZone: OWNER_TZ, month: "short", day: "numeric" },
  )
    .format(new Date(at))
    .replace(/\s?([AP])M$/, (_, h: string) => (near ? h.toLowerCase() : ""));
}
