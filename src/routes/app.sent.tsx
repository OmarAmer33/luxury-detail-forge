import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { CustomerRef } from "@/lib/owner/customer";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { SentView } from "@/components/owner/SentView";
import { ownerListSentActivity } from "@/lib/owner/activity.functions";
import { ownerHeadMeta } from "@/lib/owner/head";

import {
  listSearchParams,
  readListSearch,
  toListSearch,
  type ListSearch,
} from "@/lib/owner/search";

export const Route = createFileRoute("/app/sent")({
  validateSearch: (s: Record<string, unknown>): { q?: string; show?: string } => readListSearch(s),
  head: () => ({
    meta: [{ title: "Sent to customers — Top Elite Auto Shop" }, ...ownerHeadMeta],
  }),
  component: SentPage,
});

function SentPage() {
  const navigate = useNavigate();
  const found = Route.useSearch();
  const load = useServerFn(ownerListSentActivity);
  const query = useQuery({ queryKey: ["owner", "sent-activity"], queryFn: () => load() });
  return (
    <SentView
      search={toListSearch(found)}
      onSearch={(next: ListSearch) =>
        navigate({
          to: "/app/sent",
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, ...listSearchParams(next) }),
        })
      }
      items={query.data ?? []}
      now={Date.now()}
      status={query.status}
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
