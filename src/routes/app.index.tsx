import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ownerConfirmRequest,
  ownerDeclineRequest,
  ownerRescheduleRequest,
  ownerToday,
  ownerCalendar,
} from "@/lib/owner/requests.functions";
import { useOnline } from "@/lib/owner/use-online";
import type { RequestActions } from "@/components/owner/RequestsView";
import { TodayView } from "@/components/owner/TodayView";
import { CalendarView } from "@/components/owner/CalendarView";
import { validCalendarDate, workingMonday, type CalendarMode } from "@/lib/owner/calendar";
import { nyWall } from "@/lib/owner/time";

export const Route = createFileRoute("/app/")({
  validateSearch: (
    s: Record<string, unknown>,
  ): { view?: "calendar"; date?: string; mode?: CalendarMode } => ({
    ...(s["view"] === "calendar" ? { view: "calendar" as const } : {}),
    ...(validCalendarDate(s["date"]) ? { date: s["date"] } : {}),
    ...(s["mode"] === "day" || s["mode"] === "week" ? { mode: s["mode"] } : {}),
  }),
  component: TodayPage,
});

function TodayPage() {
  const load = useServerFn(ownerToday);
  const loadCalendar = useServerFn(ownerCalendar);
  const search = Route.useSearch();
  const localNavigate = Route.useNavigate();
  const date = search.date ?? nyWall(Date.now()).date;
  const confirm = useServerFn(ownerConfirmRequest);
  const reschedule = useServerFn(ownerRescheduleRequest);
  const decline = useServerFn(ownerDeclineRequest);
  const qc = useQueryClient();
  const online = useOnline();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ["owner", "today"],
    queryFn: () => load(),
    enabled: online && search.view !== "calendar",
  });
  const calendar = useQuery({
    queryKey: ["owner", "calendar", workingMonday(date)],
    queryFn: () => loadCalendar({ data: { date } }),
    enabled: online && search.view === "calendar",
  });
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
    <>
      <div className="mx-auto mb-5 flex max-w-4xl gap-2" aria-label="Today views">
        <button
          className="min-h-12 rounded-xl border border-border-dark px-5 font-bold"
          aria-pressed={search.view !== "calendar"}
          onClick={() => localNavigate({ search: (p) => ({ ...p, view: undefined }) })}
        >
          Today
        </button>
        <button
          className="min-h-12 rounded-xl border border-border-dark px-5 font-bold"
          aria-pressed={search.view === "calendar"}
          onClick={() => localNavigate({ search: (p) => ({ ...p, view: "calendar" }) })}
        >
          Calendar
        </button>
      </div>
      {search.view === "calendar" ? (
        <CalendarView
          jobs={calendar.data?.jobs}
          requests={calendar.data?.requests}
          date={date}
          mode={search.mode}
          now={Date.now()}
          fetchedAt={calendar.data?.fetchedAt ?? null}
          status={calendar.status}
          offline={!online}
          actions={actions}
          onRefresh={() => {
            calendar.refetch();
          }}
          onChange={(nextDate, mode) =>
            localNavigate({ search: (p) => ({ ...p, date: nextDate, mode }) })
          }
        />
      ) : (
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
      )}
    </>
  );
}
