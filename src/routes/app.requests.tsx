import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { CustomerRef } from "@/lib/owner/customer";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ownerConfirmRequest,
  ownerDeclineRequest,
  ownerListRequests,
  ownerRescheduleRequest,
} from "@/lib/owner/requests.functions";
import { useOnline } from "@/lib/owner/use-online";
import { RequestsView, type RequestActions } from "@/components/owner/RequestsView";

import {
  listSearchParams,
  readListSearch,
  toListSearch,
  type ListSearch,
} from "@/lib/owner/search";

export const Route = createFileRoute("/app/requests")({
  validateSearch: (s: Record<string, unknown>): { q?: string; show?: string } => readListSearch(s),
  component: RequestsPage,
});

const KEY = ["owner", "requests"] as const;

function RequestsPage() {
  const navigate = useNavigate();
  const found = Route.useSearch();
  const list = useServerFn(ownerListRequests);
  const confirm = useServerFn(ownerConfirmRequest);
  const reschedule = useServerFn(ownerRescheduleRequest);
  const decline = useServerFn(ownerDeclineRequest);
  const qc = useQueryClient();
  const online = useOnline();
  const q = useQuery({ queryKey: KEY, queryFn: () => list() });
  const after = <T,>(p: Promise<T>) =>
    p.then((v) => {
      qc.invalidateQueries({ queryKey: ["owner"] });
      return v;
    });
  const actions: RequestActions = {
    confirm: (r, choice) => after(confirm({ data: { id: r.id, startTime: r.startTime, choice } })),
    reschedule: (r, to) => after(reschedule({ data: { id: r.id, ...to } })),
    decline: (r, how) => after(decline({ data: { id: r.id, how } })),
  };
  return (
    <RequestsView
      search={toListSearch(found)}
      onSearch={(next: ListSearch) =>
        navigate({
          to: "/app/requests",
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, ...listSearchParams(next) }),
        })
      }
      requests={q.data}
      status={q.status}
      checkedAt={q.dataUpdatedAt || null}
      onRetry={() => q.refetch()}
      actions={actions}
      offline={!online}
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
