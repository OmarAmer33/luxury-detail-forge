import { ArrowLeft, Car, FileText, MessageCircle } from "lucide-react";
import type { CustomerDetails } from "@/lib/owner/customer";
import type { Message, ThreadResult } from "@/lib/owner/inbox";
import { formatCents } from "@/lib/owner/quotes";
import { formatAgo } from "@/lib/owner/time";
import { CallButton } from "./CallButton";
import { matchesSearch, type ListSearch as ListSearchState } from "@/lib/owner/search";
import { ListSearch, activeFilter, useListSearch, type SearchFilter } from "./ListSearch";

const dateTime = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));

export function CustomerView({
  customer,
  now,
  thread,
  threadStatus = "success",
  sourceNote,
  onBack,
  search: searchProp,
  onSearch,
}: {
  /** Search kept in the address by the route; without it the screen keeps its own. */
  search?: ListSearchState;
  onSearch?: (next: ListSearchState) => void;
  customer: CustomerDetails;
  now: number;
  thread?: ThreadResult | null;
  threadStatus?: "pending" | "error" | "success";
  sourceNote: string;
  onBack: () => void;
}) {
  const all = customer;
  const [search, setSearch] = useListSearch(searchProp, onSearch);
  const filters: SearchFilter[] = [
    { id: "jobs", label: "Jobs and requests", count: all.jobs.length + all.requests.length },
    { id: "quotes", label: "Quotes", count: all.inquiries.length + all.quotes.length },
  ];
  const filter = activeFilter(search, filters);
  const hit = (x: { service: string; vehicle?: string | null }) =>
    matchesSearch(search.q, { name: all.name, phone: all.phone, ...x });
  const found = {
    jobs: all.jobs.filter(hit),
    requests: all.requests.filter(hit),
    inquiries: all.inquiries.filter(hit),
    quotes: all.quotes.filter(hit),
  };
  const narrowed = search.q.trim() !== "" || filter !== null;
  const jobsShown = !filter || filter.id === "jobs";
  const quotesShown = !filter || filter.id === "quotes";
  // Only what is listed changes. The record's own counts in the header stay whole.
  const listed = {
    jobs: jobsShown ? found.jobs : [],
    requests: jobsShown ? found.requests : [],
    inquiries: quotesShown ? found.inquiries : [],
    quotes: quotesShown ? found.quotes : [],
  };
  const count = (x: typeof found) =>
    x.jobs.length + x.requests.length + x.inquiries.length + x.quotes.length;
  const conversation = customer.conversations[0] ?? null;
  const messages: Message[] = thread?.access === "ok" ? thread.messages : [];
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6">
      <header>
        <button
          type="button"
          onClick={onBack}
          className="flex min-h-12 items-center gap-2 text-base font-semibold text-section-dark-fg/70"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden /> Back
        </button>
        <h1 className="mt-2 text-3xl font-bold break-words">{customer.name}</h1>
        <p className="mt-2 text-base text-section-dark-fg/70">
          {customer.jobs.length} {customer.jobs.length === 1 ? "job" : "jobs"} ·{" "}
          {customer.requests.length} {customer.requests.length === 1 ? "request" : "requests"} ·{" "}
          {customer.inquiries.length + customer.quotes.length}{" "}
          {customer.inquiries.length + customer.quotes.length === 1 ? "quote" : "quotes"}
        </p>
        <p className="mt-2 text-sm font-semibold text-success">
          Read-only · nothing can be sent or changed here
        </p>
        <ListSearch
          screen="this customer"
          search={search}
          onChange={setSearch}
          filters={filters}
          shown={count(listed)}
          total={count(all)}
          elsewhere={count(found) - count(listed)}
          one="item"
          many="items"
        />
      </header>

      <section
        aria-labelledby="customer-contact"
        className="rounded-2xl border-2 border-border-dark p-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="customer-contact" className="text-xl font-bold">
              Contact
            </h2>
            <p className="mt-2 text-base break-words">{customer.phone ?? "No phone number"}</p>
            <p className="text-base break-words text-section-dark-fg/70">
              {customer.email ?? "No email on file"}
            </p>
          </div>
          <CallButton name={customer.name} phone={customer.phone} />
        </div>
      </section>

      <section aria-labelledby="customer-vehicles">
        <h2 id="customer-vehicles" className="flex items-center gap-2 text-xl font-bold">
          <Car className="h-5 w-5" aria-hidden /> Vehicles
        </h2>
        {customer.vehicles.length ? (
          <ul className="mt-3 space-y-2">
            {customer.vehicles.map((vehicle) => (
              <li key={vehicle} className="rounded-xl border border-border-dark p-3 text-base">
                {vehicle}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-base text-section-dark-fg/70">No vehicle given.</p>
        )}
      </section>

      {(!narrowed || listed.jobs.length + listed.requests.length > 0) && (
        <section aria-labelledby="customer-jobs">
          <h2 id="customer-jobs" className="text-xl font-bold">
            Jobs and requests
          </h2>
          <p className="mt-1 text-sm text-section-dark-fg/60">{sourceNote}</p>
          <ul className="mt-3 space-y-3">
            {listed.jobs.map((job) => (
              <li key={`job-${job.id}`} className="rounded-2xl border-2 border-border-dark p-4">
                <p className="text-sm font-bold text-success">Confirmed job</p>
                <p className="mt-1 text-lg font-bold">{job.service}</p>
                <p className="text-base">
                  {dateTime(job.startTime)} to {dateTime(job.endTime)}
                </p>
                <p className="text-sm text-section-dark-fg/70">
                  {job.vehicle ?? "Vehicle not given"}
                </p>
              </li>
            ))}
            {listed.requests.map((request) => (
              <li
                key={`request-${request.id}`}
                className="rounded-2xl border-2 border-dashed border-border-dark p-4"
              >
                <p className="text-sm font-bold text-section-dark-fg/70">Requested — not booked</p>
                <p className="mt-1 text-lg font-bold">{request.service}</p>
                <p className="text-base">{dateTime(request.startTime)}</p>
                <p className="text-sm text-section-dark-fg/70">
                  {request.vehicle ?? "Vehicle not given"}
                </p>
              </li>
            ))}
            {!customer.jobs.length && !customer.requests.length && (
              <li className="text-base text-section-dark-fg/70">
                No jobs or requests in the loaded period.
              </li>
            )}
          </ul>
        </section>
      )}

      {(!narrowed || listed.inquiries.length + listed.quotes.length > 0) && (
        <section aria-labelledby="customer-quotes">
          <h2 id="customer-quotes" className="flex items-center gap-2 text-xl font-bold">
            <FileText className="h-5 w-5" aria-hidden /> Quotes
          </h2>
          <ul className="mt-3 space-y-3">
            {listed.inquiries.map((inquiry) => (
              <li key={inquiry.id} className="rounded-2xl border-2 border-border-dark p-4">
                <p className="text-sm font-bold">Quote needed</p>
                <p className="mt-1 text-lg font-bold">{inquiry.service}</p>
                <p className="text-sm text-section-dark-fg/70">
                  Asked {formatAgo(inquiry.receivedAt, now)}
                </p>
              </li>
            ))}
            {listed.quotes.map((quote) => (
              <li key={quote.id} className="rounded-2xl border-2 border-border-dark p-4">
                <p className="text-sm font-bold">{quote.number}</p>
                <p className="mt-1 text-lg font-bold">{quote.service}</p>
                <p className="mt-1 text-xl font-bold tabular-nums">
                  {formatCents(quote.totalCents)}
                </p>
              </li>
            ))}
            {!customer.inquiries.length && !customer.quotes.length && (
              <li className="text-base text-section-dark-fg/70">
                No quotes loaded for this customer.
              </li>
            )}
          </ul>
        </section>
      )}

      <section aria-labelledby="customer-conversation">
        <h2 id="customer-conversation" className="flex items-center gap-2 text-xl font-bold">
          <MessageCircle className="h-5 w-5" aria-hidden /> Conversation
        </h2>
        {!conversation ? (
          <p className="mt-3 text-base text-section-dark-fg/70">
            No text conversation is loaded for this customer.
          </p>
        ) : threadStatus === "pending" ? (
          <p className="mt-3 text-base">Loading conversation…</p>
        ) : threadStatus === "error" || (thread && thread.access !== "ok") ? (
          <p className="mt-3 text-base text-section-dark-fg/70">
            This conversation couldn't be loaded.
          </p>
        ) : messages.length === 0 ? (
          <p className="mt-3 text-base text-section-dark-fg/70">
            No text messages in this conversation.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`max-w-[85%] rounded-2xl border border-border-dark px-4 py-2 ${message.direction === "outbound" ? "ml-auto bg-owner-field" : ""}`}
              >
                <p className="text-base whitespace-pre-wrap break-words">{message.body}</p>
                <p className="mt-1 text-xs text-section-dark-fg/60">
                  {message.direction !== "outbound"
                    ? ""
                    : message.automatic
                      ? "Automatic notice · "
                      : "You · "}
                  {formatAgo(message.at, now)}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
