import { ArrowLeft, Car, FileText, MessageCircle } from "lucide-react";
import type { CustomerDetails } from "@/lib/owner/customer";
import type { Message, ThreadResult } from "@/lib/owner/inbox";
import { formatCents } from "@/lib/owner/quotes";
import { formatAgo } from "@/lib/owner/time";
import { CallButton } from "./CallButton";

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
}: {
  customer: CustomerDetails;
  now: number;
  thread?: ThreadResult | null;
  threadStatus?: "pending" | "error" | "success";
  sourceNote: string;
  onBack: () => void;
}) {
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

      <section aria-labelledby="customer-jobs">
        <h2 id="customer-jobs" className="text-xl font-bold">
          Jobs and requests
        </h2>
        <p className="mt-1 text-sm text-section-dark-fg/60">{sourceNote}</p>
        <ul className="mt-3 space-y-3">
          {customer.jobs.map((job) => (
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
          {customer.requests.map((request) => (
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

      <section aria-labelledby="customer-quotes">
        <h2 id="customer-quotes" className="flex items-center gap-2 text-xl font-bold">
          <FileText className="h-5 w-5" aria-hidden /> Quotes
        </h2>
        <ul className="mt-3 space-y-3">
          {customer.inquiries.map((inquiry) => (
            <li key={inquiry.id} className="rounded-2xl border-2 border-border-dark p-4">
              <p className="text-sm font-bold">Quote needed</p>
              <p className="mt-1 text-lg font-bold">{inquiry.service}</p>
              <p className="text-sm text-section-dark-fg/70">
                Asked {formatAgo(inquiry.receivedAt, now)}
              </p>
            </li>
          ))}
          {customer.quotes.map((quote) => (
            <li key={quote.id} className="rounded-2xl border-2 border-border-dark p-4">
              <p className="text-sm font-bold">{quote.number}</p>
              <p className="mt-1 text-lg font-bold">{quote.service}</p>
              <p className="mt-1 text-xl font-bold tabular-nums">{formatCents(quote.totalCents)}</p>
            </li>
          ))}
          {!customer.inquiries.length && !customer.quotes.length && (
            <li className="text-base text-section-dark-fg/70">
              No quotes loaded for this customer.
            </li>
          )}
        </ul>
      </section>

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
        ) : threadStatus === "error" || thread?.access === "denied" ? (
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
                  {message.direction === "outbound" ? "You · " : ""}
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
