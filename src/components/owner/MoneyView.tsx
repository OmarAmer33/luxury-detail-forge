import type { ReactNode } from "react";
import { formatCents } from "@/lib/owner/quotes";
import { Headline } from "./OwnerShell";
import {
  BEFORE_START_NOTE,
  BUCKET_LABELS,
  SINCE_START,
  windowWords,
  type Bucket,
  type Figure,
  type BucketFigure,
  type MoneyFigure,
  type MoneySummary,
} from "@/lib/owner/money";

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function FigureLine({ figure, one, many }: { figure: Figure; one: string; many: string }) {
  if (figure.kind === "ok")
    return (
      <>
        <p className="font-lead text-2xl font-extrabold tabular-nums">
          {formatCents(figure.cents)}
        </p>
        <p className="text-base text-app-muted">{plural(figure.count, one, many)}</p>
      </>
    );
  if (figure.kind === "count")
    return (
      <>
        <p className="text-2xl font-bold">{plural(figure.count, one, many)}</p>
        <p className="text-base text-app-muted">{figure.note}</p>
      </>
    );
  return (
    <>
      {figure.count !== undefined && (
        <p className="text-xl font-bold">{plural(figure.count, one, many)}</p>
      )}
      <p className="mt-1 text-base font-semibold text-app-muted">{figure.reason}</p>
    </>
  );
}

function BucketButton({
  bucket,
  figure,
  onClick,
}: {
  bucket: Bucket;
  figure: BucketFigure;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Show quotes: ${BUCKET_LABELS[bucket]}`}
      onClick={onClick}
      className="flex min-h-24 w-full min-w-0 flex-col justify-between gap-2 rounded-2xl border-2 border-app-line bg-app-surface p-4 text-left"
    >
      <span className="block text-xs font-semibold tracking-wide text-app-muted uppercase">
        {BUCKET_LABELS[bucket]}
      </span>
      {figure.kind === "ok" ? (
        <span className="block min-w-0">
          <span className="block font-lead text-2xl font-extrabold break-words tabular-nums">
            {formatCents(figure.cents)}
          </span>
          <span className="block text-xs text-app-muted">
            {plural(figure.count, "quote", "quotes")}
          </span>
        </span>
      ) : figure.kind === "count" ? (
        <span className="block min-w-0">
          <span className="block font-lead text-2xl font-extrabold tabular-nums">
            {figure.count}
          </span>
          <span className="block text-xs text-app-muted">
            {figure.count === 1 ? "quote" : "quotes"}
          </span>
        </span>
      ) : (
        <span className="block text-sm font-semibold text-app-muted">{figure.reason}</span>
      )}
    </button>
  );
}

export function MoneyView({
  summary,
  onBucket,
  children,
}: {
  /** The quotes he has sent, listed under the figures that count them. */
  children?: ReactNode;
  summary: MoneySummary;
  onBucket: (b: Bucket) => void;
}) {
  const day = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", {
      timeZone: "UTC",
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  };
  const since = day(summary.windowStart);
  const started = summary.startedOn ? day(summary.startedOn) : null;
  // Under seven days in, the window is "since you started", never "last 7 days".
  const span = windowWords(summary.sinceStart);
  // Green is for good news: a zero is shown plainly, not celebrated.
  const cameIn = summary.collected.kind === "ok" && summary.collected.cents > 0;
  return (
    <div className="mx-auto max-w-xl">
      {/* The figure itself is the headline. With no figure, one plain line and the reason. */}
      <section aria-labelledby="collected-heading">
        {summary.collected.kind === "ok" ? (
          <>
            <Headline
              first={formatCents(summary.collected.cents)}
              second="collected."
              className={cameIn ? "text-app-green" : ""}
              attrs={{ id: "collected-heading" }}
            />
            <p className="mt-3 text-base text-app-muted">
              {plural(summary.collected.count, "payment", "payments")} recorded in Wave {span}
            </p>
            {summary.collectedBefore.kind === "ok" && (
              <p className="text-base text-app-muted">
                The 7 days before:{" "}
                <strong className="font-lead text-app-text tabular-nums">
                  {formatCents(summary.collectedBefore.cents)}
                </strong>{" "}
                · {plural(summary.collectedBefore.count, "payment", "payments")}
              </p>
            )}
          </>
        ) : (
          <>
            <Headline first="Money" attrs={{ id: "collected-heading" }} />
            <p className="mt-3 text-lg font-semibold text-app-muted">
              <span className="text-app-text">Collected: </span>
              {summary.collected.kind === "missing" ? summary.collected.reason : null}
            </p>
          </>
        )}
      </section>
      {started ? (
        <p className="mt-2 text-sm text-app-muted">
          <strong className="text-app-text">
            {SINCE_START}: {started}
          </strong>
          {summary.sinceStart ? "" : ` · showing the last 7 days, since ${since}`}
        </p>
      ) : (
        <p className="mt-2 text-sm text-app-muted">
          Nothing counted yet. This screen starts counting the day the shop starts using this app.
        </p>
      )}

      {/* The two that matter next: what is out with customers, and what to chase. */}
      <h2 className="mt-6 text-xl font-bold">Quotes still out</h2>
      <ul className="mt-3 grid grid-cols-2 gap-3">
        {summary.buckets.map(({ bucket, figure }) => (
          <li key={bucket} className="flex min-w-0">
            <BucketButton bucket={bucket} figure={figure} onClick={() => onBucket(bucket)} />
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-app-muted">
        Customers holding a price right now, whenever it was sent. This is not money owed to you.
      </p>

      <section
        className="mt-5 rounded-xl border border-app-line p-3 text-base"
        aria-label={`Quoted ${span}`}
      >
        <span className="text-app-muted">Quoted {span} · </span>
        {summary.quoted.kind === "ok" ? (
          <span>
            <strong className="font-lead tabular-nums">{formatCents(summary.quoted.cents)}</strong>{" "}
            · {plural(summary.quoted.count, "quote", "quotes")}
          </span>
        ) : (
          <span className="font-semibold text-app-muted">
            {summary.quoted.kind === "missing" ? summary.quoted.reason : null}
          </span>
        )}
      </section>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <section className="min-w-0 rounded-2xl border-2 border-app-line p-4">
          <h2 className="text-sm font-bold tracking-wide text-app-muted uppercase">Booked</h2>
          <div className="mt-2">
            <FigureLine figure={summary.booked} one="job" many="jobs" />
          </div>
        </section>
        <section className="min-w-0 rounded-2xl border-2 border-app-line p-4">
          <h2 className="text-sm font-bold tracking-wide text-app-muted uppercase">Accepted</h2>
          <div className="mt-2">
            <FigureLine figure={summary.accepted} one="quote" many="quotes" />
          </div>
        </section>
      </div>

      {children}

      {summary.notes.length === 0 && (
        <p className="mt-8 text-base text-app-muted">{BEFORE_START_NOTE}</p>
      )}
      {summary.notes.length > 0 && (
        <section className="mt-8" aria-labelledby="money-limits">
          <h2 id="money-limits" className="text-xl font-bold">
            What these numbers leave out
          </h2>
          <ul className="mt-2 space-y-2 text-base text-app-muted">
            {summary.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
