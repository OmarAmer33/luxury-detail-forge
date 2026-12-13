import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { withVehiclesOnFile, type CustomerRef } from "@/lib/owner/customer";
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
import { appStartQuery } from "@/lib/owner/app-start";
import { ownerWaveBooks, ownerWaveCatalog } from "@/lib/owner/wave.functions";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ownerCloseQuoteRequest,
  ownerQuoteRequests,
  ownerShopSettings,
} from "@/lib/owner/shop-settings.functions";

const WAVE_DOWN = "Couldn't read Wave just now";

import {
  listSearchParams,
  readListSearch,
  toListSearch,
  type ListSearch,
} from "@/lib/owner/search";

type Search = { inquiry?: string; bucket?: Bucket; q?: string; show?: string };

export const Route = createFileRoute("/app/quotes")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    ...(typeof s["inquiry"] === "string" ? { inquiry: s["inquiry"] } : {}),
    ...(isBucket(s["bucket"]) ? { bucket: s["bucket"] } : {}),
    ...readListSearch(s),
  }),
  component: QuotesPage,
});

function QuotesPage() {
  const navigate = useNavigate();
  const { inquiry, bucket, ...found } = Route.useSearch();
  const listRequests = useServerFn(ownerListRequests);
  const loadMap = useServerFn(ownerQuoteMap);
  const prepare = useServerFn(ownerPrepareQuoteSend);
  const listDrafts = useServerFn(ownerListDrafts);
  const save = useServerFn(ownerSaveDraft);
  const drafts = useQuery({ queryKey: ["owner", "quote-drafts"], queryFn: () => listDrafts() });
  const requests = useQuery({ queryKey: ["owner", "requests"], queryFn: () => listRequests() });
  const map = useQuery({ queryKey: ["owner", "quote-map"], queryFn: () => loadMap() });
  // His real estimates and price list, read from Wave. Nothing is written.
  const loadBooks = useServerFn(ownerWaveBooks);
  const loadCatalog = useServerFn(ownerWaveCatalog);
  const books = useQuery({ queryKey: ["owner", "wave-books"], queryFn: () => loadBooks() });
  const catalog = useQuery({ queryKey: ["owner", "wave-catalog"], queryFn: () => loadCatalog() });
  const start = useQuery(appStartQuery);
  // Website requests for a quote (two-day jobs): no appointment exists for these.
  const client = useQueryClient();
  const loadQuoteRequests = useServerFn(ownerQuoteRequests);
  const loadSettings = useServerFn(ownerShopSettings);
  const closeRequest = useServerFn(ownerCloseQuoteRequest);
  const quoteRequests = useQuery({
    queryKey: ["owner", "quote-requests"],
    queryFn: () => loadQuoteRequests(),
  });
  const settings = useQuery({
    queryKey: ["owner", "shop-settings"],
    queryFn: () => loadSettings(),
  });
  const putAway = useMutation({
    mutationFn: (id: string) => closeRequest({ data: { id } }),
    onSettled: () => client.invalidateQueries({ queryKey: ["owner", "quote-requests"] }),
  });
  if (
    start.status === "pending" ||
    requests.status === "pending" ||
    quoteRequests.status === "pending" ||
    settings.status === "pending" ||
    map.status === "pending" ||
    drafts.status === "pending" ||
    books.status === "pending" ||
    catalog.status === "pending"
  )
    return <p className="mt-10 text-center text-lg">Loading…</p>;
  // Without the on-hold list a held service could be quoted, and without the
  // quote requests someone waiting would be on no screen: say so, show nothing.
  if (
    requests.status === "error" ||
    map.status === "error" ||
    drafts.status === "error" ||
    quoteRequests.status === "error" ||
    settings.status === "error"
  )
    return (
      <p className="mt-10 text-center text-lg">Couldn't load quotes. Pull down to try again.</p>
    );
  // A Wave problem never takes the requests and drafts down with it: the
  // screen says what couldn't be read and shows no number in its place.
  const wave = books.data;
  const prices = catalog.data;
  return (
    <QuotesView
      search={toListSearch(found)}
      onSearch={(next: ListSearch) =>
        navigate({
          to: "/app/quotes",
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, ...listSearchParams(next) }),
        })
      }
      inquiries={[...quoteRequests.data, ...requests.data.map(requestToInquiry)]}
      holds={settings.data.holds}
      statedPrices={settings.data.prices}
      onPutAway={(inquiry) => putAway.mutate(inquiry.id)}
      // Wave holds no car; show the one on the same customer's request when there is one.
      quotes={wave?.ok ? withVehiclesOnFile(wave.quotes, requests.data) : []}
      notes={[
        ...(wave?.ok ? wave.quoteNotes : []),
        ...(putAway.isError
          ? ["That request couldn't be taken off the list. It is still here. Try again."]
          : []),
        ...(start.status === "error"
          ? [
              "Couldn't check the day you started using this app, so accepted quotes are in the list below instead of under Needs you. Pull down to try again.",
            ]
          : []),
      ]}
      startedAt={start.data ?? null}
      map={map.data}
      catalog={prices?.ok ? prices.products : {}}
      {...(prices?.ok ? {} : { catalogNote: prices?.reason ?? WAVE_DOWN })}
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
      sentNote={
        wave?.ok
          ? "No quotes in Wave yet."
          : `${wave?.reason ?? WAVE_DOWN}, so your sent quotes can't be shown. Pull down to try again.`
      }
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
