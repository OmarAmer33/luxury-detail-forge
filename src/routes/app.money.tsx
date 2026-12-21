import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PullToRefresh } from "@/components/owner/PullToRefresh";
import { useOnline } from "@/lib/owner/use-online";
import { MoneyView } from "@/components/owner/MoneyView";
import { QuotesOutView } from "@/components/owner/QuotesOutView";
import { moneySummary } from "@/lib/owner/money";
import { ownerWaveBooks } from "@/lib/owner/wave.functions";
import { appStartQuery } from "@/lib/owner/app-start";
import { ownerBookedCount, ownerListRequests } from "@/lib/owner/requests.functions";
import { withVehiclesOnFile, type CustomerRef } from "@/lib/owner/customer";
import {
  listSearchParams,
  readListSearch,
  toListSearch,
  type ListSearch,
} from "@/lib/owner/search";

const WAVE_DOWN = "Couldn't read Wave just now";

export const Route = createFileRoute("/app/money")({
  validateSearch: (s: Record<string, unknown>): { q?: string; show?: string } => readListSearch(s),
  component: MoneyPage,
});

/** Its failed states say "pull down": the pull has to be here for that to be true. */
function MoneyPage() {
  const client = useQueryClient();
  const online = useOnline();
  return (
    <PullToRefresh
      onRefresh={() => (online ? client.invalidateQueries({ queryKey: ["owner"] }) : undefined)}
    >
      <MoneyBody />
    </PullToRefresh>
  );
}

function MoneyBody() {
  const navigate = useNavigate();
  const found = Route.useSearch();
  const loadBooks = useServerFn(ownerWaveBooks);
  // Read from Wave; nothing is written. Shares its read with Today.
  const books = useQuery({ queryKey: ["owner", "wave-books"], queryFn: () => loadBooks() });
  // The day he started using the app: nothing before it is counted.
  const start = useQuery(appStartQuery);
  // Jobs in the diary over the same window as the figures, counted from the CRM.
  const loadBooked = useServerFn(ownerBookedCount);
  const jobs = useQuery({ queryKey: ["owner", "booked-count"], queryFn: () => loadBooked() });
  // Wave holds no car; show the one on the same customer's request when there is one.
  const listRequests = useServerFn(ownerListRequests);
  const requests = useQuery({ queryKey: ["owner", "requests"], queryFn: () => listRequests() });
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
          waveReason: wave?.reason ?? WAVE_DOWN,
          ...booked,
          startedAt: start.data,
        },
    Date.now(),
  );
  const setSearch = (next: ListSearch) =>
    navigate({
      to: "/app/money",
      replace: true,
      resetScroll: false,
      search: (previous) => ({ ...previous, ...listSearchParams(next) }),
    });
  return (
    <MoneyView
      summary={summary}
      // The figure and its quotes are on one screen: tapping it shows just those, below.
      onBucket={(bucket) => {
        void setSearch({ q: found.q ?? "", show: bucket });
        requestAnimationFrame(() =>
          document.getElementById("money-quotes")?.scrollIntoView({ block: "start" }),
        );
      }}
    >
      <QuotesOutView
        quotes={wave?.ok ? withVehiclesOnFile(wave.quotes, requests.data ?? []) : []}
        notes={wave?.ok ? wave.quoteNotes : []}
        emptyNote={
          wave?.ok
            ? "No quotes in Wave yet."
            : `${wave?.reason ?? WAVE_DOWN}, so your sent quotes can't be shown. Pull down to try again.`
        }
        startedAt={start.data ?? null}
        now={Date.now()}
        search={toListSearch(found)}
        onSearch={setSearch}
        onOpenCustomer={(customer: CustomerRef) =>
          navigate({
            to: "/app/customers/$customerId",
            params: { customerId: customer.key },
            search: { name: customer.name },
            resetScroll: false,
          })
        }
      />
    </MoneyView>
  );
}
