import { CheckCircle2, FileText, MessageCircle } from "lucide-react";
import type { SentActivity } from "@/lib/owner/activity";
import { formatAgo } from "@/lib/owner/time";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { CustomerName } from "./CustomerName";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";

export function SentView({
  items,
  now,
  status,
  onOpenCustomer,
}: {
  items: SentActivity[];
  now: number;
  status: "pending" | "error" | "success";
  onOpenCustomer?: (customer: CustomerRef) => void;
}) {
  const clock = useLiveClock(now);
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <header>
        <h1 className="text-3xl font-bold">What I sent</h1>
        <p className="mt-1 text-base text-section-dark-fg/70">
          The exact messages that went out from this app. Newest first.
        </p>
      </header>
      {status === "pending" && <p className="text-lg">Loading sent messages…</p>}
      {status === "error" && (
        <p role="alert" className="rounded-2xl border-2 border-red p-4 text-lg">
          Couldn't load What I sent. Come back online and try again.
        </p>
      )}
      {status === "success" && items.length === 0 && (
        <section className="rounded-2xl border-2 border-border-dark p-5 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-success" aria-hidden />
          <h2 className="mt-3 text-xl font-bold">Nothing sent from here yet</h2>
          <p className="mt-2 text-base text-section-dark-fg/70">
            After you approve a customer message, its exact text will stay here.
          </p>
        </section>
      )}
      {status === "success" && items.length > 0 && (
        <ul className="space-y-3" aria-label="Sent messages">
          {items.map((item) => (
            <li key={item.id} className="rounded-2xl border-2 border-border-dark p-4">
              <div className="flex items-start gap-3">
                {item.kind === "reply" ? (
                  <MessageCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden />
                ) : (
                  <FileText className="mt-1 h-5 w-5 shrink-0" aria-hidden />
                )}
                <div className="min-w-0">
                  <CustomerName
                    customer={customerRef({
                      name: item.recipientName,
                      phone: item.kind === "reply" ? item.recipientDetail : null,
                      email: item.kind === "quote" ? item.recipientDetail : null,
                    })}
                    {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                    className="text-xl"
                  />
                  <p className="text-sm text-section-dark-fg/60">
                    {item.kind === "reply" ? "Text message" : "Quote"} ·{" "}
                    {formatAgo(item.sentAt, clock)}
                  </p>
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
          ))}
        </ul>
      )}
    </div>
  );
}
