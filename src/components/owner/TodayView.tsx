import { unsavedLine, type UnsavedPayment } from "@/lib/owner/jobs";
import { noticeLine, type NoticeHealth } from "@/lib/owner/wave-events";
import {
  AlertTriangle,
  CheckCircle2,
  CircleCheck,
  CircleDot,
  Clock3,
  FileText,
  MessageCircle,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { ATTENTION_WORD, itemKey } from "@/lib/owner/attention";
import { useAttention } from "@/lib/owner/use-attention";
import { watchLine, type WatchStatus } from "@/lib/owner/watch";
import type { OwnerRequest } from "@/lib/owner/types";
import { jobState, slotState, type JobState } from "@/lib/owner/urgency";
import type { Conversation } from "@/lib/owner/inbox";
import { formatCents, type Inquiry, type SentQuote } from "@/lib/owner/quotes";
import { formatAgo, formatDuration, timeOfDay } from "@/lib/owner/time";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import {
  orderToday,
  partitionTodayRequests,
  todayWorkItems,
  type TodayWorkItem,
} from "@/lib/owner/today-work";
import {
  QUOTE_CAPTION,
  RequestCard,
  RequestSheet,
  fmtSlot,
  type RequestActions,
  type SheetKind,
} from "./RequestsView";
import { ExpandRow, RowList, useOpenRows } from "./Row";
import { requestChip } from "./WaitingView";
import { shortWhen, waitingLine, waitingLists } from "@/lib/owner/waiting";
import { DeclineUndoBar, useUndoableDecline } from "./DeclineUndo";
import { PullToRefresh } from "./PullToRefresh";
import { BigButton } from "./OwnerShell";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { calledAs } from "@/lib/owner/names";
import { SendListNotice } from "./SendListNotice";
import type { SendListStatus } from "@/lib/messaging/send-allowlist";
import { acceptedLine, quietLine } from "@/lib/owner/today-work";
import { NO_VEHICLE_ON_FILE, customerRef, type CustomerRef } from "@/lib/owner/customer";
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
      className="min-w-0 border-t border-border-dark pt-3"
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <p className="min-w-0 text-xl font-bold break-words">{p.name}</p>
        <CallButton name={p.name} phone={p.phone} />
      </div>
      <p className="text-lg break-words">{p.service}</p>
      <p className="text-base break-words text-section-dark-fg/70">{p.vehicle}</p>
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
      <p className="text-sm text-section-dark-fg/60">Came in {formatAgo(p.createdAt, now)}</p>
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
  now: { word: "In progress", Icon: CircleDot, cls: "bg-star-gold text-section-dark" },
  next: { word: "Later", Icon: Clock3, cls: "border border-border-dark text-section-dark-fg/80" },
  done: {
    word: "Done",
    Icon: CircleCheck,
    cls: "border border-border-dark text-section-dark-fg/60",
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
  actions,
  onRefresh,
  help,
  onQuote,
  onOpenWork,
  onOpenCustomer,
  requestsLink,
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
  actions: RequestActions;
  onRefresh: () => Promise<unknown> | void;
  help?: ReactNode;
  onQuote?: (r: OwnerRequest) => void;
  onOpenWork?: (item: TodayWorkItem) => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
  requestsLink?: ReactNode;
  /** Opens Quotes on the ones that have gone quiet. */
  onOpenQuiet?: () => void;
}) {
  const now = useLiveClock(fetchedAt);
  const undo = useUndoableDecline(actions);
  const needs = allNeeds?.filter((r) => !undo.hides(r.id));
  const [sheet, setSheet] = useState<{ kind: SheetKind; r: OwnerRequest } | null>(null);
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
  const requestGroups = needs
    ? partitionTodayRequests(needs, now)
    : { next: undefined, elapsed: undefined, hiddenStale: 0 };
  const everything = needs
    ? todayWorkItems({ requests: needs, conversations, inquiries, quotes, startedAt }, now)
    : [];
  // A quote that has gone quiet is a suggestion to chase, not work waiting on
  // him: it is counted on its own line and never inside the headline.
  const work = everything.filter((w) => w.kind !== "chase");
  const quiet = everything.length - work.length;
  // The headline is the number on the Waiting tab, from the same definition:
  // every booking to confirm, job to price and person to answer. An accepted
  // quote is none of those three, so it has its own line and is not in it.
  const waiting = waitingLists({ requests: needs ?? [], inquiries, conversations });
  const actionCount = waiting.confirm.length + waiting.price.length + waiting.reply.length;
  const acceptedCount = work.filter((w) => w.kind === "accepted").length;
  const entries = orderToday(requestGroups.next ?? [], work, now);
  const rows = useOpenRows(allOpen);
  const jobs = today
    ? [...today].sort((a, b) => {
        const rank: Record<JobState, number> = { now: 0, next: 1, done: 2 };
        return (
          rank[jobState(a, now)] - rank[jobState(b, now)] || a.startTime.localeCompare(b.startTime)
        );
      })
    : undefined;

  const requestRow = (r: OwnerRequest) => {
    const id = `need:${r.id}`;
    const state = slotState(r.startTime, now);
    const chip = requestChip(r, state, now);
    return (
      <ExpandRow
        key={id}
        rowId={id}
        wide
        lead={shortWhen(r.startTime, now)}
        leadLabel={`Asked for ${fmtSlot(r.startTime)}`}
        who={r.name}
        what={r.service}
        chip={chip.word}
        tone={chip.tone}
        open={rows.isOpen(id)}
        onToggle={() => rows.toggle(id)}
      >
        <RequestCard
          embedded
          r={r}
          state={state}
          now={now}
          offline={offline}
          onOpen={(kind) => setSheet({ kind, r })}
          {...(onQuote ? { onQuote } : {})}
          {...(onOpenCustomer ? { onOpenCustomer } : {})}
        />
      </ExpandRow>
    );
  };
  const workRow = (item: TodayWorkItem) => {
    const id = `${item.kind}:${item.id}`;
    const waited = Math.max(0, Math.floor((now - Date.parse(item.at)) / 60000));
    return (
      <ExpandRow
        key={id}
        rowId={id}
        wide
        lead={shortWhen(item.at, now)}
        leadLabel={`Since ${formatAgo(item.at, now)}`}
        who={item.name}
        what={item.service}
        chip={item.kind === "message" ? "Reply" : item.kind === "quote" ? "Price" : "Book it"}
        tone={
          item.kind === "accepted"
            ? "good"
            : item.kind === "message" && waited > 240
              ? "urgent"
              : item.kind === "message" && waited > 60
                ? "watch"
                : "plain"
        }
        open={rows.isOpen(id)}
        onToggle={() => rows.toggle(id)}
      >
        <WorkCard
          item={item}
          now={now}
          offline={offline}
          onOpen={() => onOpenWork?.(item)}
          {...(onOpenCustomer ? { onOpenCustomer } : {})}
        />
      </ExpandRow>
    );
  };

  return (
    <PullToRefresh onRefresh={onRefresh} fetchedAt={fetchedAt}>
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
            <h1 className="min-w-0 text-3xl font-bold">
              {needs
                ? waitingLine(waitingTotal === undefined ? actionCount : waitingTotal)
                : "Today"}
            </h1>
            {help}
          </div>
          <p className="text-base text-section-dark-fg/70">
            {dateLine}
            {jobs &&
              ` · ${jobs.length === 0 ? "no jobs" : `${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}`} in the diary`}
          </p>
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
                <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
                {acceptedLine(acceptedCount)}
              </button>
            ) : (
              <p data-accepted-line className="text-lg font-semibold">
                {acceptedLine(acceptedCount)}
              </p>
            ))}
          {gaps.map((g) => (
            <p key={g} data-today-gap className="text-sm text-section-dark-fg/70">
              {g}
            </p>
          ))}
        </header>

        {watchProblem && (
          <p
            role="alert"
            data-watch-problem
            className="flex items-start gap-2 rounded-2xl border-2 border-red p-4 text-lg font-bold"
          >
            <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-red" aria-hidden />
            <span className="min-w-0">{watchProblem}</span>
          </p>
        )}
        {noticeProblem && (
          <p
            role="alert"
            data-notice-problem
            className="flex items-start gap-2 rounded-2xl border-2 border-red p-4 text-lg font-bold"
          >
            <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-red" aria-hidden />
            <span className="min-w-0">{noticeProblem}</span>
          </p>
        )}
        {unsavedProblem && (
          <section
            aria-label="Payments not saved in Wave"
            className="rounded-2xl border-2 border-red p-4"
          >
            <p className="flex items-start gap-2 text-lg font-bold" data-unsaved-line>
              <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-red" aria-hidden />
              <span className="min-w-0">{unsavedProblem}</span>
            </p>
            <button
              type="button"
              aria-expanded={showUnsaved}
              onClick={() => setShowUnsaved((v) => !v)}
              className="mt-2 min-h-12 w-full rounded-xl border-2 border-border-dark px-4 text-base font-semibold"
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
                      className="grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border-2 border-border-dark px-4 text-left text-lg"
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
            className="rounded-2xl border-2 border-red p-4"
          >
            <p className="flex items-start gap-2 text-lg font-bold">
              <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-red" aria-hidden />
              <span className="min-w-0">{problemLine}</span>
            </p>
            <button
              type="button"
              aria-expanded={showProblems}
              onClick={() => setShowProblems((v) => !v)}
              className="mt-2 min-h-12 w-full rounded-xl border-2 border-border-dark px-4 text-base font-semibold"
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
            className="rounded-2xl border-2 border-border-dark p-4"
          >
            <p className="text-lg font-semibold" data-booking-hold-line>
              {holdLine}
            </p>
            <button
              type="button"
              aria-expanded={showHolds}
              onClick={() => setShowHolds((v) => !v)}
              className="mt-2 min-h-12 w-full rounded-xl border-2 border-border-dark px-4 text-base font-semibold"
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
          <p className="text-sm text-section-dark-fg/60">
            Couldn't check whether every website booking came through. Pull down to try again.
          </p>
        )}

        {status === "error" && !needs && (
          <p className="rounded-2xl border-2 border-red p-4 text-lg">
            Couldn't load appointments. Pull down to try again.
          </p>
        )}

        <section aria-labelledby="needs-you" className="flex flex-col gap-4">
          <h2 id="needs-you" className="text-xl font-bold">
            Needs you
          </h2>
          {needs && entries.length === 0 && !requestGroups.elapsed?.length && (
            <div className="rounded-2xl border-2 border-success/60 bg-success/5 p-5 text-center">
              <CheckCircle2 className="mx-auto h-9 w-9 text-success" aria-hidden />
              <h3 className="mt-3 text-xl font-bold">You're clear — go work</h3>
              <p className="mt-2 text-base text-section-dark-fg/70">
                No recent requests, unanswered messages or quote work waiting.
              </p>
            </div>
          )}
          {entries.length > 0 && (
            <RowList label="Needs you">
              {entries.map((entry) =>
                entry.type === "request" ? requestRow(entry.r) : workRow(entry.item),
              )}
            </RowList>
          )}
          {requestGroups.elapsed && requestGroups.elapsed.length > 0 && (
            <section aria-labelledby="elapsed-requests" className="flex flex-col gap-3 pt-2">
              <h3 id="elapsed-requests" className="text-lg font-bold text-section-dark-fg/70">
                Missed — still needs a new time
              </h3>
              <RowList label="Missed">{requestGroups.elapsed.map(requestRow)}</RowList>
            </section>
          )}
          {requestGroups.hiddenStale > 0 && (
            <div className="rounded-xl border border-border-dark p-3 text-sm text-section-dark-fg/70">
              {requestGroups.hiddenStale} older missed{" "}
              {requestGroups.hiddenStale === 1 ? "request is" : "requests are"} kept in Waiting, not
              clogging Today.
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
                    wide
                    lead={fmtTime(j.startTime)}
                    leadLabel={`Starts ${fmtTime(j.startTime)}`}
                    who={j.name}
                    what={j.service}
                    chip={label.word}
                    tone={st === "now" ? "watch" : st === "done" ? "quiet" : "plain"}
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
                    <p className="text-sm text-section-dark-fg/70">
                      {j.vehicle ?? "Vehicle not given"}
                    </p>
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
                        className="mt-3 min-h-12 w-full rounded-xl border-2 border-border-dark px-4 text-base font-bold disabled:opacity-50"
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
          <div data-waiting-line className="border-t border-border-dark pt-4 text-lg font-semibold">
            {waitingLink}
          </div>
        )}
        {sheet && (
          <RequestSheet
            sheet={sheet}
            actions={undo.actions}
            offline={offline}
            onClose={() => setSheet(null)}
          />
        )}
        <DeclineUndoBar undo={undo} />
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
  const attention = useAttention();
  // Chase cards are a suggestion, not something waiting on him, so they carry no state.
  const key =
    item.kind === "message"
      ? itemKey.message(item.id, item.at)
      : item.kind === "quote"
        ? itemKey.quote(item.id)
        : item.kind === "accepted"
          ? itemKey.accepted(item.id)
          : null;
  const seen = key ? attention.stateOf(key) : null;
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
        ? `Build a quote for ${calledAs(item.name)}`
        : item.kind === "accepted"
          ? "See it on Money"
          : "Write a chase message";
  const first = calledAs(item.name);
  const fromWave = item.kind === "accepted" || item.kind === "chase";
  // What the button does, and that it sends nothing by itself.
  const caption =
    item.kind === "message"
      ? "Opens the conversation. Nothing is sent until you review it and tap Send."
      : item.kind === "quote"
        ? QUOTE_CAPTION
        : item.kind === "accepted"
          ? `No customer message is sent. Call ${first} to agree a day.`
          : `Opens a message to copy. Nothing is sent to ${first} from here.`;
  return (
    <article
      data-work={item.id}
      data-work-kind={item.kind}
      {...(seen ? { "data-attention": seen } : {})}
      onClickCapture={(e) => {
        if (key && (e.target as HTMLElement).closest("button,a")) attention.mark(key);
      }}
      className={`border-l-4 pl-3 ${tone}`}
    >
      <p className={`flex items-center gap-2 text-sm font-bold ${accepted ? "text-success" : ""}`}>
        {message ? (
          <MessageCircle className="h-4 w-4" aria-hidden />
        ) : (
          <FileText className="h-4 w-4" aria-hidden />
        )}
        {label}
        {seen && (
          <span className="font-normal text-section-dark-fg/60">· {ATTENTION_WORD[seen]}</span>
        )}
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
      {/* Wave keeps no car, so a card that came from Wave says nothing about one unless one was matched. */}
      {(item.vehicle || !fromWave) && (
        <p className="text-base text-section-dark-fg/70">
          {item.vehicle ?? (item.kind === "quote" ? "Vehicle not given" : NO_VEHICLE_ON_FILE)}
        </p>
      )}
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
      <p className="mt-1 text-sm text-section-dark-fg/60" data-button-caption>
        {caption}
      </p>
    </article>
  );
}
