import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { formatCents } from "@/lib/owner/quotes";
import type { QuotePreview, QuoteSheet, QuestionState } from "@/lib/owner/quote-preview";

const STATE_LINE: Record<QuestionState, string> = {
  open: "Not sent yet. Nothing is in Wave. Say yes or no in the conversation.",
  lapsed:
    "This question is more than ten minutes old, so a yes now does nothing. Ask again in the conversation if you still want it sent.",
  yes: "You said yes to this one. The conversation says whether it went.",
  no: "You said no to this one. Nothing was sent and nothing is in Wave.",
  closed:
    "You moved on before answering this one, so it was dropped. Nothing was sent and nothing is in Wave.",
};
/** Open, but asked about as a likely second quote for the same person: a yes does not send it. */
const OPEN_ANYWAY =
  'Not sent yet. Nothing is in Wave. A quote may already have gone to this person: say "send it anyway" or no in the conversation.';
const NOT_FOUND: Record<Extract<QuotePreview, { found: false }>["why"], string> = {
  none: "There is no quote here to look at. Ask for the quote again in the conversation.",
  not_a_quote: "That question was not about a quote.",
  unreadable:
    "This quote's record does not add up, so it is not shown. Ask for the quote again in the conversation.",
};

/**
 * A quote he has been asked about, laid out as the customer will get it.
 * Read-only on purpose: there is no button here that sends anything. The yes
 * and the no stay in the conversation.
 */
export function QuotePreviewView({
  preview,
  status,
}: {
  preview: QuotePreview | null;
  status: "pending" | "error" | "success";
}) {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4" data-quote-preview>
      <Link
        to="/app/assistant"
        className="flex min-h-12 items-center gap-2 self-start rounded-xl border-2 border-app-line px-4 text-lg font-bold"
      >
        <ArrowLeft className="h-5 w-5 shrink-0" aria-hidden />
        Back to the conversation
      </Link>
      <h1 className="text-3xl font-extrabold">The quote, before it goes</h1>
      {status === "pending" && <p className="text-lg">Loading the quote…</p>}
      {status === "error" && (
        <p role="alert" className="rounded-2xl border-2 border-app-red p-4 text-lg">
          Couldn't load the quote. Come back online and open it again from the conversation.
        </p>
      )}
      {status === "success" && preview && !preview.found && (
        <p role="status" className="rounded-2xl border-2 border-app-line p-4 text-lg">
          {NOT_FOUND[preview.why]}
        </p>
      )}
      {status === "success" && preview?.found && (
        <>
          <p
            role="status"
            data-quote-state={preview.state}
            className="rounded-2xl border-2 border-app-line p-4 text-lg font-bold"
          >
            {preview.state === "open" && preview.anyway ? OPEN_ANYWAY : STATE_LINE[preview.state]}
          </p>
          {preview.sheets.map((sheet, i) => (
            <Sheet key={i} sheet={sheet} validDays={preview.validDays} />
          ))}
        </>
      )}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 ${strong ? "text-2xl font-bold" : "text-lg"}`}
    >
      <span className="min-w-0">{label}</span>
      <span className="font-lead tabular-nums">{value}</span>
    </div>
  );
}

function Sheet({ sheet, validDays }: { sheet: QuoteSheet; validDays: number }) {
  return (
    <section
      className="rounded-2xl border-2 border-app-line bg-app-surface p-5 text-app-text"
      aria-label="Quote"
    >
      <header className="border-b-2 border-app-line pb-3">
        <p className="text-sm font-bold tracking-wide text-app-muted uppercase">
          Top Elite Auto · Quote
        </p>
        <p className="mt-2 text-xl font-bold break-words">{sheet.customer}</p>
        <p className="text-base break-all text-app-muted">{sheet.email}</p>
      </header>

      <ul className="divide-y-2 divide-app-line">
        {sheet.lines.map((l, i) => (
          <li key={i} className="py-3" data-quote-line>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 text-lg font-bold">
              <span className="min-w-0 break-words">
                {l.name}
                {l.quantity > 1 ? ` × ${l.quantity}` : ""}
              </span>
              <span className="tabular-nums">{formatCents(l.unitCents * l.quantity)}</span>
            </div>
            <p className="mt-1 text-base text-app-muted" data-price-source={l.source}>
              {l.source === "list"
                ? "From your price list."
                : `Your figure, not from your price list.${
                    l.listCents === null ? "" : ` Your price list says ${formatCents(l.listCents)}.`
                  }`}
            </p>
            <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-base text-app-muted">
              {l.discountCents > 0 && (
                <>
                  <dt>Its share of the discount</dt>
                  <dd className="tabular-nums">-{formatCents(l.discountCents)}</dd>
                </>
              )}
              <dt>{l.taxed ? "State tax, 6.625%" : "No tax on this line"}</dt>
              <dd className="tabular-nums">{formatCents(l.taxCents)}</dd>
              <dt className="font-bold">Line total</dt>
              <dd className="font-bold tabular-nums">{formatCents(l.totalCents)}</dd>
            </dl>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-1 border-t-2 border-app-text pt-3">
        <Row label="Subtotal" value={formatCents(sheet.subtotalCents)} />
        {sheet.discount && (
          <Row
            label={
              sheet.discount.kind === "percent"
                ? `Discount, ${sheet.discount.percent}% (the one you asked for)`
                : "Discount (the one you asked for)"
            }
            value={`-${formatCents(sheet.discountCents)}`}
          />
        )}
        <Row label="State tax" value={formatCents(sheet.taxCents)} />
        <Row label="Total" value={formatCents(sheet.totalCents)} strong />
      </div>

      <ul className="mt-4 list-disc space-y-1 pl-5 text-base text-app-muted">
        <li>No deposit is asked for.</li>
        <li>
          Good for {validDays} {validDays === 1 ? "day" : "days"} from the day it is sent.
        </li>
        {sheet.replacesNote && <li>Printed on it: “{sheet.replacesNote}”</li>}
        {sheet.newToWave && <li>{sheet.customer} gets added to Wave as a customer.</li>}
        <li>It is emailed with a link to this quote in Wave.</li>
      </ul>
    </section>
  );
}
