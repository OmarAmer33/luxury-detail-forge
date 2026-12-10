import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  FileText,
  MessageCircle,
  Smartphone,
} from "lucide-react";
import { SENT_KINDS, type SentActivity } from "@/lib/owner/activity";
import { matchesSearch, type ListSearch as ListSearchState } from "@/lib/owner/search";
import { ListSearch, activeFilter, useListSearch, type SearchFilter } from "./ListSearch";
import { formatAgo } from "@/lib/owner/time";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { CustomerName } from "./CustomerName";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";

export function SentView({
  items,
  now,
  status,
  onOpenCustomer,
  search: searchProp,
  onSearch,
}: {
  /** Search kept in the address by the route; without it the screen keeps its own. */
  search?: ListSearchState;
  onSearch?: (next: ListSearchState) => void;
  items: SentActivity[];
  now: number;
  status: "pending" | "error" | "success";
  onOpenCustomer?: (customer: CustomerRef) => void;
}) {
  const clock = useLiveClock(now);
  const [search, setSearch] = useListSearch(searchProp, onSearch);
  const filters: SearchFilter[] = SENT_KINDS.map((k) => ({
    ...k,
    count: items.filter((i) => i.kind === k.id).length,
  }));
  const filter = activeFilter(search, filters);
  // A phone number is searched as a number; an email address and the words sent, as text.
  const matched = items.filter((i) =>
    matchesSearch(search.q, {
      name: i.recipientName,
      phone: i.kind === "quote" ? null : i.recipientDetail,
      service: i.label ?? null,
      text: `${i.kind === "gap" ? "" : i.body} ${i.kind === "quote" ? (i.recipientDetail ?? "") : ""}`,
    }),
  );
  const listed = matched.filter((i) => !filter || i.kind === filter.id);
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <header>
        <h1 className="text-3xl font-bold">Sent to customers</h1>
        <p className="mt-1 text-base text-section-dark-fg/70">
          Every message that went to a customer from here, word for word: the ones you sent and the
          booking texts that go on their own. Texts the app sent to you are here too, marked "To
          you". Newest first.
        </p>
      </header>
      {status === "success" && (
        <div className="-mt-4">
          <ListSearch
            screen="Sent to customers"
            search={search}
            onChange={setSearch}
            filters={filters}
            shown={listed.length}
            total={items.length}
            elsewhere={matched.length - listed.length}
            one="message"
            many="messages"
          />
        </div>
      )}
      {status === "pending" && <p className="text-lg">Loading sent messages…</p>}
      {status === "error" && (
        <p role="alert" className="rounded-2xl border-2 border-red p-4 text-lg">
          Couldn't load sent messages. Come back online and try again.
        </p>
      )}
      {status === "success" && items.length === 0 && (
        <section className="rounded-2xl border-2 border-border-dark p-5 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-success" aria-hidden />
          <h2 className="mt-3 text-xl font-bold">Nothing sent from here yet</h2>
          <p className="mt-2 text-base text-section-dark-fg/70">
            When a message goes to a customer, its exact text will stay here.
          </p>
        </section>
      )}
      {status === "success" && listed.length > 0 && (
        <ul className="space-y-3" aria-label="Sent messages">
          {listed.map((item) =>
            item.kind === "gap" ? (
              <li
                key={item.id}
                data-sent-kind="gap"
                className="flex items-start gap-3 rounded-2xl border-2 border-red p-4"
              >
                <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-red" aria-hidden />
                <p className="min-w-0 text-base break-words">
                  {item.body}{" "}
                  <span className="text-sm text-section-dark-fg/60">
                    {formatAgo(item.sentAt, clock)}
                  </span>
                </p>
              </li>
            ) : item.kind === "nudge" ? (
              <li
                key={item.id}
                data-sent-kind="nudge"
                className="rounded-2xl border-2 border-border-dark p-4"
              >
                <div className="flex items-start gap-3">
                  <BellRing className="mt-1 h-5 w-5 shrink-0" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-xl font-bold break-words">
                      To you, about {item.recipientName}
                    </p>
                    <p className="text-sm text-section-dark-fg/60">
                      {item.label ?? "Text to you"} · sent automatically ·{" "}
                      {formatAgo(item.sentAt, clock)}
                    </p>
                    {item.outcome !== "sent" && (
                      <p className="text-sm font-bold text-red-soft">
                        {item.outcome === "failed"
                          ? "Didn't send. You did not get this."
                          : "Started but never finished. It may not have arrived."}
                      </p>
                    )}
                  </div>
                </div>
                <p className="mt-4 border-t border-border-dark pt-3 text-base whitespace-pre-wrap break-words">
                  {item.body}
                </p>
              </li>
            ) : (
              <li key={item.id} className="rounded-2xl border-2 border-border-dark p-4">
                <div className="flex items-start gap-3">
                  {item.kind === "text" ? (
                    <Smartphone className="mt-1 h-5 w-5 shrink-0" aria-hidden />
                  ) : item.kind === "reply" ? (
                    <MessageCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden />
                  ) : (
                    <FileText className="mt-1 h-5 w-5 shrink-0" aria-hidden />
                  )}
                  <div className="min-w-0">
                    <CustomerName
                      customer={customerRef({
                        name: item.recipientName,
                        phone: item.kind === "quote" ? null : item.recipientDetail,
                        email: item.kind === "quote" ? item.recipientDetail : null,
                      })}
                      {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                      className="text-xl"
                    />
                    <p className="text-sm text-section-dark-fg/60">
                      {item.kind === "text"
                        ? `${item.label ?? "Booking text"} · ${item.automatic ? "sent automatically" : "sent when you tapped"}`
                        : item.kind === "reply"
                          ? "Text message"
                          : "Quote"}{" "}
                      · {formatAgo(item.sentAt, clock)}
                    </p>
                    {item.kind === "text" && item.outcome !== "sent" && (
                      <p className="text-sm font-bold text-red-soft">
                        {item.outcome === "failed"
                          ? "Didn't send. The customer did not get this."
                          : "Started but never finished. It may not have arrived."}
                      </p>
                    )}
                    {item.recipientDetail && (
                      <p className="text-sm break-words text-section-dark-fg/70">
                        To {item.recipientDetail}
                      </p>
                    )}
                  </div>
                </div>
                <p className="mt-4 border-t border-border-dark pt-3 text-base whitespace-pre-wrap break-words">
                  {item.body}
                </p>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}
