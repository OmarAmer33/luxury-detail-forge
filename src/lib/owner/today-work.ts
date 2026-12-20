import type { Conversation } from "./inbox";
import { unansweredSince } from "./inbox";
import { needsBooking, quoteState, type Inquiry, type SentQuote } from "./quotes";
import type { OwnerRequest } from "./types";
import { slotState } from "./urgency";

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
    // Someone who wrote and has had no reply from a person. A website request
    // that only automatic notices answered is already here as the request.
    .map((c) => ({ c, since: unansweredSince(c) }))
    .filter((x): x is { c: Conversation; since: string } => x.since !== null)
    .sort((a, b) => Date.parse(a.since) - Date.parse(b.since))
    .map(({ c, since }) => ({
      id: c.id,
      kind: "message",
      name: c.name,
      vehicle: c.vehicle ?? null,
      phone: c.phone,
      email: c.email,
      service: c.preview,
      at: since,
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

/** The line under Today's headline. A count only: never a dollar figure. */
export function quietLine(count: number): string {
  return `${count} ${count === 1 ? "quote" : "quotes"} gone quiet`;
}

/**
 * An accepted quote needs a day agreed: work, but not one of the three kinds
 * the Waiting count covers, so it is named on its own line beside that count.
 */
export function acceptedLine(count: number): string {
  return `${count} accepted ${count === 1 ? "quote" : "quotes"} to book`;
}

export type TodayEntry =
  | { type: "request"; r: OwnerRequest }
  | { type: "work"; item: TodayWorkItem };

/**
 * What he can still act on, by how soon it stops being actionable:
 * anyone arriving within the next day; people waiting on a reply, longest
 * first; accepted quotes he needs to call about; requests further out, soonest
 * first; quotes needing a price; quotes to chase. Times that have gone by are
 * not in this list: they come last, under their own heading.
 */
export function orderToday(
  upcoming: OwnerRequest[],
  work: TodayWorkItem[],
  now: number,
): TodayEntry[] {
  const byStart = [...upcoming]
    .filter((r) => slotState(r.startTime, now) !== "past")
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const requests = (soon: boolean): TodayEntry[] =>
    byStart
      .filter((r) => (slotState(r.startTime, now) === "soon") === soon)
      .map((r) => ({ type: "request", r }));
  const of = (kind: TodayWorkItem["kind"]): TodayEntry[] =>
    work.filter((w) => w.kind === kind).map((item) => ({ type: "work", item }));
  const waiting = work
    .filter((w) => w.kind === "message")
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((item): TodayEntry => ({ type: "work", item }));
  return [
    ...requests(true),
    ...waiting,
    ...of("accepted"),
    ...requests(false),
    ...of("quote"),
    ...of("chase"),
  ];
}

export type SourceState = "ok" | "loading" | "failed";

/**
 * What Today's count is missing right now, said plainly. Built from the state
 * of each source at the moment it renders, so a line can never outlive the gap
 * it describes: when everything loaded, nothing is said.
 */
export function todayGaps(src: {
  messages: SourceState | "denied" | "unlinked";
  wave: SourceState;
  /** Why Wave could not be read, in his words. */
  waveReason?: string;
  /** How long Wave has been unreadable, as one sentence. */
  waveSince?: string;
  /** The day he started using the app; accepted quotes depend on it. */
  start: SourceState;
}): string[] {
  const out: string[] = [];
  if (src.messages === "loading")
    out.push("Still loading messages. Any waiting on a reply will appear here.");
  else if (src.messages === "denied")
    out.push(
      "Messages can't be loaded because the connection doesn't have access to them, so none are shown or counted here.",
    );
  else if (src.messages === "unlinked")
    out.push(
      "Messages can't be loaded because this app isn't connected to your CRM yet, so none are shown or counted here.",
    );
  else if (src.messages === "failed")
    out.push("Messages couldn't be loaded, so none are shown or counted here.");
  if (src.wave === "loading")
    out.push(
      "Still reading your quotes from Wave. Accepted ones and ones to chase will appear here.",
    );
  else if (src.wave === "failed")
    out.push(
      `${src.waveReason ?? "Couldn't read Wave just now"}, so accepted quotes and quotes to chase aren't shown or counted here.${src.waveSince ? ` ${src.waveSince}` : ""}`,
    );
  else if (src.start === "failed")
    out.push(
      "Couldn't check the day you started using this app, so accepted quotes aren't shown here. They are on the Money tab.",
    );
  return out;
}
