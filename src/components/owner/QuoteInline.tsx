import type { ReactNode } from "react";
import { formatCents } from "@/lib/owner/quotes";
import type { QuotePreview, QuestionState } from "@/lib/owner/quote-preview";

/** Short, because it sits inside the conversation. The full page says the rest. */
const STATE_WORDS: Record<QuestionState, string> = {
  open: "Not sent yet. Nothing is in Wave.",
  lapsed: "This question has lapsed. A yes now does nothing: ask again to send it.",
  yes: "You said yes to this one.",
  no: "You said no. Nothing was sent.",
  closed: "Dropped before you answered. Nothing was sent.",
};

/** How the link to the full preview is drawn, wherever it is built. */
export const QUOTE_LINK_CLASS =
  "flex min-h-12 items-center justify-center rounded-xl border-2 border-app-text px-4 text-base font-bold";

/**
 * A quote he has been asked about, shown where he is reading: every line, the
 * discount, the tax and the total, from the same record the full preview reads.
 * Read-only. The yes and the no stay in the conversation.
 */
export function QuoteInline({
  open,
  preview,
  status,
}: {
  /** The link to the full preview. Passed in, so this card draws without a router. */
  open: ReactNode;
  preview: QuotePreview | null;
  status: "pending" | "error" | "success";
}) {
  if (status !== "success" || !preview?.found)
    return (
      <div data-quote-inline="none" className="my-2 flex flex-col gap-2 whitespace-normal">
        {status === "pending" && <p className="text-sm text-app-muted">Loading the quote…</p>}
        {status === "error" && (
          <p className="text-sm text-app-muted">
            Couldn't show the quote here. Open it to look it over.
          </p>
        )}
        {open}
      </div>
    );
  return (
    <div data-quote-inline={preview.state} className="my-2 flex flex-col gap-2 whitespace-normal">
      {preview.sheets.map((sheet, i) => (
        <section
          key={i}
          aria-label={`Quote for ${sheet.customer}`}
          className="rounded-xl border border-app-line bg-app-bg p-3"
        >
          <p className="truncate font-lead text-base font-bold">{sheet.customer}</p>
          <p className="truncate text-xs text-app-muted">{sheet.email}</p>
          <ul className="mt-2 border-t border-app-line">
            {sheet.lines.map((l, n) => (
              <li
                key={n}
                data-quote-inline-line
                className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 border-b border-app-line py-2"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold break-words">
                    {l.name}
                    {l.quantity > 1 ? ` × ${l.quantity}` : ""}
                  </span>
                  <span className="block text-xs text-app-muted">
                    {l.source === "list"
                      ? "From your price list"
                      : "Your figure, not from your price list"}
                  </span>
                </span>
                <span className="font-lead text-sm font-bold tabular-nums">
                  {formatCents(l.unitCents * l.quantity)}
                </span>
              </li>
            ))}
          </ul>
          <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
            {sheet.discount && (
              <>
                <dt className="text-app-muted">
                  Discount
                  {sheet.discount.kind === "percent" ? `, ${sheet.discount.percent}%` : ""}
                </dt>
                <dd className="text-right font-lead font-bold tabular-nums">
                  -{formatCents(sheet.discountCents)}
                </dd>
              </>
            )}
            <dt className="text-app-muted">State tax</dt>
            <dd className="text-right font-lead font-bold tabular-nums">
              {formatCents(sheet.taxCents)}
            </dd>
            <dt className="font-lead text-base font-extrabold">Total</dt>
            <dd
              data-quote-inline-total
              className="text-right font-lead text-base font-extrabold tabular-nums"
            >
              {formatCents(sheet.totalCents)}
            </dd>
          </dl>
        </section>
      ))}
      <p className="text-xs text-app-muted">{STATE_WORDS[preview.state]}</p>
      {open}
    </div>
  );
}
