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

export type WaitingReply = { c: Conversation; since: string };

export type WaitingLists = {
  confirm: OwnerRequest[];
  price: Inquiry[];
  reply: WaitingReply[];
};

/** When a booking request started waiting: when it was asked, as far as is known. */
export function askedAt(r: Pick<OwnerRequest, "createdAt" | "startTime">): string {
  return r.createdAt ?? r.startTime;
}

const oldestFirst = (a: string, b: string) => Date.parse(a) - Date.parse(b);

/**
 * The three groups, each with whoever has waited longest on top.
 * - confirm: every booking request not yet confirmed, however old.
 * - price: a quote asked for that has no price yet. A booking request is
 *   counted once, under confirm, even though a quote can be built for it.
 * - reply: someone who wrote and no person has answered. A website request
 *   that only automatic notices answered is already under confirm.
 */
export function waitingLists(input: {
  requests: OwnerRequest[];
  inquiries: Inquiry[];
  conversations: Conversation[];
}): WaitingLists {
  const requestIds = new Set(input.requests.map((r) => r.id));
  return {
    confirm: [...input.requests].sort((a, b) => oldestFirst(askedAt(a), askedAt(b))),
    price: input.inquiries
      .filter((q) => !requestIds.has(q.id))
      .sort((a, b) => oldestFirst(a.receivedAt, b.receivedAt)),
    reply: input.conversations
      .map((c) => ({ c, since: unansweredSince(c) }))
      .filter((x): x is WaitingReply => x.since !== null)
      .sort((a, b) => oldestFirst(a.since, b.since)),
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
