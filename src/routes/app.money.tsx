import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { MoneyView } from "@/components/owner/MoneyView";
import { moneySummary } from "@/lib/owner/money";
import { ownerWaveBooks } from "@/lib/owner/wave.functions";
import { appStartQuery } from "@/lib/owner/app-start";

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
  if (start.status === "error")
    return (
      <p className="mt-10 text-center text-lg">Couldn't load Money. Pull down to try again.</p>
    );
  if (books.status === "pending" || start.status === "pending")
    return <p className="mt-10 text-center text-lg">Loading…</p>;
  const wave = books.data;
  // The job count comes from the CRM, not Wave, and isn't wired to this screen
  // yet, so it says so instead of showing 0.
  const summary = moneySummary(
    wave?.ok
      ? {
          wave: { quotes: wave.quotes, payments: wave.payments, notes: wave.moneyNotes },
          bookedCount: null,
          startedAt: start.data,
        }
      : {
          wave: null,
          waveReason: wave?.reason ?? "Couldn't read Wave just now",
          bookedCount: null,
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
