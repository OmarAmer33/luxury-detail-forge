import { useState } from "react";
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
  onRetry,
  actions,
}: {
  requests: OwnerRequest[] | undefined;
  status: "pending" | "error" | "success";
  onRetry?: () => void;
  actions: RequestActions;
}) {
  const [sheet, setSheet] = useState<{
    kind: "confirm" | "reschedule" | "decline";
    r: OwnerRequest;
  } | null>(null);
  const close = () => setSheet(null);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <h1 className="text-3xl font-bold">Requests</h1>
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
      {requests?.map((r) => (
        <article
          key={r.id}
          className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border-dark p-4"
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
            <h2 className="min-w-0 text-xl font-bold break-words">{r.name}</h2>
            <span className="shrink-0 pt-1 text-sm text-section-dark-fg/60">
              {age(r.createdAt)}
            </span>
          </div>
          <p className="text-lg break-words">{r.service}</p>
          <p className="text-base text-section-dark-fg/70">{r.vehicle ?? "Vehicle not given"}</p>
          <p className="text-lg font-semibold">{fmtSlot(r.startTime)}</p>
          {r.phone && (
            <a href={`tel:${r.phone}`} className="text-base text-section-dark-fg/80 underline">
              {r.phone}
            </a>
          )}
          <BigButton onClick={() => setSheet({ kind: "confirm", r })}>Confirm</BigButton>
          <div className="grid grid-cols-2 gap-3">
            <BigButton variant="ghost" onClick={() => setSheet({ kind: "reschedule", r })}>
              Reschedule
            </BigButton>
            <BigButton variant="danger" onClick={() => setSheet({ kind: "decline", r })}>
              Decline
            </BigButton>
          </div>
        </article>
      ))}
      {sheet?.kind === "confirm" && (
        <ConfirmSheet r={sheet.r} onClose={close} act={actions.confirm} />
      )}
      {sheet?.kind === "reschedule" && (
        <RescheduleSheet r={sheet.r} onClose={close} act={actions.reschedule} />
      )}
      {sheet?.kind === "decline" && (
        <DeclineSheet r={sheet.r} onClose={close} act={actions.decline} />
      )}
    </div>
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
}: {
  r: OwnerRequest;
  onClose: () => void;
  act: RequestActions["confirm"];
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
      <BigButton disabled={!choice || busy} onClick={() => choice && run(() => act(r, choice))}>
        {busy ? "Confirming…" : "Confirm"}
      </BigButton>
    </BottomSheet>
  );
}

function RescheduleSheet({
  r,
  onClose,
  act,
}: {
  r: OwnerRequest;
  onClose: () => void;
  act: RequestActions["reschedule"];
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
        disabled={!date || slot === null || busy}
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
}: {
  r: OwnerRequest;
  onClose: () => void;
  act: RequestActions["decline"];
}) {
  const { busy, failed, run } = useRun(onClose);
  return (
    <BottomSheet open title={`Decline ${r.name}?`} onClose={onClose}>
      <p className="mb-4 text-lg text-section-dark-fg/80">
        This removes the appointment for {fmtSlot(r.startTime)} and frees the time.
      </p>
      {failed && <p className="mb-3 text-red-soft">Couldn't decline. Try again.</p>}
      <div className="flex flex-col gap-3">
        <BigButton variant="danger" disabled={busy} onClick={() => run(() => act(r))}>
          {busy ? "Declining…" : "Yes, decline"}
        </BigButton>
        <BigButton variant="ghost" onClick={onClose}>
          Keep it
        </BigButton>
      </div>
    </BottomSheet>
  );
}
