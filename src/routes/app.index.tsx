import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ownerConfirmRequest,
  ownerDeclineRequest,
  ownerRescheduleRequest,
  ownerToday,
} from "@/lib/owner/requests.functions";
import { useOnline } from "@/lib/owner/use-online";
import type { RequestActions } from "@/components/owner/RequestsView";
import { TodayView } from "@/components/owner/TodayView";

export const Route = createFileRoute("/app/")({
  component: TodayPage,
});

function TodayPage() {
  const load = useServerFn(ownerToday);
  const confirm = useServerFn(ownerConfirmRequest);
  const reschedule = useServerFn(ownerRescheduleRequest);
  const decline = useServerFn(ownerDeclineRequest);
  const qc = useQueryClient();
  const online = useOnline();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["owner", "today"], queryFn: () => load() });
  const after = <T,>(p: Promise<T>) =>
    p.then((v) => {
      qc.invalidateQueries({ queryKey: ["owner"] });
      return v;
    });
  const actions: RequestActions = {
    confirm: (r, choice) => after(confirm({ data: { id: r.id, startTime: r.startTime, choice } })),
    reschedule: (r, to) => after(reschedule({ data: { id: r.id, ...to } })),
    decline: (r) => after(decline({ data: { id: r.id } })),
  };
  return (
    <TodayView
      needs={q.data?.needs}
      today={q.data?.today}
      fetchedAt={q.dataUpdatedAt || null}
      status={q.status}
      offline={!online}
      actions={actions}
      onRefresh={() => q.refetch()}
      onQuote={(r) => navigate({ to: "/app/quotes", search: { inquiry: r.id } })}
      help={
        <Link
          to="/app/welcome"
          className="min-h-10 pt-2 text-sm text-section-dark-fg/60 underline underline-offset-4"
        >
          Help
        </Link>
      }
    />
  );
}
