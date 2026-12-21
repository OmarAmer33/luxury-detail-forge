import { useEffect, type ReactNode } from "react";
import { FilePen } from "lucide-react";
import { itemKey } from "@/lib/owner/attention";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";
import {
  INBOX_STATES,
  openQuoteFor,
  readableText,
  replyUrgency,
  sortConversations,
  standingOf,
  unansweredSince,
  type Conversation,
  type OpenQuote,
  type SendingLock,
} from "@/lib/owner/inbox";
import { calledAs } from "@/lib/owner/names";
import { requestToInquiry, type Inquiry } from "@/lib/owner/quotes";
import { matchesSearch, type ListSearch as ListSearchState } from "@/lib/owner/search";
import { formatAgo } from "@/lib/owner/time";
import type { OwnerRequest } from "@/lib/owner/types";
import { slotState, type SlotState } from "@/lib/owner/urgency";
import { useAttention } from "@/lib/owner/use-attention";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import {
  MISSED_HEADING,
  WAITING_HEADINGS,
  askedAt,
  shortWhen,
  waitedShort,
  waitingCounts,
  waitingLine,
  waitingLists,
  waitingTotal,
  type WaitingGroup,
} from "@/lib/owner/waiting";
import { isQuoteOnly } from "@/lib/services";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { DeclineUndoBar, useUndoableDecline } from "./DeclineUndo";
import { CallsNotSetUp, Thread, type InboxActions } from "./InboxView";
import { ListSearch, activeFilter, useListSearch, type SearchFilter } from "./ListSearch";
import { BigButton, Headline } from "./OwnerShell";
import { PullToRefresh } from "./PullToRefresh";
import { InquiryNotes, useQuoteBuilder, type QuoteBuilderDeps } from "./QuotesView";
import {
  QUOTE_CAPTION,
  RequestCard,
  RequestSheet,
  STATE_LABEL,
  fmtSlot,
  type RequestActions,
  type SheetKind,
} from "./RequestsView";
import { ExpandRow, RowList, useOpenRows, type RowTone } from "./Row";
import { useState } from "react";

/** A list this screen needs: still loading, read, or not readable (with why, in his words). */
export type Loaded<T> =
  | { state: "loading" }
  | { state: "failed"; why: string }
  | { state: "ok"; data: T };

export type WaitingMessages = {
  conversations: Conversation[];
  sendingEnabled: boolean;
  sendingLock?: SendingLock;
};

/** The words for the conversations that are not waiting on him, under their own heading. */
export const OTHER_MESSAGES = "Other messages";

export function requestChip(
  r: OwnerRequest,
  state: SlotState,
  now: number,
): { word: string; tone: RowTone } {
  if (r.clashesWith?.length) return { word: "Clash", tone: "urgent" };
  const word = STATE_LABEL[state].word;
  if (state === "past")
    return { word, tone: now - Date.parse(r.startTime) <= 86_400_000 ? "urgent" : "plain" };
  return { word, tone: state === "soon" ? "watch" : "plain" };
}

/**
 * Everything that needs him, in one list: bookings to confirm (soonest time
 * first), jobs to price and people to answer (longest wait first), then the
 * requests whose time is long gone, which are listed to be closed out and are
 * not in the count. A row is one line; what he can do about it opens
 * underneath, in place.
 */
export function WaitingView({
  requests,
  inquiries,
  messages,
  builder: builderDeps,
  builderNote,
  builderFailed = false,
  now: loadedAt,
  offline,
  actions,
  inbox,
  search: searchProp,
  onSearch,
  onOpenCustomer,
  onOpenSent,
  onRefresh,
  openConversation,
  openInquiry,
  onOpenUsed,
  vehiclesKnown = true,
  notes = [],
  allOpen = false,
}: {
  /** Start with every row open. */
  allOpen?: boolean;
  requests: Loaded<OwnerRequest[]>;
  /** Website requests for a price. A booking request is never repeated here. */
  inquiries: Loaded<Inquiry[]>;
  messages: Loaded<WaitingMessages>;
  /** Null until everything the quote builder prices from has loaded. */
  builder: QuoteBuilderDeps | null;
  /** What the builder needs could not be loaded: it will not open until a refresh. */
  builderFailed?: boolean;
  /** Why the builder can't open yet, when it can't. */
  builderNote?: string;
  now: number;
  offline: boolean;
  actions: RequestActions;
  inbox: InboxActions;
  search?: ListSearchState;
  onSearch?: (next: ListSearchState) => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
  onOpenSent?: () => void;
  onRefresh?: () => Promise<unknown> | void;
  /** A conversation to open once, from a link on another screen. */
  openConversation?: string;
  /** A request to open the quote builder for once, from a link on another screen. */
  openInquiry?: string;
  /** Called once the address's one-shot has been used, so it cannot reopen itself. */
  onOpenUsed?: () => void;
  vehiclesKnown?: boolean;
  notes?: string[];
}) {
  const now = useLiveClock(loadedAt);
  const attention = useAttention();
  const rows = useOpenRows(allOpen);
  const undo = useUndoableDecline(actions);
  const [sheet, setSheet] = useState<{ kind: SheetKind; r: OwnerRequest } | null>(null);
  const builder = useQuoteBuilder(builderDeps);
  const holds = builderDeps?.holds ?? [];

  const allRequests = requests.state === "ok" ? requests.data.filter((r) => !undo.hides(r.id)) : [];
  const allConversations = messages.state === "ok" ? messages.data.conversations : [];
  const lists = waitingLists(
    {
      requests: allRequests,
      inquiries: inquiries.state === "ok" ? inquiries.data : [],
      conversations: allConversations,
    },
    now,
  );
  const counts = waitingCounts({
    confirm: requests.state === "ok" ? lists.confirm : null,
    price: inquiries.state === "ok" && requests.state === "ok" ? lists.price : null,
    reply: messages.state === "ok" ? lists.reply : null,
  });
  const total = waitingTotal(counts);
  const replying = new Set(lists.reply.map((x) => x.c.id));
  const others = sortConversations(allConversations.filter((c) => !replying.has(c.id)));

  // A quote is open for a customer when a draft has been started for their request.
  const quoteFor = new Map<OpenQuote, Inquiry>();
  for (const r of allRequests)
    if (builder.draftOf(r.id))
      quoteFor.set(
        { label: `${r.service} (draft)`, email: r.email ?? null, phone: r.phone },
        requestToInquiry(r),
      );
  const openQuotes = [...quoteFor.keys()];

  // The counts in the headings and on the filter buttons are always the real
  // ones. A search only narrows what is listed under them.
  const [search, setSearch] = useListSearch(searchProp, onSearch);
  const filters: SearchFilter[] = [
    { id: "confirm", label: WAITING_HEADINGS.confirm, count: lists.confirm.length },
    { id: "price", label: WAITING_HEADINGS.price, count: lists.price.length },
    { id: "reply", label: WAITING_HEADINGS.reply, count: lists.reply.length },
    { id: "missed", label: "Missed", count: lists.missed.length },
    { id: "other", label: OTHER_MESSAGES, count: others.length },
  ];
  const filter = activeFilter(search, filters);
  const narrowed = search.q.trim() !== "" || filter !== null;
  const on = (id: string) => !filter || filter.id === id;
  const found = {
    confirm: lists.confirm.filter((r) => matchesSearch(search.q, r)),
    price: lists.price.filter((q) => matchesSearch(search.q, q)),
    reply: lists.reply.filter(({ c }) => matchesSearch(search.q, { ...c, text: c.preview })),
    missed: lists.missed.filter((r) => matchesSearch(search.q, r)),
    other: others.filter((c) => matchesSearch(search.q, { ...c, text: c.preview })),
  };
  const everything =
    lists.confirm.length +
    lists.price.length +
    lists.reply.length +
    lists.missed.length +
    others.length;
  const matched =
    found.confirm.length +
    found.price.length +
    found.reply.length +
    found.missed.length +
    found.other.length;
  const listed =
    (on("confirm") ? found.confirm.length : 0) +
    (on("price") ? found.price.length : 0) +
    (on("reply") ? found.reply.length : 0) +
    (on("missed") ? found.missed.length : 0) +
    (on("other") ? found.other.length : 0);

  // A link from another screen opens one thing, once.
  const ready = {
    conversation: messages.state !== "loading",
    inquiry:
      requests.state !== "loading" &&
      inquiries.state !== "loading" &&
      (builder.ready || builderFailed),
  };
  useEffect(() => {
    if (!openConversation || !ready.conversation) return;
    const id = `m:${openConversation}`;
    if (allConversations.some((c) => c.id === openConversation)) {
      rows.show(id);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          document
            .querySelector(`[data-row="${CSS.escape(id)}"]`)
            ?.scrollIntoView({ block: "start" }),
        ),
      );
    }
    onOpenUsed?.();
    // only when the requested conversation changes or the messages arrive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openConversation, ready.conversation]);
  useEffect(() => {
    if (!openInquiry || !ready.inquiry) return;
    const asked =
      lists.price.find((q) => q.id === openInquiry) ??
      allRequests.filter((r) => r.id === openInquiry).map(requestToInquiry)[0];
    if (asked) {
      rows.show(asked.source === "request" ? `c:${asked.id}` : `p:${asked.id}`);
      builder.start(asked);
    }
    onOpenUsed?.();
    // only when the requested inquiry changes or what it needs arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openInquiry, ready.inquiry]);

  const heading = (group: WaitingGroup, n: number | null) => (
    <h2 id={`waiting-${group}`} className="flex items-baseline gap-2 text-xl font-bold">
      {WAITING_HEADINGS[group]}
      {n !== null && (
        <span
          data-waiting-count={group}
          className="text-lg font-semibold text-app-muted tabular-nums"
        >
          {n}
        </span>
      )}
    </h2>
  );
  const stateLine = (l: Loaded<unknown>, loading: string) =>
    l.state === "loading" ? (
      <p className="mt-2 text-base text-app-muted">{loading}</p>
    ) : l.state === "failed" ? (
      <p className="mt-2 text-base font-semibold text-app-gold-text">{l.why}</p>
    ) : null;
  const none = (words: string) => <p className="mt-2 text-base text-app-muted">{words}</p>;

  const thread = (c: Conversation) => {
    const quote = openQuoteFor(c, openQuotes);
    const inquiry = quote ? quoteFor.get(quote) : undefined;
    if (messages.state !== "ok") return null;
    return (
      <>
        <CustomerName
          customer={customerRef(c)}
          {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
          disabled={offline}
          className="mb-2 text-xl"
        />
        <Thread
          inline
          c={c}
          now={now}
          quote={quote}
          actions={inbox}
          offline={offline}
          sendingEnabled={messages.data.sendingEnabled}
          sendingLock={messages.data.sendingLock ?? "preview"}
          vehiclesKnown={vehiclesKnown}
          onClose={() => rows.toggle(`m:${c.id}`)}
          {...(inquiry ? { onOpenQuote: () => builder.start(inquiry) } : {})}
        />
      </>
    );
  };

  // One booking request, live or missed: the same detail and the same actions.
  // A live one leads with the time asked for, which is what orders that list;
  // a missed one leads with how long ago it was asked.
  const bookingRow = (r: OwnerRequest, missed: boolean) => {
    const id = `c:${r.id}`;
    const state = slotState(r.startTime, now);
    // Red edge: a missed request is overdue by definition.
    const chip = missed
      ? { word: STATE_LABEL.past.word, tone: "urgent" as const }
      : requestChip(r, state, now);
    return (
      <ExpandRow
        key={id}
        rowId={id}
        {...(missed
          ? {
              lead: waitedShort(askedAt(r), now),
              leadLabel: `Asked ${formatAgo(askedAt(r), now)}`,
              what: `${shortWhen(r.startTime, now)} · ${r.service}`,
            }
          : {
              lead: shortWhen(r.startTime, now),
              leadLabel: `Asked for ${fmtSlot(r.startTime)}, asked ${formatAgo(askedAt(r), now)}`,
              what: r.service,
            })}
        who={r.name}
        chip={chip.word}
        tone={chip.tone}
        open={rows.isOpen(id)}
        onToggle={() => {
          if (!rows.isOpen(id)) attention.mark(itemKey.request(r.id));
          rows.toggle(id);
        }}
        attrs={{ "data-waiting": missed ? "missed" : "confirm" }}
      >
        <RequestCard
          embedded
          r={r}
          state={state}
          now={now}
          offline={offline}
          onOpen={(kind) => setSheet({ kind, r })}
          {...(builder.ready ? { onQuote: (x) => builder.start(requestToInquiry(x)) } : {})}
          {...(onOpenCustomer ? { onOpenCustomer } : {})}
        />
        {isQuoteOnly(r.service) && (
          <p className="mt-3 text-sm font-semibold">
            Booked into a 30-minute slot before the website changed. This job needs days: agree them
            with the customer.
          </p>
        )}
        {!builder.ready && builderNote && (
          <p className="mt-3 text-sm text-app-muted">{builderNote}</p>
        )}
      </ExpandRow>
    );
  };

  const body: ReactNode = (
    <div className="mx-auto max-w-xl">
      {/* Whether he is clear. Not known: one plain line, never a number. */}
      {total === null ? (
        <Headline first="Waiting" />
      ) : total === 0 ? (
        <Headline first="You're" second="clear." />
      ) : (
        <Headline first={`${total} waiting`} second="on you." />
      )}
      <p data-waiting-total className="mt-3 text-base text-app-muted">
        {total === null
          ? "The count isn't complete yet: see each list below."
          : total === 0
            ? `${waitingLine(0)}.`
            : waitingLine(total)}
      </p>
      {requests.state === "ok" && lists.missed.length > 0 && (
        <p data-missed-line className="text-base text-app-muted">
          {lists.missed.length} missed to close out, further down. Not in the count.
        </p>
      )}
      <ListSearch
        screen="Waiting"
        search={search}
        onChange={setSearch}
        filters={filters}
        shown={listed}
        total={everything}
        elsewhere={matched - listed}
        one="item"
        many="items"
      />
      {notes.map((n) => (
        <p key={n} role="alert" className="mt-3 text-base font-semibold text-app-gold-text">
          {n}
        </p>
      ))}

      {on("confirm") && (!narrowed || found.confirm.length > 0) && (
        <section aria-labelledby="waiting-confirm" className="mt-6">
          {heading("confirm", counts.confirm)}
          {stateLine(requests, "Loading booking requests…")}
          {requests.state === "ok" && lists.confirm.length === 0 && none("No bookings to confirm.")}
          {found.confirm.length > 0 && (
            <RowList label={WAITING_HEADINGS.confirm}>
              {found.confirm.map((r) => bookingRow(r, false))}
            </RowList>
          )}
        </section>
      )}

      {on("price") && (!narrowed || found.price.length > 0) && (
        <section aria-labelledby="waiting-price" className="mt-8">
          {heading("price", counts.price)}
          {stateLine(inquiries, "Loading requests for a price…")}
          {counts.price === 0 && none("Nothing waiting for a price.")}
          {found.price.length > 0 && (
            <RowList label={WAITING_HEADINGS.price}>
              {found.price.map((q) => {
                const id = `p:${q.id}`;
                const draft = builder.draftOf(q.id);
                return (
                  <ExpandRow
                    key={id}
                    rowId={id}
                    lead={waitedShort(q.receivedAt, now)}
                    leadLabel={`Asked ${formatAgo(q.receivedAt, now)}`}
                    who={q.name}
                    what={q.service}
                    chip={draft ? "Draft" : "No price"}
                    tone={draft ? "watch" : "plain"}
                    open={rows.isOpen(id)}
                    onToggle={() => {
                      if (!rows.isOpen(id)) attention.mark(itemKey.quote(q.id));
                      rows.toggle(id);
                    }}
                    attrs={{ "data-waiting": "price" }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <CustomerName
                        customer={customerRef(q)}
                        {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                        className="min-w-0 text-xl"
                      />
                      <CallButton name={q.name} phone={q.phone} />
                    </div>
                    <p className="text-base break-words">{q.service}</p>
                    <p className="text-base text-app-muted">{q.vehicle ?? "Vehicle not given"}</p>
                    <InquiryNotes q={q} holds={holds} />
                    {draft && (
                      <p className="mt-2 flex items-center gap-2 text-sm font-semibold">
                        <FilePen className="h-4 w-4 shrink-0" aria-hidden /> Draft started · saved{" "}
                        {formatAgo(draft.updatedAt, now)}
                      </p>
                    )}
                    {/* Drawn only once it can open the builder: never a grey button to wonder about. */}
                    {builder.ready && (
                      <BigButton className="mt-3" onClick={() => builder.start(q)}>
                        {draft ? "Continue the quote" : `Build a quote for ${calledAs(q.name)}`}
                      </BigButton>
                    )}
                    <p className={`text-sm text-app-muted ${builder.ready ? "mt-1" : "mt-3"}`}>
                      {builder.ready ? QUOTE_CAPTION : (builderNote ?? "Loading your price list…")}
                    </p>
                    {builder.ready && q.source === "website" && builderDeps?.onPutAway && (
                      <p className="mt-2 text-sm text-app-muted">
                        Dealt with it another way? "Done with this request" is at the bottom of the
                        quote builder. It sends nothing.
                      </p>
                    )}
                  </ExpandRow>
                );
              })}
            </RowList>
          )}
        </section>
      )}

      {on("reply") && (!narrowed || found.reply.length > 0) && (
        <section aria-labelledby="waiting-reply" className="mt-8">
          {heading("reply", counts.reply)}
          {stateLine(messages, "Loading messages…")}
          {messages.state === "ok" &&
            lists.reply.length === 0 &&
            none("Nobody waiting for a reply.")}
          {found.reply.length > 0 && (
            <RowList label={WAITING_HEADINGS.reply}>
              {found.reply.map(({ c, since }) => {
                const id = `m:${c.id}`;
                const urgency = replyUrgency(c, now);
                return (
                  <ExpandRow
                    key={id}
                    rowId={id}
                    lead={waitedShort(since, now)}
                    leadLabel={`Wrote ${formatAgo(since, now)}`}
                    who={c.name}
                    what={readableText(c.preview) || "(no text)"}
                    chip={urgency === "urgent" ? "Overdue" : "Waiting"}
                    tone={urgency === "urgent" ? "urgent" : urgency === "watch" ? "watch" : "plain"}
                    open={rows.isOpen(id)}
                    onToggle={() => {
                      if (!rows.isOpen(id)) attention.mark(itemKey.message(c.id, since));
                      rows.toggle(id);
                    }}
                    attrs={{ "data-waiting": "reply" }}
                  >
                    {thread(c)}
                  </ExpandRow>
                );
              })}
            </RowList>
          )}
        </section>
      )}

      {requests.state === "ok" && on("missed") && found.missed.length > 0 && (
        <section aria-labelledby="waiting-missed" className="mt-8">
          <h2 id="waiting-missed" className="flex items-baseline gap-2 text-xl font-bold">
            {MISSED_HEADING}
            <span data-missed-count className="text-lg font-semibold text-app-muted tabular-nums">
              {lists.missed.length}
            </span>
          </h2>
          <p className="mt-1 text-sm text-app-muted">
            The time they asked for went by more than two days ago. Not in the count. Call to agree
            a new time, or decline. Asked longest ago first.
          </p>
          <RowList label={MISSED_HEADING}>{found.missed.map((r) => bookingRow(r, true))}</RowList>
        </section>
      )}

      {messages.state === "ok" && on("other") && found.other.length > 0 && (
        <section aria-labelledby="waiting-other" className="mt-8">
          <h2 id="waiting-other" className="flex items-baseline gap-2 text-xl font-bold">
            {OTHER_MESSAGES}
            <span className="text-lg font-semibold text-app-muted tabular-nums">
              {others.length}
            </span>
          </h2>
          <p className="mt-1 text-sm text-app-muted">
            Not waiting on you, and not in the count. Newest first.
          </p>
          <RowList label={OTHER_MESSAGES}>
            {found.other.map((c) => {
              const id = `m:${c.id}`;
              const state = standingOf(c).state;
              const asked = unansweredSince(c) === null && state === "waiting";
              return (
                <ExpandRow
                  key={id}
                  rowId={id}
                  lead={waitedShort(c.lastAt, now)}
                  leadLabel={`Last message ${formatAgo(c.lastAt, now)}`}
                  who={c.name}
                  what={readableText(c.preview) || "(no text)"}
                  chip={asked ? "Asked to book" : state === "answered" ? "Answered" : "No reply"}
                  tone={state === "answered" ? "good" : "quiet"}
                  open={rows.isOpen(id)}
                  onToggle={() => rows.toggle(id)}
                  attrs={{ "data-waiting": "other", "data-standing": state }}
                >
                  {state !== "answered" && (
                    <p className="mb-2 text-sm font-semibold text-app-muted">
                      {INBOX_STATES[state]}
                    </p>
                  )}
                  {thread(c)}
                </ExpandRow>
              );
            })}
          </RowList>
        </section>
      )}

      <CallsNotSetUp />
      {onOpenSent && (
        <button
          type="button"
          onClick={onOpenSent}
          className="mt-4 min-h-12 px-1 text-base font-semibold underline underline-offset-4"
        >
          Sent to customers
        </button>
      )}

      {sheet && (
        <RequestSheet
          sheet={sheet}
          actions={undo.actions}
          offline={offline}
          onClose={() => setSheet(null)}
        />
      )}
      {builder.sheet}
      <DeclineUndoBar undo={undo} />
    </div>
  );
  return onRefresh ? (
    <PullToRefresh onRefresh={onRefresh} fetchedAt={loadedAt}>
      {body}
    </PullToRefresh>
  ) : (
    body
  );
}
