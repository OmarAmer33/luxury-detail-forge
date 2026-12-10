import { CRM_NOT_CONNECTED_MESSAGES } from "@/lib/owner/crm-link";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { ownerListConversations, ownerSendReply, ownerThread } from "@/lib/owner/inbox.functions";
import { ownerListDrafts } from "@/lib/owner/quotes.functions";
import { ownerListRequests } from "@/lib/owner/requests.functions";
import { NO_ACCESS_READ, type OpenQuote } from "@/lib/owner/inbox";
import { useOnline } from "@/lib/owner/use-online";
import { CallsNotSetUp, InboxView } from "@/components/owner/InboxView";
import { withVehiclesOnFile, type CustomerRef } from "@/lib/owner/customer";

import {
  listSearchParams,
  readListSearch,
  toListSearch,
  type ListSearch,
} from "@/lib/owner/search";

export const Route = createFileRoute("/app/inbox")({
  validateSearch: (
    s: Record<string, unknown>,
  ): { conversation?: string; q?: string; show?: string } => ({
    ...(typeof s["conversation"] === "string" ? { conversation: s["conversation"] } : {}),
    ...readListSearch(s),
  }),
  component: InboxPage,
});

function InboxPage() {
  const { conversation, ...found } = Route.useSearch();
  const online = useOnline();
  const navigate = useNavigate();
  const list = useServerFn(ownerListConversations);
  const thread = useServerFn(ownerThread);
  const send = useServerFn(ownerSendReply);
  const listDrafts = useServerFn(ownerListDrafts);
  const listRequests = useServerFn(ownerListRequests);
  const convos = useQuery({ queryKey: ["owner", "inbox"], queryFn: () => list() });
  const drafts = useQuery({ queryKey: ["owner", "quote-drafts"], queryFn: () => listDrafts() });
  const requests = useQuery({ queryKey: ["owner", "requests"], queryFn: () => listRequests() });
  if (convos.status === "pending") return <p className="mt-10 text-center text-lg">Loading…</p>;
  if (convos.status === "error")
    return (
      <div>
        <h1 className="text-3xl font-bold">Inbox</h1>
        <p className="mt-4 text-lg">Couldn't load messages. Pull down to try again.</p>
        <CallsNotSetUp />
      </div>
    );
  if (convos.data.access === "unlinked")
    return (
      <div>
        <h1 className="text-3xl font-bold">Inbox</h1>
        <p className="mt-4 text-lg font-semibold text-star-gold">{CRM_NOT_CONNECTED_MESSAGES}</p>
        <CallsNotSetUp />
      </div>
    );
  if (convos.data.access === "denied")
    return (
      <div>
        <h1 className="text-3xl font-bold">Inbox</h1>
        <p className="mt-4 text-lg font-semibold text-star-gold">{NO_ACCESS_READ}</p>
        <CallsNotSetUp />
      </div>
    );
  // A quote is open for a customer when he has started a draft for their request.
  const started = new Set((drafts.data ?? []).map((d) => d.inquiryId));
  const openQuotes: OpenQuote[] = (requests.data ?? [])
    .filter((r) => started.has(r.id))
    .map((r) => ({ label: `${r.service} (draft)`, email: r.email ?? null, phone: r.phone }));
  return (
    <InboxView
      search={toListSearch(found)}
      onSearch={(next: ListSearch) =>
        navigate({
          to: "/app/inbox",
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, ...listSearchParams(next) }),
        })
      }
      // A text thread carries no car; show the one on their request when there is one.
      conversations={withVehiclesOnFile(convos.data.conversations, requests.data ?? [])}
      vehiclesKnown={requests.status === "success"}
      sendingEnabled={convos.data.sendingEnabled}
      {...(convos.data.sendingLock ? { sendingLock: convos.data.sendingLock } : {})}
      now={Date.now()}
      openQuotes={openQuotes}
      offline={!online}
      onOpenQuote={() => navigate({ to: "/app/quotes", resetScroll: false })}
      onOpenSent={() => navigate({ to: "/app/sent", resetScroll: false })}
      onOpenCustomer={(customer: CustomerRef) =>
        navigate({
          to: "/app/customers/$customerId",
          params: { customerId: customer.key },
          search: { name: customer.name },
          resetScroll: false,
        })
      }
      {...(conversation ? { initialOpenId: conversation } : {})}
      onInitialOpenUsed={() =>
        navigate({
          to: "/app/inbox",
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, conversation: undefined }),
        })
      }
      actions={{
        loadThread: (c) => thread({ data: { id: c.id } }),
        sendReply: (c, text) =>
          send({
            data: {
              conversationId: c.id,
              message: text,
              recipientName: c.name,
              recipientPhone: c.phone,
            },
          }),
      }}
    />
  );
}
