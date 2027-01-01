import { declineOutcome } from "@/lib/owner/decline-undo";
import { appointmentEmailLine, tapSends } from "@/lib/owner/appointment-email";
import { useState } from "react";
import { calledAs } from "@/lib/owner/names";
import { ATTENTION_WORD, itemKey } from "@/lib/owner/attention";
import { useAttention } from "@/lib/owner/use-attention";
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, XCircle } from "lucide-react";
import { relativeSlot, slotState, sortByUrgency, type SlotState } from "@/lib/owner/urgency";
import type { OwnerRequest } from "@/lib/owner/types";
import { shownFailure, type CalendarAct } from "@/lib/owner/appointment-failure";
import {
  DURATION_CHIPS,
  parseCustomHours,
  usualLength,
  type DurationChoice,
} from "@/lib/owner/durations";
import {
  addDays,
  formatAgo,
  formatMinutes,
  nyInstant,
  nyWall,
  slotsFor,
  timeOfDay,
} from "@/lib/owner/time";
import {
  customerMessage,
  whenFromInstant,
  type MessageKind,
} from "@/lib/messaging/customer-messages";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { BigButton, BottomSheet, Chip } from "./OwnerShell";
import { CallButton } from "./CallButton";
import { matchesSearch, type ListSearch as ListSearchState } from "@/lib/owner/search";
import { ListSearch, activeFilter, useListSearch, type SearchFilter } from "./ListSearch";
import { CustomerName } from "./CustomerName";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";
import { DeclineUndoBar, useUndoableDecline } from "./DeclineUndo";

export type RequestActions = {
  confirm: (r: OwnerRequest, choice: DurationChoice) => Promise<unknown>;
  reschedule: (
    r: OwnerRequest,
    to: { date: string; minutes: number; choice: DurationChoice },
  ) => Promise<unknown>;
  /** "called": he rang them. "text": send the decline text, then remove. */
  decline: (r: OwnerRequest, how: "called" | "text") => Promise<unknown>;
};

/** Under every button that opens the quote builder. */
export const QUOTE_CAPTION = "Opens the quote builder. Nothing is sent until you review it.";

/** Under Confirm and Reschedule: what the customer gets. The email always goes. */
export function textCaption(r: OwnerRequest): string {
  const first = calledAs(r.name);
  if (r.textState === "ready") return `${first} gets a text and an email.`;
  if (r.textState === "held")
    return `No text goes to ${first}: test mode is on. They still get an email.`;
  return `No text goes to ${first}. They still get an email.`;
}

/**
 * When a text was due to go with this action and didn't: "held" when the test
 * list held it back (a choice, said as one), "failed" when it was tried and
 * did not go. Null when nothing was missed.
 */
export function textMissed(r: OwnerRequest, result: unknown): "held" | "failed" | null {
  if (r.textState !== "ready") return null;
  const text = (result as { text?: { sent?: boolean; reason?: string } } | null)?.text;
  if (!text || text.sent !== false || text.reason === "already_sent") return null;
  return text.reason === "held_back" ? "held" : "failed";
}

/** End of a clashing job: just the time on the same day, the full date otherwise. */
function fmtClashEnd(startIso: string, endIso: string) {
  const sameDay = nyWall(Date.parse(startIso)).date === nyWall(Date.parse(endIso)).date;
  return sameDay ? timeOfDay(Date.parse(endIso)) : fmtSlot(endIso);
}

export function fmtSlot(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

const fieldClass =
  "min-h-14 rounded-xl border-2 border-app-line bg-app-surface px-4 text-lg text-app-text";

export function RequestsView({
  requests,
  status,
  checkedAt,
  onRetry,
  actions,
  offline = false,
  onOpenCustomer,
  search: searchProp,
  onSearch,
}: {
  /** Search kept in the address by the route; without it the screen keeps its own. */
  search?: ListSearchState;
  onSearch?: (next: ListSearchState) => void;
  offline?: boolean;
  onOpenCustomer?: (customer: CustomerRef) => void;
  requests: OwnerRequest[] | undefined;
  status: "pending" | "error" | "success";
  checkedAt: number | null;
  onRetry?: () => void;
  actions: RequestActions;
}) {
  const [sheet, setSheet] = useState<{
    kind: "confirm" | "reschedule" | "decline";
    r: OwnerRequest;
  } | null>(null);
  const now = useLiveClock(checkedAt);
  const undo = useUndoableDecline(actions);
  const shown = requests?.filter((r) => !undo.hides(r.id));
  // "N waiting" is always the real total. A search only narrows the list under it.
  const [search, setSearch] = useListSearch(searchProp, onSearch);
  const filters: SearchFilter[] = (["soon", "later", "past"] as const).map((id) => ({
    id,
    label: STATE_LABEL[id].word,
    count: (shown ?? []).filter((r) => slotState(r.startTime, now) === id).length,
  }));
  const filter = activeFilter(search, filters);
  const matched = shown?.filter((r) => matchesSearch(search.q, r));
  const listed = matched?.filter((r) => !filter || slotState(r.startTime, now) === filter.id);
  const sorted = listed ? sortByUrgency(listed, now) : undefined;
  const ahead = sorted?.filter((r) => slotState(r.startTime, now) !== "past");
  const elapsed = sorted?.filter((r) => slotState(r.startTime, now) === "past");
  const card = (r: OwnerRequest) => (
    <RequestCard
      key={r.id}
      r={r}
      state={slotState(r.startTime, now)}
      now={now}
      offline={offline}
      onOpen={(kind) => setSheet({ kind, r })}
      {...(onOpenCustomer ? { onOpenCustomer } : {})}
    />
  );

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <div className="flex items-baseline gap-3">
        <h1 className="text-3xl font-bold">Requests</h1>
        {shown && (
          <span className="text-lg font-semibold text-app-muted">{shown.length} waiting</span>
        )}
      </div>
      {shown && listed && matched && (
        <div className="-mt-4">
          <ListSearch
            screen="Requests"
            search={search}
            onChange={setSearch}
            filters={filters}
            shown={listed.length}
            total={shown.length}
            elsewhere={matched.length - listed.length}
            one="request"
            many="requests"
          />
        </div>
      )}
      {status === "pending" && <p className="text-lg text-app-muted">Loading requests…</p>}
      {status === "error" && (
        <div className="flex flex-col gap-3 rounded-2xl border-2 border-app-red p-4">
          <p className="text-lg">Couldn't load appointments.</p>
          {onRetry && (
            <BigButton variant="ghost" onClick={onRetry}>
              Try again
            </BigButton>
          )}
        </div>
      )}
      {shown && shown.length === 0 && (
        <section className="rounded-2xl border-2 border-app-green/60 bg-app-green/5 p-5 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-app-green" aria-hidden />
          <h2 className="mt-3 text-xl font-bold">No requests waiting</h2>
          <p className="mt-2 text-base text-app-muted">You're all caught up.</p>
        </section>
      )}
      {ahead?.map(card)}
      {elapsed && elapsed.length > 0 && (
        <section
          aria-labelledby="elapsed-requests"
          className={`flex flex-col gap-4 ${ahead?.length ? "border-t border-app-line pt-4" : ""}`}
        >
          <h2 id="elapsed-requests" className="text-lg font-bold text-app-muted">
            Missed — still needs a new time
          </h2>
          {elapsed.map(card)}
        </section>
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
  );
}

export const STATE_LABEL: Record<SlotState, { word: string; Icon: typeof Clock; cls: string }> = {
  past: { word: "Missed", Icon: AlertTriangle, cls: "border border-app-line" },
  soon: { word: "Soon", Icon: Clock, cls: "bg-app-gold text-app-on-gold" },
  later: {
    word: "Upcoming",
    Icon: CalendarClock,
    cls: "border border-app-line text-app-muted",
  },
};

export type SheetKind = "confirm" | "reschedule" | "decline";

/** Opens the action sheet for one request. Shared by Requests and Today. */
export function RequestSheet({
  sheet,
  actions,
  offline,
  onClose,
}: {
  sheet: { kind: SheetKind; r: OwnerRequest };
  actions: RequestActions;
  offline: boolean;
  onClose: () => void;
}) {
  if (sheet.kind === "confirm")
    return <ConfirmSheet r={sheet.r} onClose={onClose} act={actions.confirm} offline={offline} />;
  if (sheet.kind === "reschedule")
    return (
      <RescheduleSheet r={sheet.r} onClose={onClose} act={actions.reschedule} offline={offline} />
    );
  return <DeclineSheet r={sheet.r} onClose={onClose} act={actions.decline} offline={offline} />;
}

export function RequestCard({
  r,
  state,
  now,
  offline,
  onOpen,
  onQuote,
  onOpenCustomer,
  embedded = false,
}: {
  /** Shown under its own row, which already carries the state and the wait: no frame, no repeat. */
  embedded?: boolean;
  r: OwnerRequest;
  state: SlotState;
  now: number;
  offline: boolean;
  onOpen: (kind: SheetKind) => void;
  onQuote?: (r: OwnerRequest) => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
}) {
  const label = STATE_LABEL[state];
  const attention = useAttention();
  const key = itemKey.request(r.id);
  const seen = attention.stateOf(key);
  const when = relativeSlot(r.startTime, now);
  const recentlyMissed = state === "past" && now - Date.parse(r.startTime) <= 24 * 60 * 60 * 1000;
  const withinThreeHours = state === "soon" && Date.parse(r.startTime) - now <= 3 * 60 * 60 * 1000;
  const tone = recentlyMissed
    ? "border-app-red"
    : withinThreeHours
      ? "border-app-gold"
      : "border-app-line";
  return (
    <article
      data-need={r.id}
      data-state={state}
      {...(seen ? { "data-attention": seen } : {})}
      // Any button or link on the card counts as him opening it. Just being on screen does not.
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest("button,a")) attention.mark(key);
      }}
      {...(r.clashesWith?.length ? { "data-clash": "true" } : {})}
      className={`flex min-w-0 flex-col gap-3 ${embedded ? "" : `rounded-2xl border-2 p-4 ${r.clashesWith?.length ? "border-app-red" : tone}`}`}
    >
      {r.clashesWith && r.clashesWith.length > 0 && (
        <div role="group" aria-label="Clash" className="rounded-xl border-2 border-app-red p-3">
          <p className="flex items-center gap-2 text-lg font-bold">
            <AlertTriangle className="h-5 w-5 shrink-0 text-app-red-text" aria-hidden />
            Clash — this time is already taken
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {r.clashesWith.map((c) => (
              <li key={c.id} className="min-w-0 text-base">
                <span className="font-semibold break-words">{c.name}</span>
                <span className="block break-words text-app-muted">
                  {c.service}
                  {c.vehicle ? ` · ${c.vehicle}` : ""}
                </span>
                <span className="block text-app-muted">
                  {fmtSlot(c.startTime)} to {fmtClashEnd(c.startTime, c.endTime)}
                </span>
                <span className="block text-sm font-semibold">
                  {c.confirmed ? "Already confirmed in your CRM" : "Also waiting on you"}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-app-muted">
            Both are booked for the same time. Keep one and move or decline the other.
          </p>
        </div>
      )}
      <div
        className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 ${embedded ? "hidden" : ""}`}
      >
        <span
          className={`inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold normal-case ${recentlyMissed ? "bg-app-red text-app-on-red" : state === "soon" && !withinThreeHours ? "border border-app-line" : label.cls}`}
        >
          <label.Icon className="h-4 w-4" aria-hidden />
          {label.word}
        </span>
        <span className="shrink-0 text-sm text-app-muted">
          Asked {formatAgo(r.createdAt ?? r.startTime, now)}
          {seen && ` · ${ATTENTION_WORD[seen]}`}
        </span>
      </div>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <CustomerName
          customer={customerRef(r)}
          {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
          disabled={offline}
          className="min-w-0 text-xl"
        />
        <CallButton name={r.name} phone={r.phone} />
      </div>
      <p className="text-lg break-words">{r.service}</p>
      <p className="text-base text-app-muted">{r.vehicle ?? "Vehicle not given"}</p>
      <div>
        <p
          className={`text-lg font-semibold ${state === "past" ? "line-through decoration-2" : ""}`}
        >
          {fmtSlot(r.startTime)}
        </p>
        <p className="text-base font-semibold">
          {state === "past"
            ? `Requested time passed ${when === "now" ? "just now" : when}`
            : `Starts ${when}`}
        </p>
      </div>
      {state === "past" ? (
        <>
          <p className="text-sm text-app-muted">
            This time has gone by, so it can't be confirmed. Pick a new time.
          </p>
          <BigButton disabled={offline} onClick={() => onOpen("reschedule")}>
            Reschedule appointment
          </BigButton>
          <p className="-mt-2 text-sm text-app-muted">{textCaption(r)}</p>
        </>
      ) : (
        <>
          <BigButton disabled={offline} onClick={() => onOpen("confirm")}>
            Confirm appointment
          </BigButton>
          <p className="-mt-2 text-sm text-app-muted">{textCaption(r)}</p>
          <BigButton variant="ghost" disabled={offline} onClick={() => onOpen("reschedule")}>
            Reschedule appointment
          </BigButton>
          <p className="-mt-2 text-sm text-app-muted">{textCaption(r)}</p>
        </>
      )}
      {onQuote && (
        <>
          <BigButton variant="ghost" disabled={offline} onClick={() => onQuote(r)}>
            Build a quote for {calledAs(r.name)}
          </BigButton>
          <p className="-mt-2 text-sm text-app-muted">{QUOTE_CAPTION}</p>
        </>
      )}
      <div className="mt-3 border-t border-app-line pt-3">
        <button
          type="button"
          disabled={offline}
          onClick={() => onOpen("decline")}
          className="min-h-14 w-full rounded-xl border-2 border-app-red/70 px-4 py-2 text-lg font-bold text-app-red-text disabled:opacity-50"
        >
          <span className="flex items-center justify-center gap-2">
            <XCircle className="h-5 w-5 shrink-0" aria-hidden /> Decline request
          </span>
          <span className="block text-sm font-normal">You call them or text them first</span>
        </button>
      </div>
    </article>
  );
}

function useRun(onClose: () => void, act: CalendarAct = "decline") {
  const [busy, setBusy] = useState(false);
  /** The sentence to show: what the calendar answered, or that the reason is not known. */
  const [failed, setFailed] = useState<string | null>(null);
  /** Runs the action. Closes on success unless `stayOpen` says the result needs showing. */
  const run = async (fn: () => Promise<unknown>, stayOpen?: (result: unknown) => boolean) => {
    setBusy(true);
    setFailed(null);
    try {
      const result = await fn();
      if (!stayOpen?.(result)) onClose();
    } catch (e) {
      setFailed(shownFailure(act, e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, failed, run };
}

const VERB: Record<"confirmed" | "rescheduled" | "declined", string> = {
  confirmed: "confirm",
  rescheduled: "move it",
  declined: "send it",
};

/** Says exactly what the customer will receive, before he taps. */
function TextNote({
  r,
  kind,
  body,
}: {
  r: OwnerRequest;
  kind: keyof typeof VERB;
  body: string | null;
}) {
  const first = calledAs(r.name);
  if (r.textState === "ready")
    return (
      <div className="my-4 rounded-xl border-2 border-app-gold p-3 text-base">
        <p className="font-semibold">
          {first} gets this text when you {VERB[kind]}:
        </p>
        <p className="mt-2 whitespace-pre-wrap break-words text-app-muted">
          {body ?? "Pick the day, time and length to see it."}
        </p>
        <p className="mt-3 text-app-muted">{appointmentEmailLine(first, true)}</p>
      </div>
    );
  const why =
    r.textState === "no_consent"
      ? `${first} didn't tick the box for booking texts. Call if they need to know.`
      : r.textState === "no_phone"
        ? "There's no mobile number on file."
        : r.textState === "held"
          ? `Test mode is on, so the text to ${first} is held back. Call if they need to know.`
          : "Texting customers is switched off.";
  return (
    <div className="my-4 rounded-xl border border-app-line p-3 text-base text-app-muted">
      <p>
        No text goes to {r.name}. {why}
      </p>
      <p className="mt-2 font-semibold text-app-text">{appointmentEmailLine(first, false)}</p>
      {r.textState !== "no_consent" && r.textState !== "no_phone" && body && (
        <details className="mt-2">
          <summary className="min-h-10 cursor-pointer py-2 font-semibold">
            {r.textState === "held"
              ? "See the text they'd get if their number were on the list"
              : "See the text they'd get once it's on"}
          </summary>
          <p className="mt-1 whitespace-pre-wrap break-words">{body}</p>
        </details>
      )}
    </div>
  );
}

/** Shown when the appointment was saved but the customer's text didn't go. */
function TextMissed({
  r,
  done,
  why,
  onClose,
}: {
  r: OwnerRequest;
  done: string;
  why: "held" | "failed";
  onClose: () => void;
}) {
  const first = calledAs(r.name);
  return (
    <div role="alert" className="flex flex-col gap-3">
      <p className="text-lg font-semibold">{done}</p>
      <p className="text-lg">
        {why === "held"
          ? `No text went to ${first}: test mode held it back. Call so they know.`
          : `The text to ${first} didn't send. Call so they know.`}
      </p>
      {r.phone && (
        <a
          href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}
          className="flex min-h-14 items-center justify-center rounded-xl bg-app-text px-4 text-lg font-bold text-app-bg"
        >
          Call {first} · {r.phone}
        </a>
      )}
      <BigButton variant="ghost" onClick={onClose}>
        Done
      </BigButton>
    </div>
  );
}

function LengthPicker({
  pick,
  setPick,
  custom,
  setCustom,
  keep,
}: {
  pick: string | null;
  setPick: (l: string) => void;
  custom: string;
  setCustom: (v: string) => void;
  /** Label of a "keep the current length" chip, when the job already has a real one. */
  keep?: string;
}) {
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        {[...(keep ? [keep] : []), ...DURATION_CHIPS.map((c) => c.label), "Custom"].map((l) => (
          <Chip key={l} selected={pick === l} onClick={() => setPick(l)}>
            {l}
          </Chip>
        ))}
      </div>
      {pick === "Custom" && (
        <label className="mb-4 flex flex-col gap-2 text-lg">
          Hours
          <input
            inputMode="decimal"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            className={fieldClass}
          />
        </label>
      )}
    </>
  );
}

function pickedChoice(pick: string | null, custom: string): DurationChoice | null {
  if (pick === "Custom") {
    const hours = parseCustomHours(custom);
    return hours ? { kind: "hours", hours } : null;
  }
  return DURATION_CHIPS.find((c) => c.label === pick)?.choice ?? null;
}

function previewText(
  kind: Extract<MessageKind, "confirmed" | "rescheduled" | "declined">,
  r: OwnerRequest,
  startMs: number,
  length?: DurationChoice,
): string {
  return customerMessage(kind, {
    name: r.name,
    service: r.service,
    when: whenFromInstant(startMs),
    ...(length ? { length } : {}),
  });
}

function ConfirmSheet({
  r,
  onClose,
  act,
  offline,
}: {
  r: OwnerRequest;
  onClose: () => void;
  act: RequestActions["confirm"];
  offline: boolean;
}) {
  const { busy, failed, run } = useRun(onClose, "confirm");
  const [pick, setPick] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const [missed, setMissed] = useState<"held" | "failed" | null>(null);
  const choice = pickedChoice(pick, custom);
  const texts = r.textState === "ready";
  if (missed)
    return (
      <BottomSheet open title={`${r.name} is confirmed`} onClose={onClose}>
        <TextMissed r={r} done="The appointment is confirmed." why={missed} onClose={onClose} />
      </BottomSheet>
    );
  return (
    <BottomSheet open title={`Confirm ${r.name}`} onClose={onClose}>
      <p className="mb-3 text-base text-app-muted">{fmtSlot(r.startTime)} — how long is the job?</p>
      <p className="mb-3 text-base text-app-muted">{r.vehicle ?? "Vehicle not given"}</p>
      {usualLength(r.service) && (
        <p data-usual-length className="mb-3 text-base font-semibold">
          {usualLength(r.service)}
        </p>
      )}
      <LengthPicker pick={pick} setPick={setPick} custom={custom} setCustom={setCustom} />
      <TextNote
        r={r}
        kind="confirmed"
        body={choice ? previewText("confirmed", r, Date.parse(r.startTime), choice) : null}
      />
      {failed && (
        <p data-act-failed role="alert" className="mb-3 text-app-red-text">
          {failed}
        </p>
      )}
      <BigButton
        disabled={!choice || busy || offline}
        onClick={() =>
          choice &&
          run(
            () => act(r, choice),
            (result) => {
              const m = textMissed(r, result);
              if (m) setMissed(m);
              return m !== null;
            },
          )
        }
      >
        {busy ? "Confirming…" : `Confirm appointment — ${tapSends(calledAs(r.name), texts)}`}
      </BigButton>
    </BottomSheet>
  );
}

function RescheduleSheet({
  r,
  onClose,
  act,
  offline,
}: {
  r: OwnerRequest;
  onClose: () => void;
  act: RequestActions["reschedule"];
  offline: boolean;
}) {
  const { busy, failed, run } = useRun(onClose, "move");
  const today = nyWall(Date.now()).date;
  const days = Array.from({ length: 21 }, (_, i) => addDays(today, i)).filter(
    (d) => slotsFor(d).length,
  );
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const [missed, setMissed] = useState<"held" | "failed" | null>(null);
  // A request still carries the website's 30-minute placeholder; anything
  // longer is a real length he already set, so offer to keep it.
  const currentMinutes = Math.round((Date.parse(r.endTime) - Date.parse(r.startTime)) / 60000);
  const keep =
    currentMinutes > 30
      ? `Keep ${currentMinutes % 60 === 0 ? `${currentMinutes / 60}h` : `${Math.round(currentMinutes / 6) / 10}h`}`
      : undefined;
  const choice: DurationChoice | null =
    keep && pick === keep
      ? { kind: "hours", hours: currentMinutes / 60 }
      : pickedChoice(pick, custom);
  const texts = r.textState === "ready";
  const dayLabel = (d: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(new Date(`${d}T12:00:00Z`));
  if (missed)
    return (
      <BottomSheet open title={`${r.name} is moved`} onClose={onClose}>
        <TextMissed
          r={r}
          done="The appointment is moved and confirmed."
          why={missed}
          onClose={onClose}
        />
      </BottomSheet>
    );
  return (
    <BottomSheet open title={`Move ${r.name}`} onClose={onClose}>
      <p className="mb-3 text-base text-app-muted">{r.vehicle ?? "Vehicle not given"}</p>
      <p className="mb-2 text-base text-app-muted">Day</p>
      <div className="mb-4 flex flex-wrap gap-2">
        {days.map((d) => (
          <Chip
            key={d}
            selected={date === d}
            onClick={() => {
              setDate(d);
              setSlot(null);
            }}
          >
            {dayLabel(d)}
          </Chip>
        ))}
      </div>
      {date && (
        <>
          <p className="mb-2 text-base text-app-muted">Time</p>
          <div className="mb-4 flex flex-wrap gap-2">
            {slotsFor(date).map((t) => (
              <Chip key={t} selected={slot === t} onClick={() => setSlot(t)}>
                {formatMinutes(t)}
              </Chip>
            ))}
          </div>
        </>
      )}
      <p className="mb-2 text-base text-app-muted">How long is the job?</p>
      {usualLength(r.service) && (
        <p data-usual-length className="mb-3 text-base font-semibold">
          {usualLength(r.service)}
        </p>
      )}
      <LengthPicker
        pick={pick}
        setPick={setPick}
        custom={custom}
        setCustom={setCustom}
        {...(keep ? { keep } : {})}
      />
      <p className="mb-2 text-base text-app-muted">Moving it also confirms it at the new time.</p>
      <TextNote
        r={r}
        kind="rescheduled"
        body={date && slot !== null ? previewText("rescheduled", r, nyInstant(date, slot)) : null}
      />
      {failed && (
        <p data-act-failed role="alert" className="mb-3 text-app-red-text">
          {failed}
        </p>
      )}
      <BigButton
        disabled={!date || slot === null || !choice || busy || offline}
        onClick={() =>
          date &&
          slot !== null &&
          choice &&
          run(
            () => act(r, { date, minutes: slot, choice }),
            (result) => {
              const m = textMissed(r, result);
              if (m) setMissed(m);
              return m !== null;
            },
          )
        }
      >
        {busy ? "Saving…" : `Move appointment — ${tapSends(calledAs(r.name), texts)}`}
      </BigButton>
    </BottomSheet>
  );
}

function DeclineSheet({
  r,
  onClose,
  act,
  offline,
}: {
  r: OwnerRequest;
  onClose: () => void;
  act: RequestActions["decline"];
  offline: boolean;
}) {
  const { busy, failed, run } = useRun(onClose);
  const [called, setCalled] = useState(false);
  const [textFailed, setTextFailed] = useState<"held" | "failed" | null>(null);
  const first = calledAs(r.name);
  const canText = r.textState === "ready";
  const body = previewText("declined", r, Date.parse(r.startTime));
  const whyNoText =
    r.textState === "no_consent"
      ? `${first} didn't tick the box for booking texts, so call instead.`
      : r.textState === "no_phone"
        ? "There's no mobile number on file."
        : r.textState === "held"
          ? `Test mode is on, so no text can go to ${first}. Call instead.`
          : "Texting customers is switched off, so call instead.";
  return (
    <BottomSheet open title={`Decline ${r.name}?`} onClose={onClose}>
      <p className="mb-3 text-base text-app-muted">
        {r.vehicle ?? "Vehicle not given"} · {r.service}
      </p>
      <p className="mb-3 text-lg text-app-muted">
        Don't leave {first} waiting to hear. Call, or send the text below. The request for{" "}
        {fmtSlot(r.startTime)} stays here until you do one.
      </p>
      {failed && <p className="mb-3 text-app-red-text">Couldn't decline. Try again.</p>}
      {textFailed && (
        <p role="alert" className="mb-3 rounded-xl border-2 border-app-red p-3 text-lg">
          {textFailed === "held"
            ? `No text went to ${first}: test mode held it back, so nothing was removed. Call ${first} instead.`
            : `The text didn't send, so nothing was removed. Call ${first} instead.`}
        </p>
      )}
      <div className="flex flex-col gap-3">
        {r.phone ? (
          <>
            <a
              href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}
              onClick={() => setCalled(true)}
              className="flex min-h-14 items-center justify-center rounded-xl bg-app-text px-4 text-lg font-bold text-app-bg"
            >
              Call {first} · {r.phone}
            </a>
            {called ? (
              <BigButton
                variant="danger"
                disabled={busy || offline}
                onClick={() => run(() => act(r, "called"))}
              >
                {busy ? "Removing…" : `I've called ${first} — remove the request`}
              </BigButton>
            ) : (
              <button
                type="button"
                onClick={() => setCalled(true)}
                className="min-h-12 text-base font-semibold underline underline-offset-4"
              >
                I've already called {first}
              </button>
            )}
          </>
        ) : (
          <>
            <p className="text-base text-app-muted">
              No phone number on file, so {first} can't be called or texted from here.
            </p>
            <BigButton
              variant="danger"
              disabled={busy || offline}
              onClick={() => run(() => act(r, "called"))}
            >
              {busy ? "Removing…" : "Remove the request anyway"}
            </BigButton>
          </>
        )}
        <div className="rounded-xl border border-app-line p-3">
          <p className="text-base font-semibold">Or send this text</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-base text-app-muted">{body}</p>
          {!canText && <p className="mt-2 text-base text-app-muted">{whyNoText}</p>}
          <div className="mt-3">
            <BigButton
              variant="ghost"
              disabled={!canText || busy || offline || textFailed !== null}
              onClick={() =>
                run(
                  () => act(r, "text"),
                  (result) => {
                    const out = declineOutcome(result);
                    if (out !== "done") setTextFailed(out === "text_held" ? "held" : "failed");
                    return out !== "done";
                  },
                )
              }
            >
              {busy ? "Sending…" : `Text ${first} and remove the request`}
            </BigButton>
          </div>
        </div>
        <p className="text-sm text-app-muted">
          After either one you get a few seconds to undo before anything is removed or sent.
        </p>
        <BigButton variant="ghost" onClick={onClose}>
          Keep request
        </BigButton>
      </div>
    </BottomSheet>
  );
}
