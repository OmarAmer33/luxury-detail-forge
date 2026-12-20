import { useState } from "react";
import { itemKey } from "@/lib/owner/attention";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";
import { BUCKET_LABELS, bucketQuotes } from "@/lib/owner/money";
import { calledAs } from "@/lib/owner/names";
import {
  formatCents,
  isHistory,
  lastActivity,
  needsBooking,
  quoteHas,
  quoteState,
  type SentQuote,
} from "@/lib/owner/quotes";
import { matchesSearch, type ListSearch as ListSearchState } from "@/lib/owner/search";
import { formatAgo } from "@/lib/owner/time";
import { useAttention } from "@/lib/owner/use-attention";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { ListSearch, activeFilter, useListSearch, type SearchFilter } from "./ListSearch";
import { BigButton } from "./OwnerShell";
import { ChaseBody, EVENT_LABEL, STATE_UI } from "./QuotesView";
import { ExpandRow, RowList, useOpenRows, type RowTone } from "./Row";

/** How many finished quotes are listed before he asks for the rest. */
const FINISHED_SHOWN = 10;

export const QUOTES_OUT = {
  accepted: STATE_UI.accepted.label,
  open: BUCKET_LABELS.open,
  quiet: BUCKET_LABELS.quiet,
  finished: "Finished",
} as const;
type Section = keyof typeof QUOTES_OUT;

const byAmount = (a: SentQuote, b: SentQuote) => b.totalCents - a.totalCents;

/**
 * The quotes he has sent, on Money: accepted ones to book, the ones a customer
 * is still holding, the ones gone quiet, then what is finished. One line each,
 * led by the amount, biggest first; the detail opens underneath.
 */
export function QuotesOutView({
  quotes: allQuotes,
  now,
  startedAt = null,
  notes = [],
  emptyNote,
  search: searchProp,
  onSearch,
  onOpenCustomer,
  allOpen = false,
}: {
  /** Start with every row open. */
  allOpen?: boolean;
  quotes: SentQuote[];
  now: number;
  /** When the shop started using this app (ISO). Quotes accepted before it are finished, never work. */
  startedAt?: string | null;
  /** Plain sentences about what the books don't hold. */
  notes?: string[];
  /** What to say when there are no quotes at all: none yet, or why they couldn't be read. */
  emptyNote?: string;
  search?: ListSearchState;
  onSearch?: (next: ListSearchState) => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
}) {
  const clock = useLiveClock(now);
  const attention = useAttention();
  const rows = useOpenRows(allOpen);
  const [chasing, setChasing] = useState<ReadonlySet<string>>(() => new Set());
  const [allFinished, setAllFinished] = useState(false);
  const startMs = startedAt ? Date.parse(startedAt) : null;

  const split = (qs: SentQuote[]): Record<Section, SentQuote[]> => ({
    accepted: qs.filter((q) => needsBooking(q, clock, startMs)).sort(byAmount),
    open: bucketQuotes(qs, "open", clock),
    quiet: bucketQuotes(qs, "quiet", clock),
    finished: qs
      .filter((q) => isHistory(q, clock, startMs))
      .sort((a, b) => lastActivity(b) - lastActivity(a)),
  });
  // The counts on the headings and the filter buttons are the real ones; a
  // search only narrows the rows under them.
  const every = split(allQuotes);
  const [search, setSearch] = useListSearch(searchProp, onSearch);
  const filters: SearchFilter[] = (Object.keys(QUOTES_OUT) as Section[]).map((id) => ({
    id,
    label: QUOTES_OUT[id],
    count: every[id].length,
  }));
  const filter = activeFilter(search, filters);
  const searching = search.q.trim() !== "";
  const narrowed = searching || filter !== null;
  const on = (id: Section) => !filter || filter.id === id;
  const found = split(
    allQuotes.filter((q) =>
      matchesSearch(search.q, { ...q, name: q.customer, phone: q.phone ?? null }),
    ),
  );
  // While he is searching, nothing matching is held back behind "show the rest".
  const hidden = allFinished || searching ? 0 : Math.max(0, found.finished.length - FINISHED_SHOWN);
  const finishedShown = hidden ? found.finished.slice(0, FINISHED_SHOWN) : found.finished;
  const matched = (Object.keys(QUOTES_OUT) as Section[]).reduce((n, s) => n + found[s].length, 0);
  const listed =
    (on("accepted") ? found.accepted.length : 0) +
    (on("open") ? found.open.length : 0) +
    (on("quiet") ? found.quiet.length : 0) +
    (on("finished") ? finishedShown.length : 0);
  const acceptedBefore = allQuotes.filter(
    (q) =>
      quoteState(q, clock) === "accepted" &&
      !quoteHas(q, "invoiced") &&
      !needsBooking(q, clock, startMs),
  ).length;

  const chipFor = (q: SentQuote, section: Section): { word: string; tone: RowTone } => {
    if (section === "accepted") return { word: "Book it", tone: "good" };
    if (section === "quiet")
      return {
        word: `Quiet ${Math.floor((clock - lastActivity(q)) / 86_400_000)}d`,
        tone: "watch",
      };
    if (quoteHas(q, "invoiced")) return { word: "Invoiced", tone: "good" };
    const state = quoteState(q, clock);
    return {
      word: state === "accepted" ? "Accepted" : STATE_UI[state].label,
      tone: state === "expired" || state === "accepted" ? "quiet" : "plain",
    };
  };

  const row = (q: SentQuote, section: Section) => {
    const id = `${section}:${q.id}`;
    const chip = chipFor(q, section);
    const isOpen = rows.isOpen(id);
    return (
      <ExpandRow
        key={id}
        rowId={id}
        wide
        lead={formatCents(q.totalCents)}
        who={q.customer}
        what={q.service}
        chip={chip.word}
        tone={chip.tone}
        open={isOpen}
        onToggle={() => {
          if (!isOpen && section === "accepted") attention.mark(itemKey.accepted(q.id));
          rows.toggle(id);
        }}
        attrs={{ "data-quote-section": section }}
      >
        <div className="flex items-start justify-between gap-3">
          <CustomerName
            customer={customerRef({ ...q, name: q.customer })}
            {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
            className="min-w-0 text-xl"
          />
          <CallButton name={q.customer} phone={q.phone ?? null} />
        </div>
        <p className="text-base break-words text-section-dark-fg/80">
          {q.number ? `No. ${q.number} · ` : ""}
          {q.service}
        </p>
        {q.vehicle !== undefined && (
          <p className="text-base text-section-dark-fg/70">{q.vehicle ?? "Vehicle not given"}</p>
        )}
        <p className="mt-2 text-2xl font-bold tabular-nums">{formatCents(q.totalCents)}</p>
        {section === "accepted" && (
          <p className="mt-1 text-sm text-section-dark-fg/60">
            Call {calledAs(q.customer)} to agree a day. No customer message is sent from here.
          </p>
        )}
        {section === "quiet" && (
          <>
            <p className="mt-1 text-base font-semibold">
              No reply for {Math.floor((clock - lastActivity(q)) / 86_400_000)} days
            </p>
            {chasing.has(q.id) ? (
              <div className="mt-3">
                <ChaseBody q={q} />
              </div>
            ) : (
              <>
                <BigButton
                  variant="ghost"
                  className="mt-3"
                  onClick={() => setChasing((c) => new Set(c).add(q.id))}
                >
                  Write a chase message
                </BigButton>
                <p className="mt-1 text-sm text-section-dark-fg/60">
                  Opens a message to copy. Nothing is sent to {calledAs(q.customer)} from here.
                </p>
              </>
            )}
          </>
        )}
        <ol
          className="mt-3 border-l-2 border-border-dark pl-4"
          aria-label={`Timeline for ${q.customer}`}
        >
          {q.events.map((e) => (
            <li key={e.type + e.at} className="py-1.5 text-base">
              <span className="font-semibold">{EVENT_LABEL[e.type]}</span>
              <span className="text-section-dark-fg/60"> · {formatAgo(e.at, clock)}</span>
            </li>
          ))}
          {(q.undated ?? []).map((t) => (
            <li key={t} className="py-1.5 text-base">
              <span className="font-semibold">{EVENT_LABEL[t]}</span>
              <span className="text-section-dark-fg/60"> · Wave doesn't say when</span>
            </li>
          ))}
          {q.printedDate && (
            <li className="py-1.5 text-base text-section-dark-fg/60">
              Dated {q.printedDate} on the estimate
            </li>
          )}
        </ol>
      </ExpandRow>
    );
  };

  const section = (id: Section, list: SentQuote[], order: string, empty: string | null) =>
    on(id) &&
    (narrowed ? list.length > 0 : list.length > 0 || empty !== null) && (
      <section aria-labelledby={`quotes-${id}`} className="mt-6" key={id}>
        <h3 id={`quotes-${id}`} className="flex items-baseline gap-2 text-lg font-bold">
          {QUOTES_OUT[id]}
          <span
            data-quotes-count={id}
            className="font-semibold text-section-dark-fg/70 tabular-nums"
          >
            {every[id].length}
          </span>
          {list.length > 1 && (
            <span className="text-sm font-normal text-section-dark-fg/60">· {order}</span>
          )}
        </h3>
        {list.length === 0 && empty ? (
          <p className="mt-2 text-base text-section-dark-fg/70">{empty}</p>
        ) : (
          <RowList label={QUOTES_OUT[id]}>{list.map((q) => row(q, id))}</RowList>
        )}
      </section>
    );

  return (
    <section id="money-quotes" aria-labelledby="money-quotes-heading" className="mt-8">
      <h2 id="money-quotes-heading" className="text-xl font-bold">
        Quotes you've sent
      </h2>
      <p className="mt-1 text-sm text-section-dark-fg/60">
        {allQuotes.length} in Wave. Nothing is sent from this list.
      </p>
      <ListSearch
        screen="Money"
        search={search}
        onChange={setSearch}
        filters={filters}
        shown={listed}
        total={allQuotes.length}
        elsewhere={matched - listed}
        one="quote"
        many="quotes"
      />
      {allQuotes.length === 0 && emptyNote && <p className="mt-3 text-lg">{emptyNote}</p>}
      {notes.map((n) => (
        <p key={n} className="mt-2 text-sm text-section-dark-fg/70">
          {n}
        </p>
      ))}
      {allQuotes.length > 0 && (
        <>
          {section("accepted", found.accepted, "biggest first", null)}
          {section("open", found.open, "biggest first", "No quotes are out with a customer.")}
          {section("quiet", found.quiet, "biggest first", "No quotes have gone quiet.")}
          {section("finished", finishedShown, "newest first", null)}
          {on("finished") && acceptedBefore > 0 && (
            <p className="mt-2 text-sm text-section-dark-fg/70">
              {acceptedBefore} {acceptedBefore === 1 ? "quote was" : "quotes were"} accepted before
              you started using this app. {acceptedBefore === 1 ? "It is" : "They are"} listed as
              finished, not as needing you: this app can't tell what became of{" "}
              {acceptedBefore === 1 ? "it" : "them"}.
            </p>
          )}
          {on("finished") && hidden > 0 && (
            <button
              type="button"
              onClick={() => setAllFinished(true)}
              className="mt-3 min-h-12 w-full rounded-xl border-2 border-border-dark px-3 text-base font-semibold"
            >
              Show the other {hidden} older quotes
            </button>
          )}
        </>
      )}
    </section>
  );
}
