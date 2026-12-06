import { useEffect, useState } from "react";
import { AlertTriangle, CalendarClock, Clock } from "lucide-react";
import { relativeSlot, slotState, sortByUrgency, type SlotState } from "@/lib/owner/urgency";
import type { OwnerRequest } from "@/lib/owner/types";
import { DURATION_CHIPS, parseCustomHours, type DurationChoice } from "@/lib/owner/durations";
import { addDays, formatMinutes, nyWall, slotsFor } from "@/lib/owner/time";
import { BigButton, BottomSheet, Chip } from "./OwnerShell";

export type RequestActions = {
  confirm: (r: OwnerRequest, choice: DurationChoice) => Promise<unknown>;
  reschedule: (
    r: OwnerRequest,
    to: { date: string; minutes: number; lengthMinutes: number },
  ) => Promise<unknown>;
  decline: (r: OwnerRequest) => Promise<unknown>;
};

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

function age(iso: string | null) {
  if (!iso) return "";
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (min < 60) return min < 2 ? "just now" : `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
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
}: {
  offline?: boolean;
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
  const close = () => setSheet(null);
  // Starts from the load time so server and browser render the same text, then ticks.
  const [now, setNow] = useState(() => checkedAt ?? 0);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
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
        <div className="flex flex-col gap-3">
          <p className="text-lg text-red-soft">Couldn't load appointments.</p>
          {onRetry && (
            <BigButton variant="ghost" onClick={onRetry}>
              Try again
            </BigButton>
          )}
        </div>
      )}
      {requests && requests.length === 0 && (
        <p className="text-lg text-section-dark-fg/70">
          No requests waiting. You're all caught up.
        </p>
      )}
      {sorted?.map((r) => (
        <RequestCard
          key={r.id}
          r={r}
          state={slotState(r.startTime, now)}
          now={now}
          offline={offline}
          onOpen={(kind) => setSheet({ kind, r })}
        />
      ))}
      {sheet && <RequestSheet sheet={sheet} actions={actions} offline={offline} onClose={close} />}
    </div>
  );
}

export const STATE_LABEL: Record<SlotState, { word: string; Icon: typeof Clock; cls: string }> = {
  past: { word: "Missed", Icon: AlertTriangle, cls: "bg-red text-primary-foreground" },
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

function RequestCard({
  r,
  state,
  now,
  offline,
  onOpen,
}: {
  r: OwnerRequest;
  state: SlotState;
  now: number;
  offline: boolean;
  onOpen: (kind: "confirm" | "reschedule" | "decline") => void;
}) {
  const label = STATE_LABEL[state];
  const when = relativeSlot(r.startTime, now);
  return (
    <article
      data-state={state}
      className={`flex min-w-0 flex-col gap-3 rounded-2xl border-2 p-4 ${state === "past" ? "border-red" : state === "soon" ? "border-star-gold" : "border-border-dark"}`}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <span
          className={`inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold uppercase tracking-wide ${label.cls}`}
        >
          <label.Icon className="h-4 w-4" aria-hidden />
          {label.word}
        </span>
        <span className="shrink-0 text-sm text-section-dark-fg/60">Asked {age(r.createdAt)}</span>
      </div>
      <h2 className="min-w-0 text-xl font-bold break-words">{r.name}</h2>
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
      {r.phone && (
        <a href={`tel:${r.phone}`} className="w-fit text-base text-section-dark-fg/80 underline">
          {r.phone}
        </a>
      )}
      {state === "past" ? (
        <>
          <p className="text-sm text-section-dark-fg/70">
            This time has gone by, so it can't be confirmed. Pick a new time.
          </p>
          <BigButton disabled={offline} onClick={() => onOpen("reschedule")}>
            Reschedule
          </BigButton>
        </>
      ) : (
        <>
          <BigButton disabled={offline} onClick={() => onOpen("confirm")}>
            Confirm
          </BigButton>
          <BigButton variant="ghost" disabled={offline} onClick={() => onOpen("reschedule")}>
            Reschedule
          </BigButton>
        </>
      )}
      <div className="mt-5 border-t border-border-dark pt-3">
        <button
          type="button"
          disabled={offline}
          onClick={() => onOpen("decline")}
          className="py-1 text-sm disabled:opacity-50 text-section-dark-fg/60 underline underline-offset-4"
        >
          Decline request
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
      {failed && <p className="mb-3 text-red-soft">Couldn't confirm. Try again.</p>}
      <BigButton
        disabled={!choice || busy || offline}
        onClick={() => choice && run(() => act(r, choice))}
      >
        {busy ? "Confirming…" : "Confirm"}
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
      {failed && <p className="mb-3 text-red-soft">Couldn't move it — that time may be taken.</p>}
      <BigButton
        disabled={!date || slot === null || busy || offline}
        onClick={() =>
          date && slot !== null && run(() => act(r, { date, minutes: slot, lengthMinutes }))
        }
      >
        {busy ? "Saving…" : "Move appointment"}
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
      <p className="mb-4 text-lg text-section-dark-fg/80">
        This removes the appointment for {fmtSlot(r.startTime)} and frees the time.
      </p>
      {failed && <p className="mb-3 text-red-soft">Couldn't decline. Try again.</p>}
      <div className="flex flex-col gap-3">
        <BigButton variant="danger" disabled={busy || offline} onClick={() => run(() => act(r))}>
          {busy ? "Declining…" : "Yes, decline"}
        </BigButton>
        <BigButton variant="ghost" onClick={onClose}>
          Keep it
        </BigButton>
      </div>
    </BottomSheet>
  );
}
