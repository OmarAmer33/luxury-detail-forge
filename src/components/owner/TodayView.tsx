import { ChevronRight, CircleCheck, CircleDot, Clock3, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { OwnerRequest } from "@/lib/owner/types";
import {
  jobState,
  relativeSlot,
  slotState,
  sortByUrgency,
  type JobState,
} from "@/lib/owner/urgency";
import {
  RequestSheet,
  STATE_LABEL,
  fmtSlot,
  type RequestActions,
  type SheetKind,
} from "./RequestsView";
import { PullToRefresh } from "./PullToRefresh";
import { timeOfDay } from "@/lib/owner/time";

const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));

const JOB_LABEL: Record<JobState, { word: string; Icon: typeof Clock3; cls: string }> = {
  now: { word: "In progress", Icon: CircleDot, cls: "bg-red text-primary-foreground" },
  next: { word: "Later", Icon: Clock3, cls: "border border-border-dark text-section-dark-fg/80" },
  done: {
    word: "Done",
    Icon: CircleCheck,
    cls: "border border-border-dark text-section-dark-fg/60",
  },
};

export function TodayView({
  needs,
  today,
  fetchedAt,
  status,
  offline,
  actions,
  onRefresh,
  help,
  onQuote,
}: {
  needs: OwnerRequest[] | undefined;
  today: OwnerRequest[] | undefined;
  fetchedAt: number | null;
  status: "pending" | "error" | "success";
  offline: boolean;
  actions: RequestActions;
  onRefresh: () => Promise<unknown> | void;
  help?: ReactNode;
  onQuote?: (r: OwnerRequest) => void;
}) {
  const [now, setNow] = useState(() => fetchedAt ?? 0);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const [sheet, setSheet] = useState<{ kind: SheetKind; r: OwnerRequest } | null>(null);
  const dateLine = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(now || fetchedAt || 0));
  const sortedNeeds = needs ? sortByUrgency(needs, now) : undefined;
  const jobs = today
    ? [...today].sort((a, b) => a.startTime.localeCompare(b.startTime))
    : undefined;
  const missed = sortedNeeds?.filter((r) => slotState(r.startTime, now) === "past").length ?? 0;

  return (
    <PullToRefresh onRefresh={onRefresh}>
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <header className="flex flex-col gap-1">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
            <h1 className="min-w-0 text-3xl font-bold">{now ? dateLine : "Today"}</h1>
            {help}
          </div>
          {sortedNeeds && jobs && (
            <p className="text-base text-section-dark-fg/80">
              {sortedNeeds.length === 0
                ? "Nothing waiting on you"
                : `${sortedNeeds.length} waiting on you${missed ? ` (${missed} missed)` : ""}`}
              {" · "}
              {jobs.length === 0 ? "nothing booked today" : `${jobs.length} booked today`}
            </p>
          )}
          <div className="flex items-center gap-2 text-sm text-section-dark-fg/60">
            <span>{fetchedAt ? `Updated ${timeOfDay(fetchedAt)}` : "Loading…"}</span>
            <button
              type="button"
              onClick={() => onRefresh()}
              className="inline-flex min-h-10 items-center gap-1 px-2 underline underline-offset-4"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </button>
          </div>
        </header>

        {status === "error" && !needs && (
          <p className="text-lg text-red-soft">
            Couldn't load appointments. Pull down to try again.
          </p>
        )}

        <section aria-labelledby="needs-you" className="flex flex-col gap-3">
          <h2 id="needs-you" className="text-xl font-bold">
            Needs you
          </h2>
          {sortedNeeds && sortedNeeds.length === 0 && (
            <p className="text-lg text-section-dark-fg/70">Nothing is waiting for you.</p>
          )}
          {sortedNeeds?.map((r) => {
            const state = slotState(r.startTime, now);
            const label = STATE_LABEL[state];
            const kind: SheetKind = state === "past" ? "reschedule" : "confirm";
            return (
              <div key={r.id} className="flex flex-col gap-1">
                <button
                  type="button"
                  data-need={r.id}
                  disabled={offline}
                  onClick={() => setSheet({ kind, r })}
                  className={`grid min-h-20 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border-2 p-4 text-left disabled:opacity-60 ${state === "past" ? "border-red" : state === "soon" ? "border-star-gold" : "border-border-dark"}`}
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span
                      className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold tracking-wide uppercase ${label.cls}`}
                    >
                      <label.Icon className="h-3.5 w-3.5" aria-hidden />
                      {label.word}
                    </span>
                    <span className="text-lg font-bold break-words">{r.name}</span>
                    <span className="text-base break-words text-section-dark-fg/80">
                      {r.service}
                    </span>
                    <span className="text-sm font-semibold">
                      <span className={state === "past" ? "line-through" : ""}>
                        {fmtSlot(r.startTime)}
                      </span>
                      {" · "}
                      {state === "past"
                        ? `passed ${relativeSlot(r.startTime, now)}`
                        : relativeSlot(r.startTime, now)}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-sm font-bold">
                    {state === "past" ? "Reschedule" : "Confirm"}
                    <ChevronRight className="h-5 w-5" aria-hidden />
                  </span>
                </button>
                {onQuote && (
                  <button
                    type="button"
                    onClick={() => onQuote(r)}
                    className="min-h-11 self-end px-2 text-sm font-semibold underline underline-offset-4"
                  >
                    Build a quote for {r.name.split(" ")[0]}
                  </button>
                )}
              </div>
            );
          })}
        </section>

        <section aria-labelledby="today-jobs" className="flex flex-col gap-3">
          <h2 id="today-jobs" className="text-xl font-bold">
            Today
          </h2>
          {jobs && jobs.length === 0 && (
            <p className="text-lg text-section-dark-fg/70">Nothing booked today.</p>
          )}
          {jobs?.map((j) => {
            const st = jobState(j, now);
            const label = JOB_LABEL[st];
            return (
              <article
                key={j.id}
                data-job={j.id}
                data-job-state={st}
                className={`grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 rounded-2xl border-2 p-4 ${st === "now" ? "border-red" : "border-border-dark"} ${st === "done" ? "opacity-70" : ""}`}
              >
                <div className="flex flex-col">
                  <span className="text-lg font-bold">{fmtTime(j.startTime)}</span>
                  <span className="text-sm text-section-dark-fg/60">to {fmtTime(j.endTime)}</span>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <span
                    className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold tracking-wide uppercase ${label.cls}`}
                  >
                    <label.Icon className="h-3.5 w-3.5" aria-hidden />
                    {label.word}
                  </span>
                  <span className="text-lg font-bold break-words">{j.name}</span>
                  <span className="text-base break-words">{j.service}</span>
                  <span className="text-sm text-section-dark-fg/70">
                    {j.vehicle ?? "Vehicle not given"}
                  </span>
                  {j.phone && (
                    <a
                      href={`tel:${j.phone}`}
                      className="inline-flex min-h-11 w-fit items-center text-base font-semibold underline underline-offset-4"
                    >
                      {j.phone}
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </section>
        {sheet && (
          <RequestSheet
            sheet={sheet}
            actions={actions}
            offline={offline}
            onClose={() => setSheet(null)}
          />
        )}
      </div>
    </PullToRefresh>
  );
}
