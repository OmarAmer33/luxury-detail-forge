import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CustomerView } from "@/components/owner/CustomerView";
import { buildCustomer } from "@/lib/owner/customer";
import { ownerPageHead } from "@/lib/owner/head";
import { ownerListConversations, ownerThread } from "@/lib/owner/inbox.functions";
import { requestToInquiry } from "@/lib/owner/quotes";
import { ownerCalendar, ownerListRequests, ownerToday } from "@/lib/owner/requests.functions";
import { nyWall } from "@/lib/owner/time";
import { useOnline } from "@/lib/owner/use-online";
import { ownerWaveBooks } from "@/lib/owner/wave.functions";

import {
  listSearchParams,
  readListSearch,
  toListSearch,
  type ListSearch,
} from "@/lib/owner/search";

export const Route = createFileRoute("/app/customers/$customerId")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { name?: string; q?: string; show?: string } => ({
    ...(typeof search["name"] === "string" ? { name: search["name"] } : {}),
    ...readListSearch(search),
  }),
  head: () =>
    ownerPageHead(
      "Customer — Top Elite Auto Shop",
      "A read-only customer record with loaded jobs, requests, quotes, vehicles and text conversation.",
    ),
  component: CustomerPage,
});

function CustomerPage() {
  const { customerId } = Route.useParams();
  const { name, ...found } = Route.useSearch();
  const navigate = useNavigate();
  const online = useOnline();
  const todayFn = useServerFn(ownerToday);
  const calendarFn = useServerFn(ownerCalendar);
  const requestsFn = useServerFn(ownerListRequests);
  const inboxFn = useServerFn(ownerListConversations);
  const threadFn = useServerFn(ownerThread);
  const date = nyWall(Date.now()).date;
  const today = useQuery({ queryKey: ["owner", "today"], queryFn: () => todayFn() });
  const calendar = useQuery({
    queryKey: ["owner", "calendar", date],
    queryFn: () => calendarFn({ data: { date } }),
  });
  const requests = useQuery({ queryKey: ["owner", "requests"], queryFn: () => requestsFn() });
  const inbox = useQuery({ queryKey: ["owner", "inbox"], queryFn: () => inboxFn() });
  // His quotes in Wave, read only. A Wave problem never hides the rest of the record.
  const booksFn = useServerFn(ownerWaveBooks);
  const books = useQuery({ queryKey: ["owner", "wave-books"], queryFn: () => booksFn() });
  const customer = buildCustomer(
    customerId,
    {
      jobs: [...(today.data?.today ?? []), ...(calendar.data?.jobs ?? [])],
      requests: [...(requests.data ?? []), ...(calendar.data?.requests ?? [])],
      inquiries: (requests.data ?? []).map(requestToInquiry),
      quotes: books.data?.ok ? books.data.quotes : [],
      conversations: inbox.data?.access === "ok" ? inbox.data.conversations : [],
    },
    name,
  );
  const conversationId = customer?.conversations[0]?.id;
  const thread = useQuery({
    queryKey: ["owner", "thread", conversationId],
    queryFn: () => threadFn({ data: { id: conversationId ?? "" } }),
    enabled: online && !!conversationId,
  });

  if (
    today.status === "pending" ||
    calendar.status === "pending" ||
    requests.status === "pending" ||
    inbox.status === "pending"
  )
    return <p className="mt-10 text-center text-lg">Loading customer…</p>;
  if (
    today.status === "error" ||
    calendar.status === "error" ||
    requests.status === "error" ||
    inbox.status === "error"
  )
    return (
      <p role="alert" className="mt-10 text-center text-lg">
        Couldn't load this customer. Go back and try again.
      </p>
    );
  if (!customer)
    return (
      <div className="mx-auto max-w-xl">
        <h1 className="text-3xl font-bold">Customer not found</h1>
        <p className="mt-3 text-lg text-section-dark-fg/70">
          No loaded job, request, quote or conversation matches this customer.
        </p>
      </div>
    );
  const back = () => {
    if (window.history.length > 1) window.history.back();
    else void navigate({ to: "/app" });
  };
  return (
    <CustomerView
      search={toListSearch(found)}
      onSearch={(next: ListSearch) =>
        navigate({
          to: "/app/customers/$customerId",
          params: { customerId },
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, ...listSearchParams(next) }),
        })
      }
      customer={customer}
      now={Date.now()}
      thread={thread.data ?? null}
      threadStatus={thread.status}
      sourceNote={`Jobs and requests from Today and this week. ${
        books.status === "pending"
          ? "Still reading quotes from Wave."
          : books.data?.ok
            ? "Quotes are the ones in Wave under this phone number or email."
            : `${books.data?.reason ?? "Couldn't read Wave just now"}, so quotes aren't shown.`
      }`}
      onBack={back}
    />
  );
}
