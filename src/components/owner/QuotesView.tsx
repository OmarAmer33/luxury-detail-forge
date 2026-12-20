import { useEffect, useRef, useState } from "react";
import { calledAs } from "@/lib/owner/names";
import { itemKey } from "@/lib/owner/attention";
import { useAttention } from "@/lib/owner/use-attention";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FilePen,
  Hourglass,
  Lock,
  MessageCircle,
  Minus,
  Plus,
  Send,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  addLine,
  buildDraftLines,
  chaseList,
  chaseMessage,
  formatCents,
  guessSize,
  isHistory,
  needsBooking,
  lastActivity,
  quoteHas,
  quoteState,
  refreshCatalogLines,
  removeLine,
  sendBlockers,
  setPrice,
  setQuantity,
  SIZE_LABELS,
  SIZES,
  sortQuotes,
  totals,
  type CatalogProduct,
  type Inquiry,
  type MapRow,
  type QuoteEvent,
  type QuoteLine,
  type QuoteState,
  type SentQuote,
  type VehicleSize,
} from "@/lib/owner/quotes";
import {
  createDebouncedSaver,
  draftFingerprint,
  shouldSaveDraft,
  type DraftValue,
  type SavedDraft,
} from "@/lib/owner/quote-drafts";
import { formatAgo, timeOfDay } from "@/lib/owner/time";
import { heldBy, holdLine, type ServiceHold } from "@/lib/owner/holds";
import {
  applyPriceOption,
  priceOptions,
  type PriceOption,
  type StatedPrice,
} from "@/lib/owner/price-options";
import { isQuoteOnly } from "@/lib/services";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { BigButton, BottomSheet, Chip } from "./OwnerShell";
import { CallButton } from "./CallButton";
import { BUCKET_LABELS, bucketQuotes, type Bucket } from "@/lib/owner/money";
import { CustomerName } from "./CustomerName";
import { matchesSearch, type ListSearch as ListSearchState } from "@/lib/owner/search";
import { ListSearch, activeFilter, useListSearch, type SearchFilter } from "./ListSearch";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";

export type SaveDraft = (d: {
  inquiryId: string;
  size: VehicleSize | null;
  lines: QuoteLine[];
  service?: string | null;
}) => Promise<unknown>;

export type PrepareSend = (
  lines: QuoteLine[],
  email: string,
) => Promise<{ token: string | null; sendingEnabled: boolean }>;

export const STATE_UI: Record<QuoteState, { label: string; icon: typeof Eye; cls: string }> = {
  accepted: { label: "Accepted — book it", icon: CheckCircle2, cls: "border-success" },
  quiet: { label: "Gone quiet — chase", icon: Hourglass, cls: "border-border-dark" },
  viewed: { label: "Viewed", icon: Eye, cls: "border-border-dark" },
  sent: { label: "Sent", icon: Send, cls: "border-border-dark" },
  expired: { label: "Expired", icon: XCircle, cls: "border-border-dark opacity-75" },
  saved: { label: "Saved, not sent", icon: Hourglass, cls: "border-border-dark opacity-75" },
  replaced: { label: "Replaced", icon: XCircle, cls: "border-border-dark opacity-75" },
};
/** How many invoiced/expired quotes are listed before he asks for the rest. */
const FINISHED_SHOWN = 10;
const BUCKET_SHOWN = 20;
export const EVENT_LABEL: Record<QuoteEvent["type"], string> = {
  written: "Written",
  sent: "Sent",
  viewed: "Viewed by customer",
  accepted: "Accepted",
  invoiced: "Invoiced in Wave",
  expired: "Expired",
};

const fieldClass =
  "min-h-12 w-full min-w-0 rounded-xl border-2 border-border-dark bg-owner-field px-3 text-lg text-section-dark-fg";
const heading = "mt-8 text-xl font-bold text-section-dark-fg";

export function QuotesView({
  inquiries: allInquiries,
  quotes: allQuotes,
  search: searchProp,
  onSearch,
  map,
  catalog,
  catalogNote,
  notes = [],
  now,
  openId,
  prepareSend,
  sentNote,
  drafts = [],
  saveDraft,
  bucket,
  onOpenCustomer,
  onOpenIdUsed,
  onBucketDone,
  startedAt = null,
  holds = [],
  statedPrices = [],
  onPutAway,
}: {
  /** Services he has put on hold: named on the line, and they block sending. */
  holds?: ServiceHold[];
  /** Prices he confirmed himself, offered as buttons on a matching line. */
  statedPrices?: StatedPrice[];
  /** Takes a website quote request off the list once he's done with it. Sends nothing. */
  onPutAway?: (inquiry: Inquiry) => void;
  /** When the shop started using this app (ISO). Quotes accepted before it are
   *  history: listed, never shown as needing him. Null: not started. */
  startedAt?: string | null;
  /** Removes the Money drill-down from the address, so it can be put away. */
  onBucketDone?: () => void;
  bucket?: Bucket;
  /** Called once the address's `openId` has opened its sheet, and again on
   *  close, so the address stops asking for that sheet. */
  onOpenIdUsed?: () => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
  drafts?: SavedDraft[];
  saveDraft?: SaveDraft;
  /** Search kept in the address by the route; without it the screen keeps its own. */
  search?: ListSearchState;
  onSearch?: (next: ListSearchState) => void;
  inquiries: Inquiry[];
  quotes: SentQuote[];
  map: MapRow[];
  /** His price list. The builder prices from this and nothing else. */
  catalog: Record<string, CatalogProduct>;
  /** Why the price list is empty, when it could not be read. */
  catalogNote?: string;
  /** Plain sentences about what the books don't hold. */
  notes?: string[];
  now: number;
  openId?: string;
  prepareSend?: PrepareSend;
  sentNote?: string;
}) {
  const [open, setOpen] = useState<Inquiry | null>(null);
  const attention = useAttention();
  // Opening the builder for someone is him seeing that they need a quote.
  useEffect(() => {
    if (open) attention.mark(itemKey.quote(open.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const [chase, setChase] = useState<SentQuote | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [allSent, setAllSent] = useState(false);
  const [allBucket, setAllBucket] = useState(false);
  // Latest known draft per inquiry, kept current as he edits so reopening is instant.
  const [local, setLocal] = useState<Record<string, SavedDraft>>(() =>
    Object.fromEntries(drafts.map((d) => [d.inquiryId, d])),
  );
  useEffect(() => {
    setLocal((cur) => {
      const next = { ...cur };
      for (const d of drafts)
        if (!next[d.inquiryId] || next[d.inquiryId]!.updatedAt < d.updatedAt) next[d.inquiryId] = d;
      return next;
    });
  }, [drafts]);
  useEffect(() => {
    if (!openId) return;
    setOpen(allInquiries.find((i) => i.id === openId) ?? null);
    // The address has done its job. Left in place it would reopen this sheet
    // on every return to Quotes and every reload.
    onOpenIdUsed?.();
    // only when the requested inquiry changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);
  const clock = useLiveClock(now);
  const startMs = startedAt ? Date.parse(startedAt) : null;
  // The real totals, whatever is being searched for: the line under the title
  // and the numbers on the filter buttons never change with a search.
  const everyQuote = sortQuotes(allQuotes, clock);
  const everyAccepted = everyQuote.filter((q) => needsBooking(q, clock, startMs));
  const everyChase = chaseList(allQuotes, clock);
  const actionCount = allInquiries.length + everyAccepted.length + everyChase.length;
  const [search, setSearch] = useListSearch(searchProp, onSearch);
  const filters: SearchFilter[] = [
    { id: "needs-you", label: "Needs you", count: everyAccepted.length },
    { id: "needs-a-quote", label: "Needs a quote", count: allInquiries.length },
    { id: "to-chase", label: "To chase", count: everyChase.length },
    { id: "sent", label: "Sent quotes", count: allQuotes.length },
  ];
  const filter = activeFilter(search, filters);
  const searching = search.q.trim() !== "";
  const narrowed = searching || filter !== null;
  const on = (id: string) => !filter || filter.id === id;
  // A search reaches into older quotes too, but they keep their own place and
  // look: found history is still listed under Sent quotes, never under Needs you.
  const inquiries = allInquiries.filter((i) => matchesSearch(search.q, i));
  const quotes = allQuotes.filter((q) =>
    matchesSearch(search.q, { ...q, name: q.customer, phone: q.phone ?? null }),
  );
  const sorted = sortQuotes(quotes, clock);
  const accepted = sorted.filter((q) => needsBooking(q, clock, startMs));
  const acceptedBefore = everyQuote.filter(
    (q) =>
      quoteState(q, clock) === "accepted" &&
      !quoteHas(q, "invoiced") &&
      !needsBooking(q, clock, startMs),
  ).length;
  // Everything live is always listed. Invoiced and expired quotes, and ones
  // accepted before he started here, need nothing from him, so only the newest
  // few show until he asks for the rest.
  const live = sorted.filter((q) => !isHistory(q, clock, startMs));
  const finished = sorted
    .filter((q) => isHistory(q, clock, startMs))
    .sort((a, b) => lastActivity(b) - lastActivity(a));
  // While he is searching, nothing matching is held back behind "show the rest".
  const hiddenSent = allSent || searching ? 0 : Math.max(0, finished.length - FINISHED_SHOWN);
  const sentShown = [...live, ...(hiddenSent ? finished.slice(0, FINISHED_SHOWN) : finished)];
  const inBucket = bucket ? bucketQuotes(quotes, bucket, clock) : [];
  const hiddenBucket = allBucket ? 0 : Math.max(0, inBucket.length - BUCKET_SHOWN);
  const toChase = chaseList(quotes, clock);
  const listedIds = new Set([
    ...(on("needs-a-quote") ? inquiries.map((i) => `i:${i.id}`) : []),
    ...(on("needs-you") ? accepted.map((q) => q.id) : []),
    ...(on("to-chase") ? toChase.map((q) => q.id) : []),
    ...(on("sent") ? sentShown.map((q) => q.id) : []),
  ]);
  const everyTotal = allInquiries.length + allQuotes.length;

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-3xl font-bold">Quotes</h1>
      <p className="mt-1 text-lg text-section-dark-fg/70">
        {actionCount} {actionCount === 1 ? "item needs" : "items need"} action
        {narrowed ? "" : " · all shown below"}
      </p>
      <ListSearch
        screen="Quotes"
        search={search}
        onChange={setSearch}
        filters={filters}
        shown={listedIds.size}
        total={everyTotal}
        elsewhere={inquiries.length + quotes.length - listedIds.size}
        one="item"
        many="items"
      />

      {bucket && !filter && (!searching || inBucket.length > 0) && (
        <section aria-label={BUCKET_LABELS[bucket]}>
          <div className="mt-8 flex items-center justify-between gap-3">
            <h2 className="min-w-0 text-xl font-bold text-section-dark-fg">
              {BUCKET_LABELS[bucket]} — biggest first
            </h2>
            {onBucketDone && (
              <button
                type="button"
                onClick={onBucketDone}
                aria-label={`Hide ${BUCKET_LABELS[bucket]}`}
                className="min-h-12 shrink-0 px-2 text-base font-semibold underline underline-offset-4"
              >
                Hide
              </button>
            )}
          </div>
          {inBucket.length === 0 ? (
            <p className="mt-3 text-lg">
              {allQuotes.length === 0 && sentNote ? sentNote : "None right now."}
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {(hiddenBucket ? inBucket.slice(0, BUCKET_SHOWN) : inBucket).map((q) => (
                <li
                  key={q.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-2xl border-2 border-border-dark p-4"
                >
                  <span className="min-w-0">
                    <CustomerName
                      customer={customerRef({ ...q, name: q.customer })}
                      {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                      className="text-xl"
                    />
                    <span className="block text-base text-section-dark-fg/80">
                      {q.number} · {q.service}
                    </span>
                  </span>
                  <span className="shrink-0 text-xl font-bold tabular-nums">
                    {formatCents(q.totalCents)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {hiddenBucket > 0 && (
            <button
              type="button"
              onClick={() => setAllBucket(true)}
              className="mt-3 min-h-12 w-full rounded-xl border-2 border-border-dark px-3 text-base font-semibold"
            >
              Show the other {hiddenBucket}
            </button>
          )}
        </section>
      )}

      {on("needs-you") && accepted.length > 0 && (
        <>
          <h2 className={heading}>Needs you</h2>
          <ul className="mt-3 space-y-3">
            {accepted.map((q) => (
              <li
                key={q.id}
                onClickCapture={(e) => {
                  if ((e.target as HTMLElement).closest("button,a"))
                    attention.mark(itemKey.accepted(q.id));
                }}
                className="rounded-2xl border-2 border-success bg-success/5 p-4"
              >
                <p className="flex items-center gap-2 text-base font-bold text-success">
                  <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden /> Accepted — book it
                </p>
                <div className="mt-2 flex items-start justify-between gap-3">
                  <CustomerName
                    customer={customerRef({ ...q, name: q.customer })}
                    {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                    className="min-w-0 text-xl"
                  />
                  <CallButton name={q.customer} phone={q.phone ?? null} />
                </div>
                <p className="text-base text-section-dark-fg/80">{q.service}</p>
                {q.vehicle !== undefined && (
                  <p className="text-base text-section-dark-fg/70">
                    {q.vehicle ?? "Vehicle not given"}
                  </p>
                )}
                <p className="mt-2 text-2xl font-bold tabular-nums">{formatCents(q.totalCents)}</p>
                <p className="mt-1 text-sm text-section-dark-fg/60">
                  Call {calledAs(q.customer)} to agree a day. No customer message is sent from here.
                </p>
              </li>
            ))}
          </ul>
        </>
      )}

      {on("needs-a-quote") && (!narrowed || inquiries.length > 0) && (
        <>
          <h2 className={heading}>Needs a quote</h2>
          {inquiries.length === 0 ? (
            <p className="mt-3 text-lg">Nothing waiting for a quote.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {inquiries.map((q) => (
                <li key={q.id} className="rounded-2xl border-2 border-border-dark p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <CustomerName
                        customer={customerRef(q)}
                        {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                        className="text-xl"
                      />
                      <p className="text-sm text-section-dark-fg/60">
                        {formatAgo(q.receivedAt, clock)}
                      </p>
                    </div>
                    <CallButton name={q.name} phone={q.phone} />
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpen(q)}
                    className="mt-2 w-full text-left"
                  >
                    <span className="block text-base break-words">{q.service}</span>
                    <span className="block text-base text-section-dark-fg/70">
                      {q.vehicle ?? "Vehicle not given"}
                    </span>
                    <InquiryNotes q={q} holds={holds} />
                    {local[q.id] ? (
                      <span className="mt-2 flex items-center gap-2 text-sm font-semibold">
                        <FilePen className="h-4 w-4 shrink-0" aria-hidden /> Draft started · saved{" "}
                        {formatAgo(local[q.id]!.updatedAt, clock)} — continue →
                      </span>
                    ) : (
                      <span className="mt-2 block min-h-12 rounded-xl border-2 border-border-dark px-3 py-2 text-sm font-semibold">
                        Build the quote →
                        <span className="block font-normal text-section-dark-fg/60">
                          Nothing is sent until you review it.
                        </span>
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {on("to-chase") && (!narrowed || toChase.length > 0) && (
        <>
          <h2 className={heading}>To chase</h2>
          {toChase.length === 0 ? (
            <p className="mt-3 text-lg">No quotes have gone quiet.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {toChase.map((q) => (
                <li key={q.id} className="rounded-2xl border-2 border-border-dark p-4">
                  <p className="flex items-center gap-2 text-base font-bold">
                    <Hourglass className="h-5 w-5 shrink-0" aria-hidden /> No reply for{" "}
                    {Math.floor((clock - lastActivity(q)) / 86_400_000)} days
                  </p>
                  <div className="mt-2 flex items-start justify-between gap-3">
                    <CustomerName
                      customer={customerRef({ ...q, name: q.customer })}
                      {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                      className="min-w-0 text-xl"
                    />
                    <CallButton name={q.customer} phone={q.phone ?? null} />
                  </div>
                  <p className="text-base text-section-dark-fg/80">{q.service}</p>
                  {q.vehicle !== undefined && (
                    <p className="text-base text-section-dark-fg/70">
                      {q.vehicle ?? "Vehicle not given"}
                    </p>
                  )}
                  <p className="mt-2 text-2xl font-bold tabular-nums">
                    {formatCents(q.totalCents)}
                  </p>
                  <BigButton variant="ghost" className="mt-3" onClick={() => setChase(q)}>
                    Write a chase message
                  </BigButton>
                  <p className="mt-1 text-sm text-section-dark-fg/60">
                    Opens a message to copy. Nothing is sent to {calledAs(q.customer)} from here.
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {on("sent") && (!narrowed || sentShown.length > 0) && (
        <>
          <h2 className={heading}>Sent quotes</h2>
          {allQuotes.length === 0 && (
            <p className="mt-3 text-lg">{sentNote ?? "No quotes sent yet."}</p>
          )}
          <p className="mt-1 text-sm text-section-dark-fg/60">
            {allQuotes.length} total ·{" "}
            {sentShown.length === allQuotes.length ? "all shown" : `${sentShown.length} shown`}
          </p>
          {notes.map((n) => (
            <p key={n} className="mt-2 text-sm text-section-dark-fg/70">
              {n}
            </p>
          ))}
          {acceptedBefore > 0 && (
            <p className="mt-2 text-sm text-section-dark-fg/70">
              {acceptedBefore} {acceptedBefore === 1 ? "quote was" : "quotes were"} accepted before
              you started using this app. {acceptedBefore === 1 ? "It is" : "They are"} listed with
              your older quotes, not as needing you: this app can't tell what became of{" "}
              {acceptedBefore === 1 ? "it" : "them"}.
            </p>
          )}
          <ul className="mt-3 space-y-3">
            {sentShown.map((q) => {
              const ui = quoteHas(q, "invoiced")
                ? { label: "Invoiced in Wave", icon: CheckCircle2, cls: "border-success" }
                : quoteState(q, clock) === "accepted" && !needsBooking(q, clock, startMs)
                  ? { label: "Accepted", icon: CheckCircle2, cls: "border-border-dark opacity-75" }
                  : STATE_UI[quoteState(q, clock)];
              const isOpen = expanded === q.id;
              return (
                <li key={q.id} className={`rounded-2xl border-2 p-4 ${ui.cls}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <CustomerName
                        customer={customerRef({ ...q, name: q.customer })}
                        {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                        className="text-xl"
                      />
                      <p className="text-lg font-bold tabular-nums">{formatCents(q.totalCents)}</p>
                    </div>
                    <CallButton name={q.customer} phone={q.phone ?? null} />
                  </div>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpanded(isOpen ? null : q.id)}
                    className="mt-2 w-full text-left"
                  >
                    <span className="block text-base text-section-dark-fg/80">
                      {q.number ? `No. ${q.number} · ` : ""}
                      {q.service}
                    </span>
                    {q.vehicle !== undefined && (
                      <span className="block text-base text-section-dark-fg/70">
                        {q.vehicle ?? "Vehicle not given"}
                      </span>
                    )}
                    <span className="mt-2 flex items-center gap-2 text-base font-bold">
                      <ui.icon className="h-5 w-5 shrink-0" aria-hidden /> {ui.label}
                    </span>
                  </button>
                  {isOpen && (
                    <ol
                      className="mx-4 mb-4 border-l-2 border-border-dark pl-4"
                      aria-label={`Timeline for ${q.customer}`}
                    >
                      {q.events.map((e) => (
                        <li key={e.type + e.at} className="py-1.5 text-base">
                          <span className="font-semibold">{EVENT_LABEL[e.type]}</span>
                          <span className="text-section-dark-fg/60">
                            {" "}
                            · {formatAgo(e.at, clock)}
                          </span>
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
                  )}
                </li>
              );
            })}
          </ul>
          {hiddenSent > 0 && (
            <button
              type="button"
              onClick={() => setAllSent(true)}
              className="mt-3 min-h-12 w-full rounded-xl border-2 border-border-dark px-3 text-base font-semibold"
            >
              Show the other {hiddenSent} older quotes
            </button>
          )}
        </>
      )}

      {open && (
        <DraftSheet
          key={open.id}
          inquiry={open}
          map={map}
          catalog={catalog}
          catalogNote={catalogNote}
          prepareSend={prepareSend}
          draft={local[open.id] ?? null}
          onSaved={(d) => setLocal((cur) => ({ ...cur, [d.inquiryId]: d }))}
          saveDraft={saveDraft}
          holds={holds}
          statedPrices={statedPrices}
          {...(onPutAway && open.source === "website"
            ? {
                onPutAway: () => {
                  onPutAway(open);
                  setOpen(null);
                  if (openId) onOpenIdUsed?.();
                },
              }
            : {})}
          onClose={() => {
            setOpen(null);
            if (openId) onOpenIdUsed?.();
          }}
        />
      )}
      <BottomSheet open={!!chase} title="Chase message" onClose={() => setChase(null)}>
        {chase && <ChaseBody q={chase} />}
      </BottomSheet>
    </div>
  );
}

export function ChaseBody({ q }: { q: SentQuote }) {
  const [text, setText] = useState(chaseMessage(q));
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-base text-section-dark-fg/70">
        {q.customer}
        {q.vehicle ? ` · ${q.vehicle}` : ""} · {q.service}
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        className={`${fieldClass} py-3`}
        aria-label="Chase message"
      />
      <p className="flex items-center gap-2 text-sm text-section-dark-fg/70">
        <MessageCircle className="h-4 w-4 shrink-0" aria-hidden /> Nothing is sent from here. Copy
        it and send it yourself.
      </p>
      <BigButton
        onClick={() => {
          void navigator.clipboard?.writeText(text);
          setCopied(true);
        }}
      >
        {copied ? "Copied" : "Copy message"}
      </BigButton>
    </div>
  );
}

function DraftSheet({
  inquiry,
  map,
  catalog,
  catalogNote,
  prepareSend,
  onClose,
  draft,
  saveDraft,
  onSaved,
  holds = [],
  statedPrices = [],
  onPutAway,
}: {
  holds?: ServiceHold[];
  statedPrices?: StatedPrice[];
  onPutAway?: () => void;
  inquiry: Inquiry;
  map: MapRow[];
  catalog: Record<string, CatalogProduct>;
  catalogNote?: string | undefined;
  prepareSend?: PrepareSend | undefined;
  onClose: () => void;
  draft: SavedDraft | null;
  saveDraft?: SaveDraft | undefined;
  onSaved: (d: SavedDraft) => void;
}) {
  const guess = guessSize(inquiry.vehicle);
  const [size, setSize] = useState<VehicleSize | null>(draft?.size ?? null);
  // A saved draft is re-priced from today's price list as it opens.
  const [lines, setLines] = useState<QuoteLine[]>(() =>
    draft ? refreshCatalogLines(draft.lines, catalog) : [],
  );
  const [saved, setSaved] = useState<{ at: number | null; state: "idle" | "saving" | "error" }>({
    at: draft ? Date.parse(draft.updatedAt) : null,
    state: "idle",
  });
  const saver = useRef<ReturnType<typeof createDebouncedSaver<DraftValue>> | null>(null);
  if (!saver.current)
    saver.current = createDebouncedSaver<DraftValue>(
      async (v) => {
        setSaved((s) => ({ ...s, state: "saving" }));
        if (saveDraft) await saveDraft({ inquiryId: inquiry.id, service: inquiry.service, ...v });
        onSaved({ inquiryId: inquiry.id, ...v, updatedAt: new Date().toISOString() });
      },
      {
        onSaved: (at) => setSaved({ at, state: "idle" }),
        onError: () => setSaved((s) => ({ ...s, state: "error" })),
      },
    );
  // What is stored for this request, or what the sheet opened with. Opening is
  // not an edit: nothing is saved until he confirms a size or enters a line.
  const last = useRef({ exists: draft !== null, print: draftFingerprint({ size, lines }) });
  useEffect(() => {
    const value = { size, lines };
    if (!shouldSaveDraft(last.current, value)) return;
    last.current = { exists: true, print: draftFingerprint(value) };
    saver.current?.push(value);
  }, [size, lines]);
  useEffect(() => {
    const flush = () => void saver.current?.flush();
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  const savedNote =
    saved.state === "error"
      ? "Not saved yet — will retry"
      : saved.state === "saving"
        ? "Saving…"
        : saved.at
          ? `Saved ${timeOfDay(saved.at)}`
          : null;
  const [newLine, setNewLine] = useState("");
  const [review, setReview] = useState(false);
  const [prep, setPrep] = useState<"idle" | "ready" | "failed">("idle");
  const pick = (s: VehicleSize) => {
    setSize(s);
    setLines(buildDraftLines(inquiry.service, s, map, catalog));
  };
  const t = totals(lines);
  const blockers = sendBlockers(lines, inquiry.email, holds);
  const askedHold = heldBy(inquiry.service, holds);
  const [puttingAway, setPuttingAway] = useState(false);

  const openReview = () => {
    setReview(true);
    if (prepareSend && inquiry.email && blockers.length === 0)
      prepareSend(lines, inquiry.email).then(
        () => setPrep("ready"),
        () => setPrep("failed"),
      );
  };

  if (review)
    return (
      <BottomSheet open title="Review quote" onClose={onClose}>
        <p className="text-base text-section-dark-fg/70">To</p>
        <p className="text-lg font-bold break-words">
          {inquiry.name}
          {inquiry.email ? ` · ${inquiry.email}` : ""}
        </p>
        <ul className="mt-4 divide-y divide-border-dark border-y border-border-dark">
          {lines.map((l) => (
            <li key={l.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 py-3">
              <span className="min-w-0 break-words">
                {l.name} × {l.quantity}
              </span>
              <span className="shrink-0 font-semibold">
                {l.unitCents === null ? "Price needed" : formatCents(l.unitCents * l.quantity)}
              </span>
            </li>
          ))}
        </ul>
        <Totals t={t} incomplete={lines.some((l) => l.unitCents === null)} />
        <button
          type="button"
          disabled
          className="mt-5 flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border-dark px-4 text-lg font-bold text-section-dark-fg/60"
        >
          <Lock className="h-5 w-5" aria-hidden /> Sending isn't switched on yet
        </button>
        <p className="mt-2 text-sm text-section-dark-fg/70">
          Your prices come from Wave, but sending a quote from here isn't switched on yet. Nothing
          has been sent to the customer.
          {prep === "failed" && " This quote could not be prepared; try again."}
        </p>
        {blockers.length > 0 && <Blockers list={blockers} />}
        <BigButton variant="ghost" className="mt-4" onClick={() => setReview(false)}>
          Back to edit
        </BigButton>
      </BottomSheet>
    );

  return (
    <BottomSheet open title={`Quote for ${inquiry.name}`} onClose={onClose}>
      {savedNote && (
        <p className="-mt-3 mb-2 text-sm text-section-dark-fg/60" aria-live="polite">
          {savedNote}
        </p>
      )}
      <p className="text-base break-words">{inquiry.service}</p>
      <p className="text-base text-section-dark-fg/70">{inquiry.vehicle ?? "No vehicle given"}</p>
      {askedHold && (
        <p role="status" className="mt-3 rounded-xl border-2 border-border-dark p-3 text-base">
          <span className="font-bold">{holdLine(askedHold)}</span> It can't go on a quote until you
          switch it back on in Account.
        </p>
      )}
      {catalogNote && (
        <p role="status" className="mt-3 rounded-xl border-2 border-border-dark p-3 text-base">
          {catalogNote}, so no prices are filled in from your price list. You can type your own.
        </p>
      )}

      <h3 className="mt-5 text-sm font-bold text-section-dark-fg/70 uppercase">Vehicle size</h3>
      <p className="text-sm text-section-dark-fg/70">
        {size
          ? "Changing the size rebuilds the lines."
          : guess
            ? `Looks like ${SIZE_LABELS[guess]} from the vehicle — tap to confirm.`
            : "Pick the size to price it."}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {SIZES.map((s) => (
          <Chip
            key={s}
            selected={size === s}
            onClick={() => pick(s)}
            className={size === null && guess === s ? "border-dashed" : ""}
          >
            {SIZE_LABELS[s]}
            {size === null && guess === s ? " (suggested)" : ""}
          </Chip>
        ))}
      </div>

      {size && (
        <>
          <h3 className="mt-5 text-sm font-bold text-section-dark-fg/70 uppercase">Lines</h3>
          <ul className="mt-2 space-y-3">
            {lines.map((l) => (
              <LineEditor
                key={l.key}
                l={l}
                onChange={setLines}
                hold={heldBy(l.name, holds)}
                options={priceOptions(l.name, size, statedPrices)}
              />
            ))}
          </ul>
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <input
              aria-label="New line"
              value={newLine}
              onChange={(e) => setNewLine(e.target.value)}
              placeholder="Add a line, e.g. Engine bay"
              className={fieldClass}
            />
            <button
              type="button"
              onClick={() => {
                setLines((ls) => addLine(ls, newLine));
                setNewLine("");
              }}
              className="flex min-h-12 items-center gap-1 rounded-xl border-2 border-border-dark px-4 font-bold"
            >
              <Plus className="h-5 w-5" aria-hidden /> Add
            </button>
          </div>
          <Totals t={t} incomplete={lines.some((l) => l.unitCents === null)} />
          <BigButton className="mt-5" onClick={openReview}>
            Review quote
          </BigButton>
          {blockers.length > 0 && <Blockers list={blockers} />}
        </>
      )}
      {onPutAway &&
        (puttingAway ? (
          <div className="mt-6 flex flex-col gap-2 border-t border-border-dark pt-4">
            <p className="text-base">
              Take {inquiry.name}'s request off this list? Do this once you've dealt with it. The
              customer is not told anything, and a draft you started is kept.
            </p>
            <BigButton variant="danger" onClick={onPutAway}>
              Yes, take it off the list
            </BigButton>
            <BigButton variant="ghost" onClick={() => setPuttingAway(false)}>
              Keep it on the list
            </BigButton>
          </div>
        ) : (
          <div className="mt-6 border-t border-border-dark pt-4">
            <BigButton variant="ghost" onClick={() => setPuttingAway(true)}>
              Done with this request
            </BigButton>
            <p className="mt-2 text-sm text-section-dark-fg/60">
              Takes it off this list. Sends nothing to the customer.
            </p>
          </div>
        ))}
    </BottomSheet>
  );
}

function LineEditor({
  l,
  onChange,
  hold = null,
  options = [],
}: {
  l: QuoteLine;
  onChange: (f: (ls: QuoteLine[]) => QuoteLine[]) => void;
  /** Set when this line is a service he has put on hold. */
  hold?: ServiceHold | null;
  /** Prices of his own he can tap in instead of typing. */
  options?: PriceOption[];
}) {
  const [editing, setEditing] = useState(l.source !== "catalog");
  // The price box keeps what he types; a tapped price remounts it with that figure.
  const [filled, setFilled] = useState(0);
  return (
    <li className="rounded-xl border-2 border-border-dark p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <p className="min-w-0 text-base font-semibold break-words">{l.name}</p>
        <button
          type="button"
          aria-label={`Remove ${l.name}`}
          onClick={() => onChange((ls) => removeLine(ls, l.key))}
          className="flex h-11 w-11 items-center justify-center text-section-dark-fg/70"
        >
          <Trash2 className="h-5 w-5" aria-hidden />
        </button>
      </div>
      {hold && (
        <p role="status" className="mt-1 flex items-start gap-2 text-sm font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{holdLine(hold)} This quote can't be sent with this line on it.</span>
        </p>
      )}
      {l.unitCents === null && (
        <p className="mt-1 flex items-center gap-2 text-sm font-bold text-section-dark-fg/70">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> Price needed — this can't be
          priced automatically
        </p>
      )}
      {l.source === "catalog" && !editing ? (
        <p className="mt-1 text-lg font-bold">
          {formatCents(l.unitCents ?? 0)}{" "}
          <span className="text-sm font-normal text-section-dark-fg/60">
            from your Wave price list
          </span>{" "}
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="min-h-11 text-sm font-semibold underline underline-offset-4"
          >
            Change
          </button>
        </p>
      ) : (
        <>
          <label className="mt-2 block text-sm" htmlFor={`p-${l.key}`}>
            Your price each ($)
          </label>
          <input
            key={filled}
            id={`p-${l.key}`}
            inputMode="decimal"
            className={fieldClass}
            placeholder="0.00"
            defaultValue={l.unitCents === null ? "" : (l.unitCents / 100).toFixed(2)}
            onChange={(e) => onChange((ls) => setPrice(ls, l.key, e.target.value))}
          />
          {options.length > 0 && !hold && (
            <div className="mt-3">
              <p className="text-sm text-section-dark-fg/70">
                Or tap one of your prices. It's only put in when you tap it.
              </p>
              <div className="mt-2 flex flex-col gap-2">
                {options.map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    aria-pressed={l.unitCents === o.cents && l.name === o.lineName}
                    onClick={() => {
                      onChange((ls) => applyPriceOption(ls, l.key, o));
                      setFilled((n) => n + 1);
                    }}
                    className={`grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border-2 px-3 py-2 text-left text-base font-semibold ${l.unitCents === o.cents && l.name === o.lineName ? "border-section-dark-fg" : "border-border-dark"}`}
                  >
                    <span className="min-w-0 break-words">
                      {o.label}
                      <span className="block text-sm font-normal text-section-dark-fg/60">
                        From {o.from}
                      </span>
                    </span>
                    <span className="shrink-0 text-lg font-bold">{formatCents(o.cents)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      <div className="mt-2 flex items-center gap-3">
        <span className="text-sm">Qty</span>
        <button
          type="button"
          aria-label="Fewer"
          onClick={() => onChange((ls) => setQuantity(ls, l.key, l.quantity - 1))}
          className="flex h-11 w-11 items-center justify-center rounded-lg border-2 border-border-dark"
        >
          <Minus className="h-4 w-4" aria-hidden />
        </button>
        <span className="w-6 text-center text-lg font-bold">{l.quantity}</span>
        <button
          type="button"
          aria-label="More"
          onClick={() => onChange((ls) => setQuantity(ls, l.key, l.quantity + 1))}
          className="flex h-11 w-11 items-center justify-center rounded-lg border-2 border-border-dark"
        >
          <Plus className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </li>
  );
}

function Totals({ t, incomplete }: { t: ReturnType<typeof totals>; incomplete: boolean }) {
  if (incomplete)
    return (
      <p className="mt-4 flex items-center gap-2 text-lg font-bold text-section-dark-fg/70">
        <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden /> Total shows once every line has a
        price
      </p>
    );
  return (
    <dl className="mt-4 space-y-1 text-base">
      <div className="flex justify-between">
        <dt>Subtotal</dt>
        <dd>{formatCents(t.subtotal)}</dd>
      </div>
      <div className="flex justify-between">
        <dt>State Tax (6.625%)</dt>
        <dd>{formatCents(t.tax)}</dd>
      </div>
      <div className="flex justify-between text-xl font-bold">
        <dt>Total</dt>
        <dd>{formatCents(t.total)}</dd>
      </div>
    </dl>
  );
}

function Blockers({ list }: { list: string[] }) {
  return (
    <ul
      className="mt-2 space-y-1 text-sm text-section-dark-fg/80"
      aria-label="Before it can be sent"
    >
      {list.map((b) => (
        <li key={b}>• {b}</li>
      ))}
    </ul>
  );
}

/** What is true of one request for a price, said under it wherever it is listed. */
export function InquiryNotes({ q, holds }: { q: Inquiry; holds: ServiceHold[] }) {
  const hold = heldBy(q.service, holds);
  return (
    <>
      {q.source === "website" && (
        <span className="mt-1 block text-sm font-semibold">
          Asked for a quote on the website. No time is held in your calendar.
        </span>
      )}
      {q.source === "request" && isQuoteOnly(q.service) && (
        <span className="mt-1 block text-sm font-semibold">
          Booked into a 30-minute slot before the website changed. This job needs days: agree them
          with the customer.
        </span>
      )}
      {hold && (
        <span className="mt-1 flex items-start gap-2 text-sm font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {holdLine(hold)}
        </span>
      )}
      {!q.email && (
        <span className="mt-2 flex items-center gap-2 text-sm font-bold text-section-dark-fg/70">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> No email on file — can't be
          sent from Wave
        </span>
      )}
    </>
  );
}

/** Everything the quote builder prices from. All of it must have loaded before it opens. */
export type QuoteBuilderDeps = {
  map: MapRow[];
  catalog: Record<string, CatalogProduct>;
  catalogNote?: string;
  prepareSend?: PrepareSend;
  drafts: SavedDraft[];
  saveDraft?: SaveDraft;
  holds: ServiceHold[];
  statedPrices: StatedPrice[];
  /** Takes a website quote request off the list. Sends nothing. */
  onPutAway?: (inquiry: Inquiry) => void;
};

/**
 * The quote builder for a screen that lists people to price: which request it
 * is open for, the latest draft of each, and the sheet itself. `deps` is null
 * until the price map, the drafts and the on-hold list have loaded; until then
 * `start` does nothing, so a held service can never be quoted from a half-loaded screen.
 */
export function useQuoteBuilder(deps: QuoteBuilderDeps | null) {
  const [open, setOpen] = useState<Inquiry | null>(null);
  const attention = useAttention();
  // Opening the builder for someone is him seeing that they need a quote.
  useEffect(() => {
    if (open) attention.mark(itemKey.quote(open.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const drafts = deps?.drafts;
  // Latest known draft per request, kept current as he edits so reopening is instant.
  const [local, setLocal] = useState<Record<string, SavedDraft>>({});
  useEffect(() => {
    if (!drafts) return;
    setLocal((cur) => {
      const next = { ...cur };
      for (const d of drafts)
        if (!next[d.inquiryId] || next[d.inquiryId]!.updatedAt < d.updatedAt) next[d.inquiryId] = d;
      return next;
    });
  }, [drafts]);
  const onPutAway = deps?.onPutAway;
  const sheet =
    open && deps ? (
      <DraftSheet
        key={open.id}
        inquiry={open}
        map={deps.map}
        catalog={deps.catalog}
        catalogNote={deps.catalogNote}
        prepareSend={deps.prepareSend}
        draft={local[open.id] ?? null}
        onSaved={(d) => setLocal((cur) => ({ ...cur, [d.inquiryId]: d }))}
        saveDraft={deps.saveDraft}
        holds={deps.holds}
        statedPrices={deps.statedPrices}
        {...(onPutAway && open.source === "website"
          ? {
              onPutAway: () => {
                onPutAway(open);
                setOpen(null);
              },
            }
          : {})}
        onClose={() => setOpen(null)}
      />
    ) : null;
  return {
    ready: deps !== null,
    start: (inquiry: Inquiry) => {
      if (deps) setOpen(inquiry);
    },
    draftOf: (id: string): SavedDraft | null => local[id] ?? null,
    sheet,
  };
}
