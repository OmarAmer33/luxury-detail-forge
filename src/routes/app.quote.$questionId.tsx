import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { QuotePreviewView } from "@/components/owner/QuotePreviewView";
import { ownerHeadMeta } from "@/lib/owner/head";
import { ownerQuotePreview } from "@/lib/owner/quote-preview.functions";

export const Route = createFileRoute("/app/quote/$questionId")({
  head: () => ({
    meta: [{ title: "Quote to look over — Top Elite Auto Shop" }, ...ownerHeadMeta],
  }),
  component: QuotePage,
});

function QuotePage() {
  const { questionId } = Route.useParams();
  const load = useServerFn(ownerQuotePreview);
  const valid = /^[0-9a-f-]{36}$/i.test(questionId);
  const query = useQuery({
    queryKey: ["owner", "quote-preview", questionId],
    queryFn: () => load({ data: { questionId } }),
    enabled: valid,
    // Never kept on the phone as if it were live: read again each time it is opened.
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  });
  return (
    <QuotePreviewView
      preview={valid ? (query.data ?? null) : { found: false, why: "none" }}
      status={valid ? query.status : "success"}
    />
  );
}
