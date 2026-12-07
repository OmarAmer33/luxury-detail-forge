import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { MoneyView } from "@/components/owner/MoneyView";
import { moneySummary } from "@/lib/owner/money";

export const Route = createFileRoute("/app/money")({
  component: MoneyPage,
});

function MoneyPage() {
  const navigate = useNavigate();
  // Wave isn't linked and this week's job count isn't wired to the diary yet, so
  // every figure says what is missing instead of showing $0. Wire Wave data in here once the link exists.
  const summary = moneySummary({ wave: null, bookedCount: null }, Date.now());
  return (
    <MoneyView
      summary={summary}
      onBucket={(bucket) => navigate({ to: "/app/quotes", search: { bucket }, resetScroll: false })}
    />
  );
}
