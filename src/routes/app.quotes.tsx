import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { CustomerRef } from "@/lib/owner/customer";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { ownerListRequests } from "@/lib/owner/requests.functions";
import {
  ownerListDrafts,
  ownerPrepareQuoteSend,
  ownerQuoteMap,
  ownerSaveDraft,
} from "@/lib/owner/quotes.functions";
import { requestToInquiry } from "@/lib/owner/quotes";
import { QuotesView } from "@/components/owner/QuotesView";
import { isBucket, type Bucket } from "@/lib/owner/money";

type Search = { inquiry?: string; bucket?: Bucket };

export const Route = createFileRoute("/app/quotes")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    ...(typeof s["inquiry"] === "string" ? { inquiry: s["inquiry"] } : {}),
    ...(isBucket(s["bucket"]) ? { bucket: s["bucket"] } : {}),
  }),
  component: QuotesPage,
});

function QuotesPage() {
  const navigate = useNavigate();
  const { inquiry, bucket } = Route.useSearch();
  const listRequests = useServerFn(ownerListRequests);
  const loadMap = useServerFn(ownerQuoteMap);
  const prepare = useServerFn(ownerPrepareQuoteSend);
  const listDrafts = useServerFn(ownerListDrafts);
  const save = useServerFn(ownerSaveDraft);
  const drafts = useQuery({ queryKey: ["owner", "quote-drafts"], queryFn: () => listDrafts() });
  const requests = useQuery({ queryKey: ["owner", "requests"], queryFn: () => listRequests() });
  const map = useQuery({ queryKey: ["owner", "quote-map"], queryFn: () => loadMap() });
  if (requests.status === "pending" || map.status === "pending" || drafts.status === "pending")
    return <p className="mt-10 text-center text-lg">Loading…</p>;
  if (requests.status === "error" || map.status === "error" || drafts.status === "error")
    return (
      <p className="mt-10 text-center text-lg">Couldn't load quotes. Pull down to try again.</p>
    );
  return (
    <QuotesView
      inquiries={requests.data.map(requestToInquiry)}
      quotes={[]}
      map={map.data}
      now={Date.now()}
      {...(inquiry ? { openId: inquiry } : {})}
      onOpenIdUsed={() =>
        navigate({
          to: "/app/quotes",
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, inquiry: undefined }),
        })
      }
      {...(bucket ? { bucket } : {})}
      onBucketDone={() =>
        navigate({
          to: "/app/quotes",
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, bucket: undefined }),
        })
      }
      prepareSend={(lines, email) => prepare({ data: { lines, email } })}
      drafts={drafts.data}
      saveDraft={(d) => save({ data: d })}
      sentNote="Sent quotes appear here once Wave is linked."
      onOpenCustomer={(customer: CustomerRef) =>
        navigate({
          to: "/app/customers/$customerId",
          params: { customerId: customer.key },
          search: { name: customer.name },
          resetScroll: false,
        })
      }
    />
  );
}
