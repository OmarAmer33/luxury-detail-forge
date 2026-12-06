import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { ownerListRequests } from "@/lib/owner/requests.functions";
import { ownerPrepareQuoteSend, ownerQuoteMap } from "@/lib/owner/quotes.functions";
import { requestToInquiry } from "@/lib/owner/quotes";
import { QuotesView } from "@/components/owner/QuotesView";

type Search = { inquiry?: string };

export const Route = createFileRoute("/app/quotes")({
  validateSearch: (s: Record<string, unknown>): Search =>
    typeof s["inquiry"] === "string" ? { inquiry: s["inquiry"] } : {},
  component: QuotesPage,
});

function QuotesPage() {
  const { inquiry } = Route.useSearch();
  const listRequests = useServerFn(ownerListRequests);
  const loadMap = useServerFn(ownerQuoteMap);
  const prepare = useServerFn(ownerPrepareQuoteSend);
  const requests = useQuery({ queryKey: ["owner", "requests"], queryFn: () => listRequests() });
  const map = useQuery({ queryKey: ["owner", "quote-map"], queryFn: () => loadMap() });
  if (requests.status === "pending" || map.status === "pending")
    return <p className="mt-10 text-center text-lg">Loading…</p>;
  if (requests.status === "error" || map.status === "error")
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
      prepareSend={(lines, email) => prepare({ data: { lines, email } })}
      sentNote="Sent quotes appear here once Wave is linked."
    />
  );
}
