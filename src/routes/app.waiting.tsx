import { CRM_NOT_CONNECTED_MESSAGES } from "@/lib/owner/crm-link";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ownerListConversations, ownerSendReply, ownerThread } from "@/lib/owner/inbox.functions";
import {
  ownerListDrafts,
  ownerPrepareQuoteSend,
  ownerQuoteMap,
  ownerSaveDraft,
} from "@/lib/owner/quotes.functions";
import {
  ownerConfirmRequest,
  ownerDeclineRequest,
  ownerListRequests,
  ownerRescheduleRequest,
} from "@/lib/owner/requests.functions";
import {
  ownerCloseQuoteRequest,
  ownerQuoteRequests,
  ownerShopSettings,
} from "@/lib/owner/shop-settings.functions";
import { ownerWaveCatalog } from "@/lib/owner/wave.functions";
import { NO_ACCESS_READ } from "@/lib/owner/inbox";
import { useOnline } from "@/lib/owner/use-online";
import { withVehiclesOnFile, type CustomerRef } from "@/lib/owner/customer";
import type { RequestActions } from "@/components/owner/RequestsView";
import { orFail } from "@/lib/owner/appointment-failure";
import { WaitingView, type Loaded, type WaitingMessages } from "@/components/owner/WaitingView";
import type { QuoteBuilderDeps } from "@/components/owner/QuotesView";
import {
  listSearchParams,
  readListSearch,
  toListSearch,
  type ListSearch,
} from "@/lib/owner/search";

const WAVE_DOWN = "Couldn't read Wave just now";

type Search = { conversation?: string; inquiry?: string; q?: string; show?: string };

export const Route = createFileRoute("/app/waiting")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    ...(typeof s["conversation"] === "string" ? { conversation: s["conversation"] } : {}),
    ...(typeof s["inquiry"] === "string" ? { inquiry: s["inquiry"] } : {}),
    ...readListSearch(s),
  }),
  component: WaitingPage,
});

function WaitingPage() {
  const navigate = useNavigate();
  const { conversation, inquiry, ...found } = Route.useSearch();
  const online = useOnline();
  const client = useQueryClient();

  // Bookings to confirm.
  const listRequests = useServerFn(ownerListRequests);
  const confirm = useServerFn(ownerConfirmRequest);
  const reschedule = useServerFn(ownerRescheduleRequest);
  const decline = useServerFn(ownerDeclineRequest);
  const requests = useQuery({ queryKey: ["owner", "requests"], queryFn: () => listRequests() });
  const after = <T,>(p: Promise<T>) =>
    p.then((v) => {
      client.invalidateQueries({ queryKey: ["owner"] });
      return v;
    });
  const actions: RequestActions = {
    confirm: (r, choice) =>
      after(confirm({ data: { id: r.id, startTime: r.startTime, choice } }).then(orFail)),
    reschedule: (r, to) => after(reschedule({ data: { id: r.id, ...to } }).then(orFail)),
    decline: (r, how) => after(decline({ data: { id: r.id, how } })),
  };

  // People to answer.
  const listConversations = useServerFn(ownerListConversations);
  const thread = useServerFn(ownerThread);
  const send = useServerFn(ownerSendReply);
  const convos = useQuery({ queryKey: ["owner", "inbox"], queryFn: () => listConversations() });

  // Jobs to price: website requests for a quote, and everything the builder prices from.
  const loadQuoteRequests = useServerFn(ownerQuoteRequests);
  const loadSettings = useServerFn(ownerShopSettings);
  const closeRequest = useServerFn(ownerCloseQuoteRequest);
  const loadMap = useServerFn(ownerQuoteMap);
  const prepare = useServerFn(ownerPrepareQuoteSend);
  const listDrafts = useServerFn(ownerListDrafts);
  const save = useServerFn(ownerSaveDraft);
  const loadCatalog = useServerFn(ownerWaveCatalog);
  const quoteRequests = useQuery({
    queryKey: ["owner", "quote-requests"],
    queryFn: () => loadQuoteRequests(),
  });
  const settings = useQuery({
    queryKey: ["owner", "shop-settings"],
    queryFn: () => loadSettings(),
  });
  const map = useQuery({ queryKey: ["owner", "quote-map"], queryFn: () => loadMap() });
  const drafts = useQuery({ queryKey: ["owner", "quote-drafts"], queryFn: () => listDrafts() });
  // His price list, read from Wave. Nothing is written.
  const catalog = useQuery({ queryKey: ["owner", "wave-catalog"], queryFn: () => loadCatalog() });
  const putAway = useMutation({
    mutationFn: (id: string) => closeRequest({ data: { id } }),
    onSettled: () => client.invalidateQueries({ queryKey: ["owner", "quote-requests"] }),
  });

  // Without the on-hold list a held service could be quoted, so the builder
  // stays shut until the price map, the drafts and the holds have all loaded.
  // A Wave problem never shuts it: it opens with no prices filled in and says why.
  const prices = catalog.data;
  const builder: QuoteBuilderDeps | null =
    map.data && drafts.data && settings.data && catalog.status !== "pending"
      ? {
          map: map.data,
          drafts: drafts.data,
          holds: settings.data.holds,
          statedPrices: settings.data.prices,
          catalog: prices?.ok ? prices.products : {},
          ...(prices?.ok ? {} : { catalogNote: prices?.reason ?? WAVE_DOWN }),
          prepareSend: (lines, email) => prepare({ data: { lines, email } }),
          saveDraft: (d) => save({ data: d }),
          onPutAway: (q) => putAway.mutate(q.id),
        }
      : null;
  const builderFailed =
    map.status === "error" || drafts.status === "error" || settings.status === "error";
  const builderNote = builderFailed
    ? "Couldn't load what the quote builder needs. Pull down to try again."
    : builder
      ? undefined
      : "Loading your price list…";

  const requestsState: Loaded<NonNullable<typeof requests.data>> = requests.data
    ? { state: "ok", data: requests.data }
    : requests.status === "error"
      ? { state: "failed", why: "Couldn't load appointments. Pull down to try again." }
      : { state: "loading" };
  const inquiriesState: Loaded<NonNullable<typeof quoteRequests.data>> = quoteRequests.data
    ? { state: "ok", data: quoteRequests.data }
    : quoteRequests.status === "error"
      ? { state: "failed", why: "Couldn't load requests for a price. Pull down to try again." }
      : { state: "loading" };
  const messagesState: Loaded<WaitingMessages> =
    convos.status === "pending"
      ? { state: "loading" }
      : convos.status === "error"
        ? { state: "failed", why: "Couldn't load messages. Pull down to try again." }
        : convos.data.access === "unlinked"
          ? { state: "failed", why: CRM_NOT_CONNECTED_MESSAGES }
          : convos.data.access === "denied"
            ? { state: "failed", why: NO_ACCESS_READ }
            : {
                state: "ok",
                data: {
                  // A text thread carries no car; show the one on their request when there is one.
                  conversations: withVehiclesOnFile(convos.data.conversations, requests.data ?? []),
                  sendingEnabled: convos.data.sendingEnabled,
                  ...(convos.data.sendingLock ? { sendingLock: convos.data.sendingLock } : {}),
                },
              };

  const clearOneShot = () =>
    navigate({
      to: "/app/waiting",
      replace: true,
      resetScroll: false,
      search: (previous) => ({ ...previous, conversation: undefined, inquiry: undefined }),
    });

  return (
    <WaitingView
      requests={requestsState}
      inquiries={inquiriesState}
      messages={messagesState}
      builder={builder}
      {...(builderNote ? { builderNote } : {})}
      builderFailed={builderFailed}
      vehiclesKnown={requests.status === "success"}
      now={Date.now()}
      offline={!online}
      actions={actions}
      inbox={{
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
      search={toListSearch(found)}
      onSearch={(next: ListSearch) =>
        navigate({
          to: "/app/waiting",
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, ...listSearchParams(next) }),
        })
      }
      onRefresh={() => client.invalidateQueries({ queryKey: ["owner"] })}
      onOpenSent={() => navigate({ to: "/app/sent", resetScroll: false })}
      onOpenCustomer={(customer: CustomerRef) =>
        navigate({
          to: "/app/customers/$customerId",
          params: { customerId: customer.key },
          search: { name: customer.name },
          resetScroll: false,
        })
      }
      {...(conversation ? { openConversation: conversation } : {})}
      {...(inquiry ? { openInquiry: inquiry } : {})}
      onOpenUsed={clearOneShot}
      notes={
        putAway.isError
          ? ["That request couldn't be taken off the list. It is still here. Try again."]
          : []
      }
    />
  );
}
