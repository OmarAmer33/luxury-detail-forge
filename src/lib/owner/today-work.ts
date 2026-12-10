import type { Conversation } from "./inbox";
import { waitingMinutes } from "./inbox";
import { needsBooking, quoteState, type Inquiry, type SentQuote } from "./quotes";
import type { OwnerRequest } from "./types";

export const TODAY_ELAPSED_LIMIT_MS = 48 * 60 * 60 * 1000;

export type TodayWorkItem = {
  id: string;
  kind: "message" | "quote" | "accepted" | "chase";
  name: string;
  vehicle: string | null;
  phone: string | null;
  email?: string | null;
  service: string;
  at: string;
  totalCents?: number;
};

export function partitionTodayRequests(requests: OwnerRequest[], now: number) {
  const recent = requests.filter((r) => now - Date.parse(r.startTime) <= TODAY_ELAPSED_LIMIT_MS);
  const next = recent
    .filter((r) => Date.parse(r.startTime) > now)
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const elapsed = recent
    .filter((r) => Date.parse(r.startTime) <= now)
    .sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));
  return { next, elapsed, hiddenStale: requests.length - recent.length };
}

/** Every counted item is returned as a card; duplicate request inquiries count once. */
export function todayWorkItems(
  input: {
    requests: OwnerRequest[];
    conversations: Conversation[];
    inquiries: Inquiry[];
    quotes: SentQuote[];
    /** When the shop started using this app (ms). Null: nothing accepted is work yet. */
    startedAt: number | null;
  },
  now: number,
): TodayWorkItem[] {
  const requestIds = new Set(input.requests.map((r) => r.id));
  const messages: TodayWorkItem[] = input.conversations
    .filter((c) => waitingMinutes(c, now) !== null)
    .sort((a, b) => Date.parse(a.lastAt) - Date.parse(b.lastAt))
    .map((c) => ({
      id: c.id,
      kind: "message",
      name: c.name,
      vehicle: c.vehicle ?? null,
      phone: c.phone,
      email: c.email,
      service: c.preview,
      at: c.lastAt,
    }));
  const inquiries: TodayWorkItem[] = input.inquiries
    .filter((q) => !requestIds.has(q.id))
    .map((q) => ({
      id: q.id,
      kind: "quote",
      name: q.name,
      vehicle: q.vehicle,
      phone: q.phone,
      email: q.email,
      service: q.service,
      at: q.receivedAt,
    }));
  const actionableQuotes: TodayWorkItem[] = input.quotes
    .filter((q) => needsBooking(q, now, input.startedAt) || quoteState(q, now) === "quiet")
    .map((q) => ({
      id: q.id,
      kind: quoteState(q, now) === "accepted" ? "accepted" : "chase",
      name: q.customer,
      vehicle: q.vehicle ?? null,
      phone: q.phone ?? null,
      email: q.email,
      service: q.service,
      at: q.events[q.events.length - 1]?.at ?? `${q.dueDate}T12:00:00Z`,
      totalCents: q.totalCents,
    }));
  return [...messages, ...actionableQuotes, ...inquiries];
}
