import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { MoneyView } from "@/components/owner/MoneyView";
import { moneySummary } from "@/lib/owner/money";
import { ownerWaveBooks } from "@/lib/owner/wave.functions";
import { appStartQuery } from "@/lib/owner/app-start";
import { ownerBookedCount } from "@/lib/owner/requests.functions";

export const Route = createFileRoute("/app/money")({
  component: MoneyPage,
});

function MoneyPage() {
  const navigate = useNavigate();
  const loadBooks = useServerFn(ownerWaveBooks);
  // Read from Wave; nothing is written. Shares its read with the Quotes screen.
  const books = useQuery({ queryKey: ["owner", "wave-books"], queryFn: () => loadBooks() });
  // The day he started using the app: nothing before it is counted.
  const start = useQuery(appStartQuery);
  // Jobs in the diary over the same window as the figures, counted from the CRM.
  const loadBooked = useServerFn(ownerBookedCount);
  const jobs = useQuery({ queryKey: ["owner", "booked-count"], queryFn: () => loadBooked() });
  if (start.status === "error")
    return (
      <p className="mt-10 text-center text-lg">Couldn't load Money. Pull down to try again.</p>
    );
  if (books.status === "pending" || start.status === "pending" || jobs.status === "pending")
    return <p className="mt-10 text-center text-lg">Loading…</p>;
  const wave = books.data;
  // A job count that couldn't be read says why; it is never shown as 0.
  const booked = jobs.data?.ok
    ? { bookedCount: jobs.data.count }
    : { bookedCount: null, ...(jobs.data ? { bookedReason: jobs.data.reason } : {}) };
  const summary = moneySummary(
    wave?.ok
      ? {
          wave: { quotes: wave.quotes, payments: wave.payments, notes: wave.moneyNotes },
          ...booked,
          startedAt: start.data,
        }
      : {
          wave: null,
          waveReason: wave?.reason ?? "Couldn't read Wave just now",
          ...booked,
          startedAt: start.data,
        },
    Date.now(),
  );
  return (
    <MoneyView
      summary={summary}
      onBucket={(bucket) => navigate({ to: "/app/quotes", search: { bucket }, resetScroll: false })}
    />
  );
}
