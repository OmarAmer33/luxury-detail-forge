import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  ownerConfirmRequest,
  ownerDeclineRequest,
  ownerListRequests,
  ownerRescheduleRequest,
} from "@/lib/owner/requests.functions";
import type { OwnerRequest } from "@/lib/owner/types";
import { DURATION_CHIPS, parseCustomHours, type DurationChoice } from "@/lib/owner/durations";
import { addDays, formatMinutes, nyWall, slotsFor } from "@/lib/owner/time";
import { BigButton, BottomSheet, Chip } from "@/components/owner/OwnerShell";

export const Route = createFileRoute("/app/requests")({
  component: RequestsPage,
});

const KEY = ["owner", "requests"] as const;

function fmtSlot(iso: string) {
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
  const h = Math.floor((Date.now() - Date.parse(iso)) / 3_600_000);
  if (h < 1) return "just now";
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function RequestsPage() {
  const list = useServerFn(ownerListRequests);
  const q = useQuery(queryOptions({ queryKey: KEY, queryFn: () => list() }));
  const [sheet, setSheet] = useState<{
    kind: "confirm" | "reschedule" | "decline";
    r: OwnerRequest;
  } | null>(null);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <h1 className="text-3xl font-bold">Requests</h1>
      {q.isPending && <p className="text-lg text-white/70">Loading requests…</p>}
      {q.isError && (
        <div className="flex flex-col gap-3">
          <p className="text-lg text-red-soft">Couldn't load appointments.</p>
          <BigButton variant="ghost" onClick={() => q.refetch()}>
            Try again
          </BigButton>
        </div>
      )}
      {q.data && q.data.length === 0 && (
        <p className="text-lg text-white/70">No requests waiting. You're all caught up.</p>
      )}
      {q.data?.map((r) => (
        <article
          key={r.id}
          className="flex flex-col gap-3 rounded-2xl border border-border-dark p-4"
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <h2 className="min-w-0 truncate text-xl font-bold">{r.name}</h2>
            <span className="text-sm text-white/60">{age(r.createdAt)}</span>
          </div>
          <p className="text-lg">{r.service}</p>
          {r.vehicle && <p className="text-base text-white/70">{r.vehicle}</p>}
          <p className="text-lg font-semibold">{fmtSlot(r.startTime)}</p>
          {r.phone && (
            <a href={`tel:${r.phone}`} className="text-base text-white/80 underline">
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
      {sheet?.kind === "confirm" && <ConfirmSheet r={sheet.r} onClose={() => setSheet(null)} />}
      {sheet?.kind === "reschedule" && (
        <RescheduleSheet r={sheet.r} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === "decline" && <DeclineSheet r={sheet.r} onClose={() => setSheet(null)} />}
    </div>
  );
}

function useDone(onClose: () => void) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: KEY });
    onClose();
  };
}

function ConfirmSheet({ r, onClose }: { r: OwnerRequest; onClose: () => void }) {
  const confirm = useServerFn(ownerConfirmRequest);
  const done = useDone(onClose);
  const [pick, setPick] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const choice: DurationChoice | null =
    pick === "Custom"
      ? (() => {
          const h = parseCustomHours(custom);
          return h ? { kind: "hours", hours: h } : null;
        })()
      : (DURATION_CHIPS.find((c) => c.label === pick)?.choice ?? null);
  const m = useMutation({
    mutationFn: (c: DurationChoice) =>
      confirm({ data: { id: r.id, startTime: r.startTime, choice: c } }),
    onSuccess: done,
  });
  return (
    <BottomSheet open title={`Confirm ${r.name}`} onClose={onClose}>
      <p className="mb-3 text-base text-white/70">{fmtSlot(r.startTime)} — how long is the job?</p>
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
            className="min-h-14 rounded-xl border-2 border-border-dark bg-black px-4 text-lg text-white"
          />
        </label>
      )}
      {m.isError && <p className="mb-3 text-red-soft">Couldn't confirm. Try again.</p>}
      <BigButton disabled={!choice || m.isPending} onClick={() => choice && m.mutate(choice)}>
        {m.isPending ? "Confirming…" : "Confirm"}
      </BigButton>
    </BottomSheet>
  );
}

function RescheduleSheet({ r, onClose }: { r: OwnerRequest; onClose: () => void }) {
  const resched = useServerFn(ownerRescheduleRequest);
  const done = useDone(onClose);
  const today = nyWall(Date.now()).date;
  const days = Array.from({ length: 21 }, (_, i) => addDays(today, i)).filter(
    (d) => slotsFor(d).length,
  );
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const length = Math.max(
    30,
    Math.round((Date.parse(r.endTime) - Date.parse(r.startTime)) / 60000),
  );
  const m = useMutation({
    mutationFn: () =>
      resched({ data: { id: r.id, date: date!, minutes: slot!, lengthMinutes: length } }),
    onSuccess: done,
  });
  const dayLabel = (d: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(new Date(`${d}T12:00:00Z`));
  return (
    <BottomSheet open title={`Move ${r.name}`} onClose={onClose}>
      <p className="mb-2 text-base text-white/70">Day</p>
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
          <p className="mb-2 text-base text-white/70">Time</p>
          <div className="mb-4 flex flex-wrap gap-2">
            {slotsFor(date).map((t) => (
              <Chip key={t} selected={slot === t} onClick={() => setSlot(t)}>
                {formatMinutes(t)}
              </Chip>
            ))}
          </div>
        </>
      )}
      {m.isError && (
        <p className="mb-3 text-red-soft">Couldn't move it — that time may be taken.</p>
      )}
      <BigButton disabled={!date || slot === null || m.isPending} onClick={() => m.mutate()}>
        {m.isPending ? "Saving…" : "Move appointment"}
      </BigButton>
    </BottomSheet>
  );
}

function DeclineSheet({ r, onClose }: { r: OwnerRequest; onClose: () => void }) {
  const decline = useServerFn(ownerDeclineRequest);
  const done = useDone(onClose);
  const m = useMutation({ mutationFn: () => decline({ data: { id: r.id } }), onSuccess: done });
  return (
    <BottomSheet open title={`Decline ${r.name}?`} onClose={onClose}>
      <p className="mb-4 text-lg text-white/80">
        This removes the appointment for {fmtSlot(r.startTime)} and frees the time.
      </p>
      {m.isError && <p className="mb-3 text-red-soft">Couldn't decline. Try again.</p>}
      <div className="flex flex-col gap-3">
        <BigButton variant="danger" disabled={m.isPending} onClick={() => m.mutate()}>
          {m.isPending ? "Declining…" : "Yes, decline"}
        </BigButton>
        <BigButton variant="ghost" onClick={onClose}>
          Keep it
        </BigButton>
      </div>
    </BottomSheet>
  );
}
