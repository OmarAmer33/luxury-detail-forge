import { useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, Clock } from "lucide-react";
import { relativeSlot, slotState, sortByUrgency, type SlotState } from "@/lib/owner/urgency";
import type { OwnerRequest } from "@/lib/owner/types";
import { DURATION_CHIPS, parseCustomHours, type DurationChoice } from "@/lib/owner/durations";
import { addDays, formatAgo, formatMinutes, nyWall, slotsFor, timeOfDay } from "@/lib/owner/time";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { BigButton, BottomSheet, Chip } from "./OwnerShell";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";

export type RequestActions = {
  confirm: (r: OwnerRequest, choice: DurationChoice) => Promise<unknown>;
  reschedule: (
    r: OwnerRequest,
    to: { date: string; minutes: number; lengthMinutes: number },
  ) => Promise<unknown>;
  decline: (r: OwnerRequest) => Promise<unknown>;
};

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
  "min-h-14 rounded-xl border-2 border-border-dark bg-owner-field px-4 text-lg text-section-dark-fg";

export function RequestsView({
  requests,
  status,
  checkedAt,
  onRetry,
  actions,
  offline = false,
  onOpenCustomer,
}: {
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
  const sorted = requests ? sortByUrgency(requests, now) : undefined;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <div className="flex items-baseline gap-3">
        <h1 className="text-3xl font-bold">Requests</h1>
        {requests && (
          <span className="text-lg font-semibold text-section-dark-fg/70">
            {requests.length} waiting
          </span>
        )}
      </div>
      {status === "pending" && <p className="text-lg text-section-dark-fg/70">Loading requests…</p>}
      {status === "error" && (
        <div className="flex flex-col gap-3 rounded-2xl border-2 border-red p-4">
          <p className="text-lg">Couldn't load appointments.</p>
          {onRetry && (
            <BigButton variant="ghost" onClick={onRetry}>
              Try again
            </BigButton>
          )}
        </div>
      )}
      {requests && requests.length === 0 && (
        <section className="rounded-2xl border-2 border-success/60 bg-success/5 p-5 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-success" aria-hidden />
          <h2 className="mt-3 text-xl font-bold">No requests waiting</h2>
          <p className="mt-2 text-base text-section-dark-fg/70">You're all caught up.</p>
        </section>
      )}
      {sorted?.map((r) => (
        <RequestCard
          key={r.id}
          r={r}
          state={slotState(r.startTime, now)}
          now={now}
          offline={offline}
          onOpen={(kind) => setSheet({ kind, r })}
          {...(onOpenCustomer ? { onOpenCustomer } : {})}
        />
      ))}
      {sheet && (
        <RequestSheet
          sheet={sheet}
          actions={actions}
          offline={offline}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

export const STATE_LABEL: Record<SlotState, { word: string; Icon: typeof Clock; cls: string }> = {
  past: { word: "Missed", Icon: AlertTriangle, cls: "border border-border-dark" },
  soon: { word: "Soon", Icon: Clock, cls: "bg-star-gold text-section-dark" },
  later: {
    word: "Upcoming",
    Icon: CalendarClock,
    cls: "border border-border-dark text-section-dark-fg/80",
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
}: {
  r: OwnerRequest;
  state: SlotState;
  now: number;
  offline: boolean;
  onOpen: (kind: SheetKind) => void;
  onQuote?: (r: OwnerRequest) => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
}) {
  const label = STATE_LABEL[state];
  const when = relativeSlot(r.startTime, now);
  const recentlyMissed = state === "past" && now - Date.parse(r.startTime) <= 24 * 60 * 60 * 1000;
  const withinThreeHours = state === "soon" && Date.parse(r.startTime) - now <= 3 * 60 * 60 * 1000;
  const tone = recentlyMissed
    ? "border-red"
    : withinThreeHours
      ? "border-star-gold"
      : "border-border-dark";
  return (
    <article
      data-need={r.id}
      data-state={state}
      {...(r.clashesWith?.length ? { "data-clash": "true" } : {})}
      className={`flex min-w-0 flex-col gap-3 rounded-2xl border-2 p-4 ${r.clashesWith?.length ? "border-red" : tone}`}
    >
      {r.clashesWith && r.clashesWith.length > 0 && (
        <div role="group" aria-label="Clash" className="rounded-xl border-2 border-red p-3">
          <p className="flex items-center gap-2 text-lg font-bold">
            <AlertTriangle className="h-5 w-5 shrink-0 text-red" aria-hidden />
            Clash — this time is already taken
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {r.clashesWith.map((c) => (
              <li key={c.id} className="min-w-0 text-base">
                <span className="font-semibold break-words">{c.name}</span>
                <span className="block break-words text-section-dark-fg/80">
                  {c.service}
                  {c.vehicle ? ` · ${c.vehicle}` : ""}
                </span>
                <span className="block text-section-dark-fg/80">
                  {fmtSlot(c.startTime)} to {fmtClashEnd(c.startTime, c.endTime)}
                </span>
                <span className="block text-sm font-semibold">
                  {c.confirmed ? "Already confirmed in your diary" : "Also waiting on you"}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-section-dark-fg/70">
            Both are booked for the same time. Keep one and move or decline the other.
          </p>
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <span
          className={`inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold normal-case ${recentlyMissed ? "bg-red text-primary-foreground" : state === "soon" && !withinThreeHours ? "border border-border-dark" : label.cls}`}
        >
          <label.Icon className="h-4 w-4" aria-hidden />
          {label.word}
        </span>
        <span className="shrink-0 text-sm text-section-dark-fg/60">
          Asked {formatAgo(r.createdAt ?? r.startTime, now)}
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
      <p className="text-base text-section-dark-fg/70">{r.vehicle ?? "Vehicle not given"}</p>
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
          <p className="text-sm text-section-dark-fg/70">
            This time has gone by, so it can't be confirmed. Pick a new time.
          </p>
          <BigButton disabled={offline} onClick={() => onOpen("reschedule")}>
            Reschedule appointment
          </BigButton>
          <p className="-mt-2 text-sm text-section-dark-fg/60">No customer message is sent.</p>
        </>
      ) : (
        <>
          <BigButton disabled={offline} onClick={() => onOpen("confirm")}>
            Confirm appointment
          </BigButton>
          <p className="-mt-2 text-sm text-section-dark-fg/60">No customer message is sent.</p>
          <BigButton variant="ghost" disabled={offline} onClick={() => onOpen("reschedule")}>
            Reschedule appointment
          </BigButton>
          <p className="-mt-2 text-sm text-section-dark-fg/60">No customer message is sent.</p>
        </>
      )}
      {onQuote && (
        <BigButton variant="ghost" disabled={offline} onClick={() => onQuote(r)}>
          Build a quote for {r.name.split(" ")[0]}
        </BigButton>
      )}
      <div className="mt-3 border-t border-border-dark pt-3">
        <button
          type="button"
          disabled={offline}
          onClick={() => onOpen("decline")}
          className="min-h-14 w-full rounded-xl border-2 border-red/70 px-4 text-base font-bold text-red-soft disabled:opacity-50"
        >
          Decline request
          <span className="block text-xs font-normal">
            Deletes it · no customer message is sent
          </span>
        </button>
      </div>
    </article>
  );
}

function useRun(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(false);
    try {
      await fn();
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return { busy, failed, run };
}

function NoMessage({ name }: { name: string }) {
  return (
    <p className="my-4 rounded-xl border border-border-dark p-3 text-base text-section-dark-fg/80">
      Customer message: <strong>none</strong>. No text or email will be sent to {name}.
    </p>
  );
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
  const { busy, failed, run } = useRun(onClose);
  const [pick, setPick] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const customHours = parseCustomHours(custom);
  const choice: DurationChoice | null =
    pick === "Custom"
      ? customHours
        ? { kind: "hours", hours: customHours }
        : null
      : (DURATION_CHIPS.find((c) => c.label === pick)?.choice ?? null);
  return (
    <BottomSheet open title={`Confirm ${r.name}`} onClose={onClose}>
      <p className="mb-3 text-base text-section-dark-fg/70">
        {fmtSlot(r.startTime)} — how long is the job?
      </p>
      <p className="mb-3 text-base text-section-dark-fg/70">{r.vehicle ?? "Vehicle not given"}</p>
      <div className="mb-4 flex flex-wrap gap-2">
        {[...DURATION_CHIPS.map((c) => c.label), "Custom"].map((l) => (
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
      <NoMessage name={r.name} />
      {failed && <p className="mb-3 text-red-soft">Couldn't confirm. Try again.</p>}
      <BigButton
        disabled={!choice || busy || offline}
        onClick={() => choice && run(() => act(r, choice))}
      >
        {busy ? "Confirming…" : "Confirm appointment — no message sent"}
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
  const { busy, failed, run } = useRun(onClose);
  const today = nyWall(Date.now()).date;
  const days = Array.from({ length: 21 }, (_, i) => addDays(today, i)).filter(
    (d) => slotsFor(d).length,
  );
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const lengthMinutes = Math.max(
    30,
    Math.round((Date.parse(r.endTime) - Date.parse(r.startTime)) / 60000),
  );
  const dayLabel = (d: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(new Date(`${d}T12:00:00Z`));
  return (
    <BottomSheet open title={`Move ${r.name}`} onClose={onClose}>
      <p className="mb-3 text-base text-section-dark-fg/70">{r.vehicle ?? "Vehicle not given"}</p>
      <p className="mb-2 text-base text-section-dark-fg/70">Day</p>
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
          <p className="mb-2 text-base text-section-dark-fg/70">Time</p>
          <div className="mb-4 flex flex-wrap gap-2">
            {slotsFor(date).map((t) => (
              <Chip key={t} selected={slot === t} onClick={() => setSlot(t)}>
                {formatMinutes(t)}
              </Chip>
            ))}
          </div>
        </>
      )}
      <NoMessage name={r.name} />
      {failed && <p className="mb-3 text-red-soft">Couldn't move it — that time may be taken.</p>}
      <BigButton
        disabled={!date || slot === null || busy || offline}
        onClick={() =>
          date && slot !== null && run(() => act(r, { date, minutes: slot, lengthMinutes }))
        }
      >
        {busy ? "Saving…" : "Move appointment — no message sent"}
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
  return (
    <BottomSheet open title={`Decline ${r.name}?`} onClose={onClose}>
      <p className="mb-3 text-lg text-section-dark-fg/80">
        This permanently deletes {r.name}'s appointment for {fmtSlot(r.startTime)} and frees the
        time.
      </p>
      <NoMessage name={r.name} />
      {failed && <p className="mb-3 text-red-soft">Couldn't decline. Try again.</p>}
      <div className="flex flex-col gap-3">
        <BigButton onClick={onClose}>Keep request</BigButton>
        <BigButton variant="danger" disabled={busy || offline} onClick={() => run(() => act(r))}>
          {busy ? "Declining…" : `Delete ${r.name}'s request — no message sent`}
        </BigButton>
      </div>
    </BottomSheet>
  );
}
