import { CheckCircle2, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { formatCents } from "@/lib/owner/quotes";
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
        <p className="text-2xl font-bold tabular-nums">{formatCents(figure.cents)}</p>
        <p className="text-base text-section-dark-fg/70">{plural(figure.count, one, many)}</p>
      </>
    );
  if (figure.kind === "count")
    return (
      <>
        <p className="text-2xl font-bold">{plural(figure.count, one, many)}</p>
        <p className="text-base text-section-dark-fg/70">{figure.note}</p>
      </>
    );
  return (
    <>
      {figure.count !== undefined && (
        <p className="text-xl font-bold">{plural(figure.count, one, many)}</p>
      )}
      <p className="mt-1 text-base font-semibold text-section-dark-fg/70">{figure.reason}</p>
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
      className="grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border-2 border-border-dark p-4 text-left"
    >
      <span className="min-w-0">
        <span className="block text-lg font-bold">{BUCKET_LABELS[bucket]}</span>
        {figure.kind === "ok" ? (
          <span className="block text-base">
            <span className="text-2xl font-bold tabular-nums">{formatCents(figure.cents)}</span> ·{" "}
            {plural(figure.count, "quote", "quotes")}
          </span>
        ) : figure.kind === "count" ? (
          <span className="block text-base">
            <span className="text-2xl font-bold tabular-nums">{figure.count}</span>{" "}
            {figure.count === 1 ? "quote" : "quotes"}
          </span>
        ) : (
          <span className="block text-base font-semibold text-section-dark-fg/70">
            {figure.reason}
          </span>
        )}
      </span>
      <ChevronDown className="h-6 w-6 shrink-0" aria-hidden />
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
      <h1 className="text-3xl font-bold">Money</h1>
      {started ? (
        <p className="text-base text-section-dark-fg/70">
          <strong className="text-section-dark-fg">
            {SINCE_START}: {started}
          </strong>
          {summary.sinceStart ? "" : ` · showing the last 7 days, since ${since}`}
        </p>
      ) : (
        <p className="text-base text-section-dark-fg/70">
          Nothing counted yet. This screen starts counting the day the shop starts using this app.
        </p>
      )}

      <section
        className={`mt-4 rounded-2xl border-2 p-5 ${cameIn ? "border-success bg-success/5" : "border-border-dark"}`}
        aria-labelledby="collected-heading"
      >
        <div className={`flex items-center gap-2 ${cameIn ? "text-success" : ""}`}>
          <CheckCircle2 className="h-5 w-5" aria-hidden />
          <h2 id="collected-heading" className="text-sm font-bold tracking-wide uppercase">
            Collected
          </h2>
        </div>
        {summary.collected.kind === "ok" ? (
          <>
            <p
              className={`mt-2 text-4xl font-bold break-words tabular-nums ${cameIn ? "text-success" : ""}`}
            >
              {formatCents(summary.collected.cents)}
            </p>
            <p className="text-base text-section-dark-fg/70">
              {plural(summary.collected.count, "payment", "payments")} recorded in Wave {span}
            </p>
            {summary.collectedBefore.kind === "ok" && (
              <p className="mt-2 text-base text-section-dark-fg/70">
                The 7 days before:{" "}
                <strong className="tabular-nums text-section-dark-fg">
                  {formatCents(summary.collectedBefore.cents)}
                </strong>{" "}
                · {plural(summary.collectedBefore.count, "payment", "payments")}
              </p>
            )}
          </>
        ) : (
          <p className="mt-2 text-lg font-semibold text-section-dark-fg/70">
            {summary.collected.kind === "missing" ? summary.collected.reason : null}
          </p>
        )}
      </section>

      <section
        className="mt-5 rounded-xl border border-border-dark p-3 text-base"
        aria-label={`Quoted ${span}`}
      >
        <span className="text-section-dark-fg/70">Quoted {span} · </span>
        {summary.quoted.kind === "ok" ? (
          <span>
            <strong className="tabular-nums">{formatCents(summary.quoted.cents)}</strong> ·{" "}
            {plural(summary.quoted.count, "quote", "quotes")}
          </span>
        ) : (
          <span className="font-semibold text-section-dark-fg/70">
            {summary.quoted.kind === "missing" ? summary.quoted.reason : null}
          </span>
        )}
      </section>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <section className="rounded-2xl border-2 border-border-dark p-4">
          <h2 className="text-sm font-bold tracking-wide text-section-dark-fg/70 uppercase">
            Booked
          </h2>
          <div className="mt-2">
            <FigureLine figure={summary.booked} one="job" many="jobs" />
          </div>
        </section>
        <section className="rounded-2xl border-2 border-border-dark p-4">
          <h2 className="text-sm font-bold tracking-wide text-section-dark-fg/70 uppercase">
            Accepted
          </h2>
          <div className="mt-2">
            <FigureLine figure={summary.accepted} one="quote" many="quotes" />
          </div>
        </section>
      </div>

      <h2 className="mt-8 text-xl font-bold">Quotes still out</h2>
      <p className="mt-1 text-sm text-section-dark-fg/60">
        Customers holding a price right now, whenever it was sent. This is not money owed to you.
      </p>
      <ul className="mt-3 space-y-3">
        {summary.buckets.map(({ bucket, figure }) => (
          <li key={bucket}>
            <BucketButton bucket={bucket} figure={figure} onClick={() => onBucket(bucket)} />
          </li>
        ))}
      </ul>

      {children}

      {summary.notes.length === 0 && (
        <p className="mt-8 text-base text-section-dark-fg/80">{BEFORE_START_NOTE}</p>
      )}
      {summary.notes.length > 0 && (
        <section className="mt-8" aria-labelledby="money-limits">
          <h2 id="money-limits" className="text-xl font-bold">
            What these numbers leave out
          </h2>
          <ul className="mt-2 space-y-2 text-base text-section-dark-fg/80">
            {summary.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
