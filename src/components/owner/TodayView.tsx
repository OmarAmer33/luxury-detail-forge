import {
  CheckCircle2,
  CircleCheck,
  CircleDot,
  Clock3,
  FileText,
  MessageCircle,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { OwnerRequest } from "@/lib/owner/types";
import { jobState, slotState, type JobState } from "@/lib/owner/urgency";
import type { Conversation } from "@/lib/owner/inbox";
import { formatCents, type Inquiry, type SentQuote } from "@/lib/owner/quotes";
import { formatAgo, formatDuration, timeOfDay } from "@/lib/owner/time";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { partitionTodayRequests, todayWorkItems, type TodayWorkItem } from "@/lib/owner/today-work";
import { RequestCard, RequestSheet, type RequestActions, type SheetKind } from "./RequestsView";
import { PullToRefresh } from "./PullToRefresh";
import { BigButton } from "./OwnerShell";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";

const fmtTime = (iso: string) => timeOfDay(Date.parse(iso));

const JOB_LABEL: Record<JobState, { word: string; Icon: typeof Clock3; cls: string }> = {
  now: { word: "In progress", Icon: CircleDot, cls: "bg-star-gold text-section-dark" },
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
  conversations = [],
  inquiries = [],
  quotes = [],
  workWarning,
  fetchedAt,
  status,
  offline,
  actions,
  onRefresh,
  help,
  onQuote,
  onOpenWork,
  onOpenCustomer,
  requestsLink,
}: {
  needs: OwnerRequest[] | undefined;
  today: OwnerRequest[] | undefined;
  conversations?: Conversation[];
  inquiries?: Inquiry[];
  quotes?: SentQuote[];
  workWarning?: string;
  fetchedAt: number | null;
  status: "pending" | "error" | "success";
  offline: boolean;
  actions: RequestActions;
  onRefresh: () => Promise<unknown> | void;
  help?: ReactNode;
  onQuote?: (r: OwnerRequest) => void;
  onOpenWork?: (item: TodayWorkItem) => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
  requestsLink?: ReactNode;
}) {
  const now = useLiveClock(fetchedAt);
  const [sheet, setSheet] = useState<{ kind: SheetKind; r: OwnerRequest } | null>(null);
  const dateLine = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(now || fetchedAt || 0));
  const requestGroups = needs
    ? partitionTodayRequests(needs, now)
    : { next: undefined, elapsed: undefined, hiddenStale: 0 };
  const work = needs
    ? todayWorkItems({ requests: needs, conversations, inquiries, quotes }, now)
    : [];
  const actionCount =
    (requestGroups.next?.length ?? 0) + (requestGroups.elapsed?.length ?? 0) + work.length;
  const jobs = today
    ? [...today].sort((a, b) => {
        const rank: Record<JobState, number> = { now: 0, next: 1, done: 2 };
        return (
          rank[jobState(a, now)] - rank[jobState(b, now)] || a.startTime.localeCompare(b.startTime)
        );
      })
    : undefined;

  return (
    <PullToRefresh onRefresh={onRefresh} fetchedAt={fetchedAt}>
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
            <h1 className="min-w-0 text-3xl font-bold">
              {needs
                ? actionCount === 0
                  ? "Nothing waiting on you"
                  : `${actionCount} waiting on you`
                : "Today"}
            </h1>
            {help}
          </div>
          <p className="text-base text-section-dark-fg/70">
            {dateLine}
            {jobs &&
              ` · ${jobs.length === 0 ? "no jobs" : `${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}`} in the diary`}
          </p>
          {workWarning && <p className="text-sm text-section-dark-fg/60">{workWarning}</p>}
        </header>

        {status === "error" && !needs && (
          <p className="rounded-2xl border-2 border-red p-4 text-lg">
            Couldn't load appointments. Pull down to try again.
          </p>
        )}

        <section aria-labelledby="needs-you" className="flex flex-col gap-4">
          <h2 id="needs-you" className="text-xl font-bold">
            Needs you
          </h2>
          {needs && actionCount === 0 && (
            <div className="rounded-2xl border-2 border-success/60 bg-success/5 p-5 text-center">
              <CheckCircle2 className="mx-auto h-9 w-9 text-success" aria-hidden />
              <h3 className="mt-3 text-xl font-bold">You're clear — go work</h3>
              <p className="mt-2 text-base text-section-dark-fg/70">
                No recent requests, unanswered messages or quote work waiting.
              </p>
            </div>
          )}
          {requestGroups.next?.map((r) => (
            <RequestCard
              key={r.id}
              r={r}
              state={slotState(r.startTime, now)}
              now={now}
              offline={offline}
              onOpen={(kind) => setSheet({ kind, r })}
              {...(onQuote ? { onQuote } : {})}
              {...(onOpenCustomer ? { onOpenCustomer } : {})}
            />
          ))}
          {work.map((item) => (
            <WorkCard
              key={`${item.kind}-${item.id}`}
              item={item}
              now={now}
              offline={offline}
              onOpen={() => onOpenWork?.(item)}
              {...(onOpenCustomer ? { onOpenCustomer } : {})}
            />
          ))}
          {requestGroups.elapsed && requestGroups.elapsed.length > 0 && (
            <section
              aria-labelledby="elapsed-requests"
              className="flex flex-col gap-3 border-t border-border-dark pt-4"
            >
              <h3 id="elapsed-requests" className="text-lg font-bold text-section-dark-fg/70">
                Elapsed — still needs a new time
              </h3>
              {requestGroups.elapsed.map((r) => (
                <RequestCard
                  key={r.id}
                  r={r}
                  state="past"
                  now={now}
                  offline={offline}
                  onOpen={(kind) => setSheet({ kind, r })}
                  {...(onQuote ? { onQuote } : {})}
                  {...(onOpenCustomer ? { onOpenCustomer } : {})}
                />
              ))}
            </section>
          )}
          {requestGroups.hiddenStale > 0 && (
            <div className="rounded-xl border border-border-dark p-3 text-sm text-section-dark-fg/70">
              {requestGroups.hiddenStale} older missed{" "}
              {requestGroups.hiddenStale === 1 ? "request is" : "requests are"} kept in Requests,
              not clogging Today.
              {requestsLink && <span className="mt-1 block">{requestsLink}</span>}
            </div>
          )}
        </section>

        <section aria-labelledby="today-jobs" className="flex flex-col gap-3">
          <h2 id="today-jobs" className="text-xl font-bold">
            Today
          </h2>
          {jobs && jobs.length === 0 && (
            <div className="rounded-2xl border-2 border-border-dark p-5">
              <h3 className="text-xl font-bold">Nothing booked today</h3>
              <p className="mt-2 text-base text-section-dark-fg/70">
                The diary is clear. Empty time is not a problem to fix.
              </p>
            </div>
          )}
          {jobs?.map((j) => {
            const st = jobState(j, now);
            const label = JOB_LABEL[st];
            return (
              <article
                key={j.id}
                data-job={j.id}
                data-job-state={st}
                className={`rounded-2xl border-2 p-4 ${st === "now" ? "border-star-gold" : "border-border-dark"} ${st === "done" ? "opacity-70" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-bold">{fmtTime(j.startTime)}</p>
                    <p className="text-sm text-section-dark-fg/60">to {fmtTime(j.endTime)}</p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${label.cls}`}
                  >
                    <label.Icon className="h-3.5 w-3.5" aria-hidden />
                    {label.word}
                  </span>
                </div>
                <div className="mt-3 flex items-start justify-between gap-3">
                  <CustomerName
                    customer={customerRef(j)}
                    {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                    disabled={offline}
                    className="min-w-0 text-lg"
                  />
                  <CallButton name={j.name} phone={j.phone} />
                </div>
                <p className="text-base break-words">{j.service}</p>
                <p className="text-sm text-section-dark-fg/70">
                  {j.vehicle ?? "Vehicle not given"}
                </p>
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

function WorkCard({
  item,
  now,
  offline,
  onOpen,
  onOpenCustomer,
}: {
  item: TodayWorkItem;
  now: number;
  offline: boolean;
  onOpen: () => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
}) {
  const waitMinutes = Math.max(0, Math.floor((now - Date.parse(item.at)) / 60000));
  const accepted = item.kind === "accepted";
  const message = item.kind === "message";
  const tone = accepted
    ? "border-success"
    : message && waitMinutes > 240
      ? "border-red"
      : message && waitMinutes > 60
        ? "border-star-gold"
        : "border-border-dark";
  const label =
    item.kind === "message"
      ? `Waiting ${formatDuration(waitMinutes)}`
      : item.kind === "quote"
        ? "Needs a quote"
        : item.kind === "accepted"
          ? "Accepted — book it"
          : "Gone quiet — chase";
  const action =
    item.kind === "message"
      ? `Reply to ${item.name}`
      : item.kind === "quote"
        ? `Build a quote for ${item.name.split(" ")[0]}`
        : item.kind === "accepted"
          ? "Book accepted job"
          : "Write a chase message";
  return (
    <article data-work={item.id} className={`rounded-2xl border-2 p-4 ${tone}`}>
      <p className={`flex items-center gap-2 text-sm font-bold ${accepted ? "text-success" : ""}`}>
        {message ? (
          <MessageCircle className="h-4 w-4" aria-hidden />
        ) : (
          <FileText className="h-4 w-4" aria-hidden />
        )}
        {label}
      </p>
      <div className="mt-2 flex items-start justify-between gap-3">
        <CustomerName
          customer={customerRef(item)}
          {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
          disabled={offline}
          className="min-w-0 text-xl"
        />
        <CallButton name={item.name} phone={item.phone} />
      </div>
      <p className="text-base break-words text-section-dark-fg/80">{item.service}</p>
      <p className="text-base text-section-dark-fg/70">{item.vehicle ?? "Vehicle not given"}</p>
      {item.totalCents !== undefined && (
        <p className="mt-2 text-2xl font-bold tabular-nums">{formatCents(item.totalCents)}</p>
      )}
      {!message && (
        <p className="mt-1 text-sm text-section-dark-fg/60">{formatAgo(item.at, now)}</p>
      )}
      <BigButton
        variant={accepted ? "ghost" : "primary"}
        className="mt-3"
        disabled={offline}
        onClick={onOpen}
      >
        {action}
      </BigButton>
    </article>
  );
}
