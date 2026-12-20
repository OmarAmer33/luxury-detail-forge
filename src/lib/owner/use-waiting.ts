// The count on the Waiting tab, read from the same three lists the Waiting
// screen shows. They share their reads with the screens (same query keys), so
// the number and the list under it are one fetch, refreshed together.
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ownerListConversations } from "./inbox.functions";
import { ownerListRequests } from "./requests.functions";
import { ownerQuoteRequests } from "./shop-settings.functions";
import { useLiveClock } from "./use-live-clock";
import { waitingCounts, waitingLists, waitingTotal, type WaitingCounts } from "./waiting";

export function useWaitingCount(): { total: number | null; counts: WaitingCounts } {
  const listRequests = useServerFn(ownerListRequests);
  const listQuoteRequests = useServerFn(ownerQuoteRequests);
  const listConversations = useServerFn(ownerListConversations);
  const requests = useQuery({ queryKey: ["owner", "requests"], queryFn: () => listRequests() });
  const inquiries = useQuery({
    queryKey: ["owner", "quote-requests"],
    queryFn: () => listQuoteRequests(),
  });
  const inbox = useQuery({ queryKey: ["owner", "inbox"], queryFn: () => listConversations() });
  const conversations = inbox.data?.access === "ok" ? inbox.data.conversations : null;
  // The live clock decides what is missed; before it has ticked, the moment
  // the requests were read stands in, so the number never starts out wrong.
  const clock = useLiveClock(null);
  const now = clock || requests.dataUpdatedAt;
  const lists = waitingLists(
    {
      requests: requests.data ?? [],
      inquiries: inquiries.data ?? [],
      conversations: conversations ?? [],
    },
    now,
  );
  const counts = waitingCounts({
    confirm: requests.data ? lists.confirm : null,
    // A quote request that is also a booking request is counted under confirm,
    // so this group is only known once the booking requests are.
    price: inquiries.data && requests.data ? lists.price : null,
    reply: conversations ? lists.reply : null,
  });
  return { total: waitingTotal(counts), counts };
}
