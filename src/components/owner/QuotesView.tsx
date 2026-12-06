import { useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, Hourglass, MessageCircle, Send, XCircle } from "lucide-react";
import {
  buildDraftLines,
  chaseMessage,
  formatCents,
  guessSize,
  quoteState,
  sendBlockers,
  SIZE_LABELS,
  sortQuotes,
  toCents,
  totals,
  type Inquiry,
  type QuoteLine,
  type QuoteState,
  type SentQuote,
  type VehicleSize,
} from "@/lib/owner/quotes";
import { BigButton, BottomSheet, Chip } from "./OwnerShell";

const STATE_UI: Record<QuoteState, { label: string; icon: typeof Eye; cls: string }> = {
  accepted: { label: "Accepted — book it", icon: CheckCircle2, cls: "border-red bg-red/15" },
  quiet: { label: "Gone quiet — chase", icon: Hourglass, cls: "border-star-gold" },
  viewed: { label: "Viewed", icon: Eye, cls: "border-border-dark" },
  sent: { label: "Sent", icon: Send, cls: "border-border-dark" },
  lapsed: { label: "Lapsed", icon: XCircle, cls: "border-border-dark opacity-70" },
};

function ago(iso: string, now: number) {
  const m = Math.floor((now - Date.parse(iso)) / 60000);
  if (m < 60) return `${Math.max(m, 1)}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

const fieldClass =
  "min-h-12 w-full min-w-0 rounded-xl border-2 border-border-dark bg-owner-field px-3 text-lg text-section-dark-fg";

export function QuotesView({
  inquiries,
  quotes,
  now,
}: {
  inquiries: Inquiry[];
  quotes: SentQuote[];
  now: number;
}) {
  const [open, setOpen] = useState<Inquiry | null>(null);
  const [chase, setChase] = useState<SentQuote | null>(null);
  const sorted = sortQuotes(quotes, now);

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-3xl font-bold">
        Quotes <span className="text-section-dark-fg/60">({inquiries.length})</span>
      </h1>

      <h2 className="mt-6 text-sm font-bold tracking-wide text-section-dark-fg/70 uppercase">Needs a quote</h2>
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
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                  <p className="min-w-0 text-xl font-bold break-words">{q.name}</p>
                  <span className="shrink-0 text-sm text-section-dark-fg/60">{ago(q.receivedAt, now)}</span>
                </div>
                <p className="mt-1 text-base">{q.service}</p>
                <p className="text-base text-section-dark-fg/70">{q.vehicle ?? "No vehicle given"}</p>
                <p className="mt-2 text-sm font-semibold text-red-soft">Tap to build the quote →</p>
              </button>
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-8 text-sm font-bold tracking-wide text-section-dark-fg/70 uppercase">Sent quotes</h2>
      <ul className="mt-3 space-y-3">
        {sorted.map((q) => {
          const s = quoteState(q, now);
          const ui = STATE_UI[s];
          return (
            <li key={q.id} className={`rounded-2xl border-2 p-4 ${ui.cls}`}>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                <p className="min-w-0 text-xl font-bold break-words">{q.customer}</p>
                <span className="shrink-0 text-lg font-bold">{formatCents(q.totalCents)}</span>
              </div>
              <p className="text-base text-section-dark-fg/80">{q.service} · {q.number}</p>
              <p className="mt-2 flex items-center gap-2 text-base font-bold">
                <ui.icon className="h-5 w-5 shrink-0" aria-hidden /> {ui.label}
              </p>
              {s === "quiet" && (
                <BigButton variant="ghost" className="mt-3" onClick={() => setChase(q)}>
                  Write a chase message
                </BigButton>
              )}
            </li>
          );
        })}
      </ul>

      {open && <DraftSheet inquiry={open} onClose={() => setOpen(null)} />}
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
        <MessageCircle className="h-4 w-4 shrink-0" aria-hidden /> Nothing is sent from here. Copy it and send it yourself.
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

function DraftSheet({ inquiry, onClose }: { inquiry: Inquiry; onClose: () => void }) {
  const guess = guessSize(inquiry.vehicle);
  const [size, setSize] = useState<VehicleSize | null>(guess);
  const [lines, setLines] = useState<QuoteLine[]>(guess ? buildDraftLines(inquiry.service, guess) : []);
  const pick = (s: VehicleSize) => {
    setSize(s);
    setLines(buildDraftLines(inquiry.service, s));
  };
  const setPrice = (key: string, raw: string) =>
    setLines((ls) =>
      ls.map((l) => (l.key === key ? { ...l, unitCents: toCents(raw), source: raw ? "owner" : "needed" } : l)),
    );
  const t = totals(lines);
  const blockers = size ? sendBlockers(lines, inquiry.email) : ["Pick the vehicle size."];

  return (
    <BottomSheet open title={`Quote for ${inquiry.name}`} onClose={onClose}>
      <p className="text-base">{inquiry.service}</p>
      <p className="text-base text-section-dark-fg/70">{inquiry.vehicle ?? "No vehicle given"}</p>

      <h3 className="mt-5 text-sm font-bold uppercase text-section-dark-fg/70">Vehicle size</h3>
      {guess && <p className="text-sm text-section-dark-fg/70">Guessed from the vehicle — check it.</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {(Object.keys(SIZE_LABELS) as VehicleSize[]).map((s) => (
          <Chip key={s} selected={size === s} onClick={() => pick(s)}>{SIZE_LABELS[s]}</Chip>
        ))}
      </div>

      {size && (
        <>
          <h3 className="mt-5 text-sm font-bold uppercase text-section-dark-fg/70">Lines</h3>
          <ul className="mt-2 space-y-3">
            {lines.map((l) => (
              <li key={l.key} className="rounded-xl border-2 border-border-dark p-3">
                <p className="text-base font-semibold break-words">{l.name}</p>
                {l.source === "catalog" ? (
                  <p className="text-lg font-bold">{formatCents(l.unitCents ?? 0)} <span className="text-sm font-normal text-section-dark-fg/60">from your Wave price list</span></p>
                ) : (
                  <>
                    {l.unitCents === null && (
                      <p className="mt-1 flex items-center gap-2 text-sm font-bold text-star-gold">
                        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> Price needed — this can't be priced automatically
                      </p>
                    )}
                    <label className="mt-2 block text-sm" htmlFor={`p-${l.key}`}>Your price ($)</label>
                    <input id={`p-${l.key}`} inputMode="decimal" className={fieldClass} placeholder="0.00" onChange={(e) => setPrice(l.key, e.target.value)} />
                  </>
                )}
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-1 text-base">
            <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatCents(t.subtotal)}</dd></div>
            <div className="flex justify-between"><dt>NJ sales tax</dt><dd>{formatCents(t.tax)}</dd></div>
            <div className="flex justify-between text-xl font-bold"><dt>Total</dt><dd>{formatCents(t.total)}</dd></div>
          </dl>
        </>
      )}

      <BigButton className="mt-5" disabled={blockers.length > 0}>Send quote from Wave</BigButton>
      {blockers.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm text-section-dark-fg/80" aria-label="Why it can't send yet">
          {blockers.map((b) => <li key={b}>• {b}</li>)}
        </ul>
      )}
    </BottomSheet>
  );
}
