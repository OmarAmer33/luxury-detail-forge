import { CheckCircle2, ChevronRight } from "lucide-react";
import { formatCents } from "@/lib/owner/quotes";
import {
  BUCKET_LABELS,
  type Bucket,
  type Figure,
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
  figure: MoneyFigure;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Show quotes: ${BUCKET_LABELS[bucket]}`}
      onClick={onClick}
      className={`grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border-2 p-4 text-left ${bucket === "accepted" ? "border-success bg-success/5" : "border-border-dark"}`}
    >
      <span className="min-w-0">
        <span className={`block text-lg font-bold ${bucket === "accepted" ? "text-success" : ""}`}>
          {BUCKET_LABELS[bucket]}
        </span>
        {figure.kind === "ok" ? (
          <span className="block text-base">
            <span className="text-2xl font-bold tabular-nums">{formatCents(figure.cents)}</span> ·{" "}
            {plural(figure.count, "quote", "quotes")}
          </span>
        ) : (
          <span className="block text-base font-semibold text-section-dark-fg/70">
            {figure.reason}
          </span>
        )}
      </span>
      <ChevronRight className="h-6 w-6 shrink-0" aria-hidden />
    </button>
  );
}

export function MoneyView({
  summary,
  onBucket,
}: {
  summary: MoneySummary;
  onBucket: (b: Bucket) => void;
}) {
  const [y, m, d] = summary.windowStart.split("-").map(Number);
  const since = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  // Green is for good news: a zero is shown plainly, not celebrated.
  const cameIn = summary.collected.kind === "ok" && summary.collected.cents > 0;
  const acceptedBucket = summary.buckets.find((b) => b.bucket === "accepted");
  const remaining = summary.buckets.filter((b) => b.bucket !== "accepted");
  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-3xl font-bold">Money</h1>
      <p className="text-base text-section-dark-fg/70">Last 7 days, since {since}</p>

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
              {plural(summary.collected.count, "payment", "payments")} received in the last 7 days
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

      {acceptedBucket && (
        <section className="mt-3" aria-label="Next money action">
          <BucketButton
            bucket="accepted"
            figure={acceptedBucket.figure}
            onClick={() => onBucket("accepted")}
          />
          <p className="mt-1 text-sm text-section-dark-fg/60">
            Invoice these next · all accepted, not limited to the last 7 days
          </p>
        </section>
      )}

      <section
        className="mt-5 rounded-xl border border-border-dark p-3 text-base"
        aria-label="Quoted in the last 7 days"
      >
        <span className="text-section-dark-fg/70">Quoted, last 7 days · </span>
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

      <h2 className="mt-8 text-xl font-bold">Where your money is</h2>
      <p className="mt-1 text-sm text-section-dark-fg/60">
        Every quote still out or expired · not limited to the last 7 days
      </p>
      <ul className="mt-3 space-y-3">
        {remaining.map(({ bucket, figure }) => (
          <li key={bucket}>
            <BucketButton bucket={bucket} figure={figure} onClick={() => onBucket(bucket)} />
          </li>
        ))}
      </ul>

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
