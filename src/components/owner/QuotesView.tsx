import { useEffect, useRef, useState } from "react";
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
  quoteState,
  removeLine,
  sendBlockers,
  setPrice,
  setQuantity,
  SIZE_LABELS,
  SIZES,
  sortQuotes,
  totals,
  type Inquiry,
  type MapRow,
  type QuoteEvent,
  type QuoteLine,
  type QuoteState,
  type SentQuote,
  type VehicleSize,
} from "@/lib/owner/quotes";
import { createDebouncedSaver, type SavedDraft } from "@/lib/owner/quote-drafts";
import { timeOfDay } from "@/lib/owner/time";
import { BigButton, BottomSheet, Chip } from "./OwnerShell";
import { BUCKET_LABELS, bucketQuotes, type Bucket } from "@/lib/owner/money";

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

const STATE_UI: Record<QuoteState, { label: string; icon: typeof Eye; cls: string }> = {
  accepted: { label: "Accepted — book it", icon: CheckCircle2, cls: "border-red" },
  quiet: { label: "Gone quiet — chase", icon: Hourglass, cls: "border-star-gold" },
  viewed: { label: "Viewed", icon: Eye, cls: "border-border-dark" },
  sent: { label: "Sent", icon: Send, cls: "border-border-dark" },
  expired: { label: "Expired", icon: XCircle, cls: "border-border-dark opacity-75" },
};
const EVENT_LABEL: Record<QuoteEvent["type"], string> = {
  sent: "Sent",
  viewed: "Viewed by customer",
  accepted: "Accepted",
  invoiced: "Invoiced in Wave",
  expired: "Expired",
};

function ago(iso: string, now: number) {
  const m = Math.floor((now - Date.parse(iso)) / 60000);
  if (m < 60) return `${Math.max(m, 1)}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

const fieldClass =
  "min-h-12 w-full min-w-0 rounded-xl border-2 border-border-dark bg-owner-field px-3 text-lg text-section-dark-fg";
const heading = "mt-8 text-sm font-bold tracking-wide text-section-dark-fg/70 uppercase";

export function QuotesView({
  inquiries,
  quotes,
  map,
  now,
  openId,
  prepareSend,
  sentNote,
  drafts = [],
  saveDraft,
  bucket,
}: {
  bucket?: Bucket;
  drafts?: SavedDraft[];
  saveDraft?: SaveDraft;
  inquiries: Inquiry[];
  quotes: SentQuote[];
  map: MapRow[];
  now: number;
  openId?: string;
  prepareSend?: PrepareSend;
  sentNote?: string;
}) {
  const [open, setOpen] = useState<Inquiry | null>(null);
  const [chase, setChase] = useState<SentQuote | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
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
    if (openId) setOpen(inquiries.find((i) => i.id === openId) ?? null);
    // only when the requested inquiry changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);
  const sorted = sortQuotes(quotes, now);
  const accepted = sorted.filter((q) => quoteState(q, now) === "accepted");
  const toChase = chaseList(quotes, now);

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-3xl font-bold">
        Quotes{" "}
        <span className="text-section-dark-fg/60">
          ({inquiries.length + accepted.length + toChase.length})
        </span>
      </h1>

      {bucket && (
        <section aria-label={BUCKET_LABELS[bucket]}>
          <h2 className={heading}>{BUCKET_LABELS[bucket]} — biggest first</h2>
          {bucketQuotes(quotes, bucket, now).length === 0 ? (
            <p className="mt-3 text-lg">
              {quotes.length === 0 && sentNote ? sentNote : "None right now."}
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {bucketQuotes(quotes, bucket, now).map((q) => (
                <li
                  key={q.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-2xl border-2 border-border-dark p-4"
                >
                  <span className="min-w-0">
                    <span className="block text-xl font-bold break-words">{q.customer}</span>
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
        </section>
      )}

      {accepted.length > 0 && (
        <>
          <h2 className={heading}>Needs you</h2>
          <ul className="mt-3 space-y-3">
            {accepted.map((q) => (
              <li key={q.id} className="rounded-2xl border-2 border-red p-4">
                <p className="flex items-center gap-2 text-base font-bold">
                  <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden /> Accepted — book it
                </p>
                <p className="mt-1 text-xl font-bold break-words">{q.customer}</p>
                <p className="text-base text-section-dark-fg/80">
                  {q.service} · {formatCents(q.totalCents)}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className={heading}>Needs a quote</h2>
      {inquiries.length === 0 ? (
        <p className="mt-3 text-lg">Nothing waiting for a quote.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {inquiries.map((q) => (
            <li key={q.id}>
              <button
                type="button"
                onClick={() => setOpen(q)}
                className="w-full rounded-2xl border-2 border-border-dark p-4 text-left"
              >
                <span className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                  <span className="min-w-0 text-xl font-bold break-words">{q.name}</span>
                  <span className="shrink-0 text-sm text-section-dark-fg/60">
                    {ago(q.receivedAt, now)}
                  </span>
                </span>
                <span className="mt-1 block text-base break-words">{q.service}</span>
                <span className="block text-base text-section-dark-fg/70">
                  {q.vehicle ?? "No vehicle given"}
                </span>
                {!q.email && (
                  <span className="mt-2 flex items-center gap-2 text-sm font-bold text-star-gold">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> No email on file —
                    can't be sent from Wave
                  </span>
                )}
                {local[q.id] ? (
                  <span className="mt-2 flex items-center gap-2 text-sm font-semibold">
                    <FilePen className="h-4 w-4 shrink-0" aria-hidden /> Draft started · saved{" "}
                    {ago(local[q.id]!.updatedAt, now)} — continue →
                  </span>
                ) : (
                  <span className="mt-2 block text-sm font-semibold text-red-soft">
                    Build the quote →
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      <h2 className={heading}>To chase</h2>
      {toChase.length === 0 ? (
        <p className="mt-3 text-lg">No quotes have gone quiet.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {toChase.map((q) => (
            <li key={q.id} className="rounded-2xl border-2 border-star-gold p-4">
              <p className="flex items-center gap-2 text-base font-bold">
                <Hourglass className="h-5 w-5 shrink-0" aria-hidden /> No reply for{" "}
                {Math.floor(
                  (now - Math.max(...q.events.map((e) => Date.parse(e.at)))) / 86_400_000,
                )}{" "}
                days
              </p>
              <p className="mt-1 text-xl font-bold break-words">{q.customer}</p>
              <p className="text-base text-section-dark-fg/80">
                {q.service} · {formatCents(q.totalCents)}
              </p>
              <BigButton variant="ghost" className="mt-3" onClick={() => setChase(q)}>
                Write a chase message
              </BigButton>
            </li>
          ))}
        </ul>
      )}

      <h2 className={heading}>Sent quotes</h2>
      {sorted.length === 0 && <p className="mt-3 text-lg">{sentNote ?? "No quotes sent yet."}</p>}
      <ul className="mt-3 space-y-3">
        {sorted.map((q) => {
          const ui = STATE_UI[quoteState(q, now)];
          const isOpen = expanded === q.id;
          return (
            <li key={q.id} className={`rounded-2xl border-2 ${ui.cls}`}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setExpanded(isOpen ? null : q.id)}
                className="w-full p-4 text-left"
              >
                <span className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                  <span className="min-w-0 text-xl font-bold break-words">{q.customer}</span>
                  <span className="shrink-0 text-lg font-bold">{formatCents(q.totalCents)}</span>
                </span>
                <span className="block text-base text-section-dark-fg/80">
                  {q.service} · {q.number}
                </span>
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
                      <span className="text-section-dark-fg/60"> · {ago(e.at, now)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          );
        })}
      </ul>

      {open && (
        <DraftSheet
          key={open.id}
          inquiry={open}
          map={map}
          prepareSend={prepareSend}
          draft={local[open.id] ?? null}
          onSaved={(d) => setLocal((cur) => ({ ...cur, [d.inquiryId]: d }))}
          saveDraft={saveDraft}
          onClose={() => setOpen(null)}
        />
      )}
      <BottomSheet open={!!chase} title="Chase message" onClose={() => setChase(null)}>
        {chase && <ChaseBody q={chase} />}
      </BottomSheet>
    </div>
  );
}

function ChaseBody({ q }: { q: SentQuote }) {
  const [text, setText] = useState(chaseMessage(q));
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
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

type DraftValue = { size: VehicleSize | null; lines: QuoteLine[] };

function DraftSheet({
  inquiry,
  map,
  prepareSend,
  onClose,
  draft,
  saveDraft,
  onSaved,
}: {
  inquiry: Inquiry;
  map: MapRow[];
  prepareSend?: PrepareSend | undefined;
  onClose: () => void;
  draft: SavedDraft | null;
  saveDraft?: SaveDraft | undefined;
  onSaved: (d: SavedDraft) => void;
}) {
  const guess = guessSize(inquiry.vehicle);
  const [size, setSize] = useState<VehicleSize | null>(draft?.size ?? null);
  const [lines, setLines] = useState<QuoteLine[]>(draft?.lines ?? []);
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
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    saver.current?.push({ size, lines });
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
    setLines(buildDraftLines(inquiry.service, s, map));
  };
  const t = totals(lines);
  const blockers = sendBlockers(lines, inquiry.email);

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
          <Lock className="h-5 w-5" aria-hidden /> Send from Wave — not connected yet
        </button>
        <p className="mt-2 text-sm text-section-dark-fg/70">
          Sending switches on once Wave is linked. Nothing has been sent to the customer.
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
              <LineEditor key={l.key} l={l} onChange={setLines} />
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
    </BottomSheet>
  );
}

function LineEditor({
  l,
  onChange,
}: {
  l: QuoteLine;
  onChange: (f: (ls: QuoteLine[]) => QuoteLine[]) => void;
}) {
  const [editing, setEditing] = useState(l.source !== "catalog");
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
      {l.unitCents === null && (
        <p className="mt-1 flex items-center gap-2 text-sm font-bold text-star-gold">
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
            id={`p-${l.key}`}
            inputMode="decimal"
            className={fieldClass}
            placeholder="0.00"
            defaultValue={l.unitCents === null ? "" : (l.unitCents / 100).toFixed(2)}
            onChange={(e) => onChange((ls) => setPrice(ls, l.key, e.target.value))}
          />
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
      <p className="mt-4 flex items-center gap-2 text-lg font-bold text-star-gold">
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
