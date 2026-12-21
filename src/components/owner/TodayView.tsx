import { unsavedLine, type UnsavedPayment } from "@/lib/owner/jobs";
import { noticeLine, type NoticeHealth } from "@/lib/owner/wave-events";
import {
  AlertTriangle,
  CheckCircle2,
  CircleCheck,
  CircleDot,
  Clock3,
  FileText,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { watchLine, type WatchStatus } from "@/lib/owner/watch";
import type { OwnerRequest } from "@/lib/owner/types";
import { jobState, type JobState } from "@/lib/owner/urgency";
import type { Conversation } from "@/lib/owner/inbox";
import { formatCents, type Inquiry, type SentQuote } from "@/lib/owner/quotes";
import { formatAgo, timeOfDay } from "@/lib/owner/time";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { todayWorkItems } from "@/lib/owner/today-work";
import { ExpandRow, RowList, useOpenRows } from "./Row";
import { Headline } from "./OwnerShell";
import { waitingLine, waitingLists } from "@/lib/owner/waiting";
import { PullToRefresh } from "./PullToRefresh";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { SendListNotice } from "./SendListNotice";
import type { SendListStatus } from "@/lib/messaging/send-allowlist";
import { acceptedLine, quietLine } from "@/lib/owner/today-work";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";
import {
  bookingHoldLine,
  bookingProblemDetail,
  bookingProblemLine,
  type BookingProblem,
} from "@/lib/owner/booking-health";

const fmtTime = (iso: string) => timeOfDay(Date.parse(iso));

/**
 * One website booking and what became of its messages. `detail` is the fault,
 * when there is one; what was left unsent on purpose is always said separately
 * and in its own words, so a choice never reads as a failure.
 */
function BookingOutcomeCard({
  p,
  now,
  detail,
}: {
  p: BookingProblem;
  now: number;
  detail?: string;
}) {
  return (
    <li
      {...(detail ? { "data-booking-problem": p.id } : { "data-booking-hold": p.id })}
      className="min-w-0 border-t border-app-line pt-3"
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <p className="min-w-0 text-xl font-bold break-words">{p.name}</p>
        <CallButton name={p.name} phone={p.phone} />
      </div>
      <p className="text-lg break-words">{p.service}</p>
      <p className="text-base break-words text-app-muted">{p.vehicle}</p>
      <p className="text-base">
        {p.quote
          ? "Asked for a quote. No time was picked."
          : `Asked for ${problemDate(p.date)} at ${p.time}`}
      </p>
      {detail && <p className="mt-1 text-base font-semibold">{detail}</p>}
      {p.notes.map((note) => (
        <p key={note} className="mt-1 text-base" data-on-purpose>
          {note}
        </p>
      ))}
      <p className="text-sm text-app-muted">Came in {formatAgo(p.createdAt, now)}</p>
    </li>
  );
}

/** "2026-12-11" -> "Fri, Dec 11", built from the parts so the day never shifts. */
function problemDate(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}

const JOB_LABEL: Record<JobState, { word: string; Icon: typeof Clock3; cls: string }> = {
  now: { word: "In progress", Icon: CircleDot, cls: "bg-app-gold text-app-on-gold" },
  next: { word: "Later", Icon: Clock3, cls: "border border-app-line text-app-muted" },
  done: {
    word: "Done",
    Icon: CircleCheck,
    cls: "border border-app-line text-app-muted",
  },
};

export function TodayView({
  needs: allNeeds,
  today,
  conversations = [],
  inquiries = [],
  quotes = [],
  startedAt = null,
  gaps = [],
  bookingProblems = [],
  bookingHolds = [],
  bookingCheckFailed = false,
  sendList,
  watch,
  unsaved = [],
  notices,
  onOpenJob,
  onOpenJobId,
  fetchedAt,
  status,
  offline,
  onRefresh,
  help,
  onOpenCustomer,
  onOpenQuiet,
  onOpenAccepted,
  waitingLink,
  waitingTotal,
  allOpen = false,
}: {
  /**
   * The number on the Waiting tab, from the same read: the headline names it.
   * Null when a group could not be loaded, so the headline never says he is
   * clear while the tab reads unknown. Left out, the headline counts what this
   * screen was given.
   */
  waitingTotal?: number | null;
  /** Start with every row open. */
  allOpen?: boolean;
  /** Opens Money on the accepted quotes that need a day agreed. */
  onOpenAccepted?: () => void;
  /** The line at the bottom: the number on the Waiting tab, and the way there. */
  waitingLink?: ReactNode;
  needs: OwnerRequest[] | undefined;
  today: OwnerRequest[] | undefined;
  conversations?: Conversation[];
  inquiries?: Inquiry[];
  quotes?: SentQuote[];
  /** When the shop started using this app (ms). Quotes accepted before it are never work. */
  startedAt?: number | null;
  /** What the count is missing right now (todayGaps). Empty when everything loaded. */
  gaps?: string[];
  /** Saved website bookings from the last 7 days that did not fully come through. */
  bookingProblems?: BookingProblem[];
  /** Website bookings where a message was left unsent on purpose. Shown apart, never as a fault. */
  bookingHolds?: BookingProblem[];
  bookingCheckFailed?: boolean;
  /** Whether the test list is on, and the messages it held back. */
  sendList?: SendListStatus;
  /** Whether the scheduled check is alive. Says nothing while it is healthy or switched off. */
  watch?: WatchStatus;
  /** Payments he took that aren't in Wave, or may not be. */
  unsaved?: UnsavedPayment[];
  /** Whether Wave's payment notices are arriving. Says nothing while off or healthy. */
  notices?: NoticeHealth;
  /** Opens the job for one of today's appointments. */
  onOpenJob?: (r: OwnerRequest) => Promise<string | null> | void;
  onOpenJobId?: (jobId: string) => void;
  fetchedAt: number | null;
  status: "pending" | "error" | "success";
  offline: boolean;
  onRefresh: () => Promise<unknown> | void;
  help?: ReactNode;
  onOpenCustomer?: (customer: CustomerRef) => void;
  /** Opens Quotes on the ones that have gone quiet. */
  onOpenQuiet?: () => void;
}) {
  const now = useLiveClock(fetchedAt);
  const needs = allNeeds;
  const [showProblems, setShowProblems] = useState(false);
  const problemLine = bookingProblemLine(bookingProblems);
  const [showHolds, setShowHolds] = useState(false);
  const holdLine = bookingHoldLine(bookingHolds);
  const watchProblem = watchLine(watch, now);
  const noticeProblem = noticeLine(notices, now);
  const unsavedProblem = unsavedLine(unsaved);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [jobNote, setJobNote] = useState<{ id: string; text: string } | null>(null);
  const dateLine = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(now || fetchedAt || 0));
  const everything = needs
    ? todayWorkItems({ requests: needs, conversations, inquiries, quotes, startedAt }, now)
    : [];
  // A quote that has gone quiet is a suggestion to chase, not work waiting on
  // him: it is counted on its own line and never inside the headline.
  const work = everything.filter((w) => w.kind !== "chase");
  const quiet = everything.length - work.length;
  // The headline is the number on the Waiting tab, from the same definition:
  // every live booking to confirm, job to price and person to answer. What
  // needs him is listed on Waiting and nowhere on this screen. An accepted
  // quote is none of those three, so it has its own line and is not in it.
  const waiting = waitingLists({ requests: needs ?? [], inquiries, conversations }, now);
  const actionCount = waiting.confirm.length + waiting.price.length + waiting.reply.length;
  const acceptedCount = work.filter((w) => w.kind === "accepted").length;
  const rows = useOpenRows(allOpen);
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
            {/* The day's shape, from the diary that was read: a count, or one plain word. */}
            {jobs ? (
              <Headline
                first={
                  jobs.length === 0
                    ? "No jobs"
                    : `${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}`
                }
                second="today."
              />
            ) : (
              <Headline first="Today" />
            )}
            {help}
          </div>
          {/* The same number as the Waiting tab and the line at the bottom. */}
          {needs && (
            <p data-today-waiting className="font-lead text-xl font-bold">
              {waitingLine(waitingTotal === undefined ? actionCount : waitingTotal)}
            </p>
          )}
          <p className="text-base text-app-muted">{dateLine}</p>
          {quiet > 0 &&
            (onOpenQuiet ? (
              <button
                type="button"
                data-quiet-line
                onClick={onOpenQuiet}
                className="flex min-h-12 items-center gap-2 self-start text-left text-lg font-semibold underline underline-offset-4"
              >
                <FileText className="h-5 w-5 shrink-0" aria-hidden />
                {quietLine(quiet)}
              </button>
            ) : (
              <p data-quiet-line className="text-lg font-semibold">
                {quietLine(quiet)}
              </p>
            ))}
          {acceptedCount > 0 &&
            (onOpenAccepted ? (
              <button
                type="button"
                data-accepted-line
                onClick={onOpenAccepted}
                className="flex min-h-12 items-center gap-2 self-start text-left text-lg font-semibold underline underline-offset-4"
              >
                <CheckCircle2 className="h-5 w-5 shrink-0 text-app-green" aria-hidden />
                {acceptedLine(acceptedCount)}
              </button>
            ) : (
              <p data-accepted-line className="text-lg font-semibold">
                {acceptedLine(acceptedCount)}
              </p>
            ))}
          {gaps.map((g) => (
            <p key={g} data-today-gap className="text-sm text-app-muted">
              {g}
            </p>
          ))}
        </header>

        {watchProblem && (
          <p
            role="alert"
            data-watch-problem
            className="flex items-start gap-2 rounded-2xl border-2 border-app-red p-4 text-lg font-bold"
          >
            <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-app-red-text" aria-hidden />
            <span className="min-w-0">{watchProblem}</span>
          </p>
        )}
        {noticeProblem && (
          <p
            role="alert"
            data-notice-problem
            className="flex items-start gap-2 rounded-2xl border-2 border-app-red p-4 text-lg font-bold"
          >
            <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-app-red-text" aria-hidden />
            <span className="min-w-0">{noticeProblem}</span>
          </p>
        )}
        {unsavedProblem && (
          <section
            aria-label="Payments not saved in Wave"
            className="rounded-2xl border-2 border-app-red p-4"
          >
            <p className="flex items-start gap-2 text-lg font-bold" data-unsaved-line>
              <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-app-red-text" aria-hidden />
              <span className="min-w-0">{unsavedProblem}</span>
            </p>
            <button
              type="button"
              aria-expanded={showUnsaved}
              onClick={() => setShowUnsaved((v) => !v)}
              className="mt-2 min-h-12 w-full rounded-xl border-2 border-app-line px-4 text-base font-semibold"
            >
              {showUnsaved ? "Hide them" : "See which"}
            </button>
            {showUnsaved && (
              <ul className="mt-3 flex flex-col gap-2">
                {unsaved.map((u) => (
                  <li key={u.eventId}>
                    <button
                      type="button"
                      data-unsaved={u.eventId}
                      onClick={() => onOpenJobId?.(u.jobId)}
                      className="grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border-2 border-app-line px-4 text-left text-lg"
                    >
                      <span className="min-w-0 font-bold break-words">{u.name}</span>
                      <span className="font-bold tabular-nums">{formatCents(u.amountCents)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {sendList && <SendListNotice status={sendList} now={now} />}
        {problemLine && (
          <section
            aria-label="Bookings that didn't come through"
            className="rounded-2xl border-2 border-app-red p-4"
          >
            <p className="flex items-start gap-2 text-lg font-bold">
              <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-app-red-text" aria-hidden />
              <span className="min-w-0">{problemLine}</span>
            </p>
            <button
              type="button"
              aria-expanded={showProblems}
              onClick={() => setShowProblems((v) => !v)}
              className="mt-2 min-h-12 w-full rounded-xl border-2 border-app-line px-4 text-base font-semibold"
            >
              {showProblems ? "Hide them" : "See which"}
            </button>
            {showProblems && (
              <ul className="mt-3 flex flex-col gap-3">
                {bookingProblems.map((p) => (
                  <BookingOutcomeCard key={p.id} p={p} now={now} detail={bookingProblemDetail(p)} />
                ))}
              </ul>
            )}
          </section>
        )}
        {holdLine && (
          <section
            aria-label="Messages not sent on purpose"
            className="rounded-2xl border-2 border-app-line p-4"
          >
            <p className="text-lg font-semibold" data-booking-hold-line>
              {holdLine}
            </p>
            <button
              type="button"
              aria-expanded={showHolds}
              onClick={() => setShowHolds((v) => !v)}
              className="mt-2 min-h-12 w-full rounded-xl border-2 border-app-line px-4 text-base font-semibold"
            >
              {showHolds ? "Hide them" : "See which"}
            </button>
            {showHolds && (
              <ul className="mt-3 flex flex-col gap-3">
                {bookingHolds.map((p) => (
                  <BookingOutcomeCard key={p.id} p={p} now={now} />
                ))}
              </ul>
            )}
          </section>
        )}
        {!problemLine && bookingCheckFailed && (
          <p className="text-sm text-app-muted">
            Couldn't check whether every website booking came through. Pull down to try again.
          </p>
        )}

        {status === "error" && !needs && (
          <p className="rounded-2xl border-2 border-app-red p-4 text-lg">
            Couldn't load appointments. Pull down to try again.
          </p>
        )}

        <section aria-labelledby="today-jobs" className="flex flex-col gap-3">
          <h2 id="today-jobs" className="text-xl font-bold">
            Today
          </h2>
          {jobs && jobs.length === 0 && (
            <div className="rounded-2xl border-2 border-app-line p-5">
              <h3 className="text-xl font-bold">Nothing booked today</h3>
              <p className="mt-2 text-base text-app-muted">
                The diary is clear. Empty time is not a problem to fix.
              </p>
            </div>
          )}
          {jobs && jobs.length > 0 && (
            <RowList label="Today's jobs">
              {jobs.map((j) => {
                const st = jobState(j, now);
                const label = JOB_LABEL[st];
                const id = `job:${j.id}`;
                return (
                  <ExpandRow
                    key={id}
                    rowId={id}
                    lead={fmtTime(j.startTime)}
                    leadLabel={`Starts ${fmtTime(j.startTime)}`}
                    title={j.vehicle}
                    who={j.name}
                    what={j.service}
                    chip={label.word}
                    tone={st === "now" ? "watch" : st === "done" ? "good" : "plain"}
                    open={rows.isOpen(id)}
                    onToggle={() => rows.toggle(id)}
                    attrs={{ "data-job": j.id, "data-job-state": st }}
                  >
                    <p className="text-base font-semibold">
                      {fmtTime(j.startTime)} to {fmtTime(j.endTime)}
                    </p>
                    <div className="mt-2 flex items-start justify-between gap-3">
                      <CustomerName
                        customer={customerRef(j)}
                        {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                        disabled={offline}
                        className="min-w-0 text-lg"
                      />
                      <CallButton name={j.name} phone={j.phone} />
                    </div>
                    <p className="text-base break-words">{j.service}</p>
                    <p className="text-sm text-app-muted">{j.vehicle ?? "Vehicle not given"}</p>
                    {onOpenJob && (
                      <button
                        type="button"
                        data-open-job={j.id}
                        disabled={offline}
                        onClick={async () => {
                          setJobNote(null);
                          try {
                            const note = await onOpenJob(j);
                            if (note) setJobNote({ id: j.id, text: note });
                          } catch {
                            setJobNote({ id: j.id, text: "Couldn't open the job. Try again." });
                          }
                        }}
                        className="mt-3 min-h-12 w-full rounded-xl border-2 border-app-line px-4 text-base font-bold disabled:opacity-50"
                      >
                        Open job
                      </button>
                    )}
                    {jobNote?.id === j.id && <p className="mt-2 text-base">{jobNote.text}</p>}
                  </ExpandRow>
                );
              })}
            </RowList>
          )}
        </section>
        {waitingLink && (
          <div data-waiting-line className="border-t border-app-line pt-4 text-lg font-semibold">
            {waitingLink}
          </div>
        )}
      </div>
    </PullToRefresh>
  );
}
