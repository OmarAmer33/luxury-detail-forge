import { ownerJobForAppointment, ownerJobsAttention } from "@/lib/owner/jobs.functions";
import { Link, createFileRoute, useNavigate, useRouterState } from "@tanstack/react-router";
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
import { ownerListConversations } from "@/lib/owner/inbox.functions";
import { ownerBookingProblems } from "@/lib/owner/booking-health.functions";
import { ownerSendList } from "@/lib/owner/send-list.functions";
import { ownerQuoteRequests } from "@/lib/owner/shop-settings.functions";
import { ownerWatchStatus } from "@/lib/owner/watch.functions";
import { todayGaps, type TodayWorkItem } from "@/lib/owner/today-work";
import { ownerWaveBooks } from "@/lib/owner/wave.functions";
import { appStartQuery } from "@/lib/owner/app-start";
import { useWaitingCount } from "@/lib/owner/use-waiting";
import { waitingLine } from "@/lib/owner/waiting";
import { TodayViewSwitch } from "@/components/owner/TodayViewSwitch";
import { withVehiclesOnFile, type CustomerRef } from "@/lib/owner/customer";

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
  const search = useRouterState({ select: (state) => state.location.search }) as {
    view?: "calendar";
    date?: string;
    mode?: CalendarMode;
  };
  const localNavigate = Route.useNavigate();
  const date = search.date ?? nyWall(Date.now()).date;
  const confirm = useServerFn(ownerConfirmRequest);
  const reschedule = useServerFn(ownerRescheduleRequest);
  const decline = useServerFn(ownerDeclineRequest);
  const qc = useQueryClient();
  const online = useOnline();
  const navigate = useNavigate();
  // The same number the Waiting tab carries, for the line at the bottom.
  const waiting = useWaitingCount();
  const inbox = useQuery({ queryKey: ["owner", "inbox"], queryFn: () => ownerListConversations() });
  // His quotes in Wave, read only: accepted ones to book and quiet ones to chase.
  // Shares its read with Quotes and Money.
  const loadBooks = useServerFn(ownerWaveBooks);
  const books = useQuery({
    queryKey: ["owner", "wave-books"],
    queryFn: () => loadBooks(),
    enabled: online && search.view !== "calendar",
  });
  const start = useQuery(appStartQuery);
  // Website requests for a quote: no appointment exists, so they are work of their own.
  const loadQuoteRequests = useServerFn(ownerQuoteRequests);
  const quoteRequests = useQuery({
    queryKey: ["owner", "quote-requests"],
    queryFn: () => loadQuoteRequests(),
    enabled: online && search.view !== "calendar",
  });
  const loadProblems = useServerFn(ownerBookingProblems);
  const problems = useQuery({
    queryKey: ["owner", "booking-problems"],
    queryFn: () => loadProblems(),
    enabled: online && search.view !== "calendar",
  });
  const loadSendList = useServerFn(ownerSendList);
  const sendList = useQuery({
    queryKey: ["owner", "send-list"],
    queryFn: () => loadSendList(),
    enabled: online && search.view !== "calendar",
  });
  const loadWatch = useServerFn(ownerWatchStatus);
  const watch = useQuery({
    queryKey: ["owner", "watch"],
    queryFn: () => loadWatch(),
    enabled: online && search.view !== "calendar",
  });
  const loadJobsAttention = useServerFn(ownerJobsAttention);
  const openJobFor = useServerFn(ownerJobForAppointment);
  const jobsAttention = useQuery({
    queryKey: ["owner", "jobs-attention"],
    queryFn: () => loadJobsAttention(),
    enabled: online && search.view !== "calendar",
  });
  const openJobId = (jobId: string) =>
    navigate({ to: "/app/jobs/$jobId", params: { jobId }, resetScroll: false });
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
    decline: (r, how) => after(decline({ data: { id: r.id, how } })),
  };
  const openCustomer = (customer: CustomerRef) =>
    navigate({
      to: "/app/customers/$customerId",
      params: { customerId: customer.key },
      search: { name: customer.name },
      resetScroll: false,
    });
  return (
    <>
      <TodayViewSwitch
        calendar={search.view === "calendar"}
        onChange={(calendar) =>
          localNavigate({
            replace: true,
            resetScroll: false,
            search: (previous) => ({ ...previous, view: calendar ? "calendar" : undefined }),
          })
        }
      />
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
            localNavigate({ resetScroll: false, search: (p) => ({ ...p, date: nextDate, mode }) })
          }
          onOpenCustomer={openCustomer}
        />
      ) : (
        <TodayView
          needs={q.data?.needs}
          today={q.data?.today}
          conversations={
            inbox.data?.access === "ok"
              ? withVehiclesOnFile(inbox.data.conversations, [
                  ...(q.data?.needs ?? []),
                  ...(q.data?.today ?? []),
                ])
              : []
          }
          quotes={
            books.data?.ok
              ? withVehiclesOnFile(books.data.quotes, [
                  ...(q.data?.needs ?? []),
                  ...(q.data?.today ?? []),
                ])
              : []
          }
          startedAt={start.data ? Date.parse(start.data) : null}
          // Said only while it is true: each line follows the state of what it describes.
          gaps={todayGaps({
            messages:
              inbox.status === "pending"
                ? "loading"
                : inbox.status === "error"
                  ? "failed"
                  : inbox.data.access === "ok"
                    ? "ok"
                    : inbox.data.access,
            wave: books.status === "pending" ? "loading" : books.data?.ok ? "ok" : "failed",
            ...(books.data && !books.data.ok ? { waveReason: books.data.reason } : {}),
            ...(books.data && !books.data.ok && books.data.since
              ? { waveSince: books.data.since }
              : {}),
            start:
              start.status === "pending" ? "loading" : start.status === "error" ? "failed" : "ok",
          })}
          inquiries={quoteRequests.data ?? []}
          bookingProblems={problems.data?.problems ?? []}
          bookingHolds={problems.data?.holds ?? []}
          bookingCheckFailed={problems.status === "error"}
          {...(sendList.data ? { sendList: sendList.data } : {})}
          {...(watch.data ? { watch: watch.data } : {})}
          unsaved={jobsAttention.data?.unsaved ?? []}
          {...(jobsAttention.data ? { notices: jobsAttention.data.notices } : {})}
          onOpenJobId={openJobId}
          onOpenJob={async (r) => {
            const out = await openJobFor({ data: { appointmentId: r.id } });
            if (out.jobId) {
              openJobId(out.jobId);
              return null;
            }
            return out.reason ?? "Couldn't open the job.";
          }}
          fetchedAt={q.dataUpdatedAt || null}
          status={q.status}
          offline={!online}
          actions={actions}
          onRefresh={() =>
            Promise.all([
              q.refetch(),
              inbox.refetch(),
              books.refetch(),
              start.refetch(),
              problems.refetch(),
              sendList.refetch(),
              watch.refetch(),
              jobsAttention.refetch(),
            ])
          }
          onOpenCustomer={openCustomer}
          onQuote={(r) =>
            navigate({ to: "/app/waiting", search: { inquiry: r.id }, resetScroll: false })
          }
          onOpenWork={(item: TodayWorkItem) => {
            if (item.kind === "message")
              navigate({
                to: "/app/waiting",
                search: { conversation: item.id },
                resetScroll: false,
              });
            else if (item.kind === "quote")
              navigate({ to: "/app/waiting", search: { inquiry: item.id }, resetScroll: false });
            else
              navigate({
                to: "/app/money",
                search: { show: item.kind === "chase" ? "quiet" : "accepted" },
                resetScroll: false,
              });
          }}
          onOpenQuiet={() =>
            navigate({ to: "/app/money", search: { show: "quiet" }, resetScroll: false })
          }
          onOpenAccepted={() =>
            navigate({ to: "/app/money", search: { show: "accepted" }, resetScroll: false })
          }
          requestsLink={
            <Link
              to="/app/waiting"
              className="inline-flex min-h-11 items-center underline underline-offset-4"
            >
              See older requests →
            </Link>
          }
          waitingTotal={waiting.total}
          waitingLink={
            <Link
              to="/app/waiting"
              className="flex min-h-12 items-center underline underline-offset-4"
            >
              {waitingLine(waiting.total)} →
            </Link>
          }
          help={
            <Link
              to="/app/welcome"
              className="flex min-h-11 items-center text-sm text-section-dark-fg/60 underline underline-offset-4"
            >
              Help
            </Link>
          }
        />
      )}
    </>
  );
}
