import { ChevronRight } from "lucide-react";
import { formatCents } from "@/lib/owner/quotes";
import { BUCKET_LABELS, type Bucket, type Figure, type MoneySummary } from "@/lib/owner/money";

const heading = "mt-8 text-sm font-bold tracking-wide text-section-dark-fg/70 uppercase";

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function Tile({ label, figure, one, many }: { label: string; figure: Figure; one: string; many: string }) {
  return (
    <div className="min-w-0 rounded-2xl border-2 border-border-dark p-4">
      <p className="text-sm font-bold tracking-wide text-section-dark-fg/70 uppercase">{label}</p>
      {figure.kind === "ok" ? (
        <>
          <p className="mt-1 text-[clamp(1.25rem,6.2vw,1.875rem)] font-bold whitespace-nowrap tabular-nums">
            {formatCents(figure.cents)}
          </p>
          <p className="text-base font-semibold">{plural(figure.count, one, many)}</p>
        </>
      ) : figure.kind === "count" ? (
        <>
          <p className="mt-1 text-[clamp(1.25rem,6.2vw,1.875rem)] font-bold whitespace-nowrap tabular-nums">
            {plural(figure.count, one, many)}
          </p>
          <p className="text-base text-section-dark-fg/70">{figure.note}</p>
        </>
      ) : (
        <>
          {figure.count !== undefined && (
            <p className="mt-1 text-3xl font-bold">{plural(figure.count, one, many)}</p>
          )}
          <p className="mt-1 text-base font-semibold text-star-gold">{figure.reason}</p>
        </>
      )}
    </div>
  );
}

export function MoneyView({
  summary,
  onBucket,
}: {
  summary: MoneySummary;
  onBucket: (b: Bucket) => void;
}) {
  const [y, m, d] = summary.weekStart.split("-").map(Number);
  const since = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-3xl font-bold">Money</h1>
      <p className="text-base text-section-dark-fg/70">This week, since {since}</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Tile label="Booked" figure={summary.booked} one="job" many="jobs" />
        <Tile label="Quoted" figure={summary.quoted} one="quote" many="quotes" />
        <Tile label="Accepted" figure={summary.accepted} one="quote" many="quotes" />
        <Tile label="Collected" figure={summary.collected} one="payment" many="payments" />
      </div>

      <h2 className={heading}>Where your money is</h2>
      <ul className="mt-3 space-y-3">
        {summary.buckets.map(({ bucket, figure }) => (
          <li key={bucket}>
            <button
              type="button"
              onClick={() => onBucket(bucket)}
              className="grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border-2 border-border-dark p-4 text-left"
            >
              <span className="min-w-0">
                <span className="block text-lg font-bold">{BUCKET_LABELS[bucket]}</span>
                {figure.kind === "ok" ? (
                  <span className="block text-base">
                    <span className="text-2xl font-bold tabular-nums">
                      {formatCents(figure.cents)}
                    </span>{" "}
                    · {plural(figure.count, "quote", "quotes")}
                  </span>
                ) : (
                  <span className="block text-base font-semibold text-star-gold">
                    {figure.reason}
                  </span>
                )}
              </span>
              <ChevronRight className="h-6 w-6 shrink-0" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
