import { useEffect, useMemo, useRef, useState } from "react";
import { Undo2 } from "lucide-react";
import type { OwnerRequest } from "@/lib/owner/types";
import {
  DECLINE_UNDO_MS,
  declineOutcome,
  declineStopLine,
  pendingDeclineLine,
  undoLabel,
  type DeclineHow,
} from "@/lib/owner/decline-undo";
import type { RequestActions } from "./RequestsView";

type Pending = { r: OwnerRequest; how: DeclineHow; until: number };

/**
 * Wraps the request actions so a decline waits a few seconds before anything
 * is removed or texted. Undo, or putting the app away, means nothing happened.
 * Leaving the screen inside the app lets it go through.
 */
export function useUndoableDecline(actions: RequestActions) {
  const live = useRef(actions);
  live.current = actions;
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState<string[]>([]);
  const [gone, setGone] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const mounted = useRef(true);

  const set = (p: Pending | null) => {
    pendingRef.current = p;
    setPending(p);
  };
  const commit = async (p: Pending) => {
    if (pendingRef.current === p) set(null);
    if (mounted.current) setBusy((b) => [...b, p.r.id]);
    let stop: "failed" | "text_failed" | "text_held" | null = null;
    try {
      const outcome = declineOutcome(await live.current.decline(p.r, p.how));
      if (outcome !== "done") stop = outcome;
    } catch {
      stop = "failed";
    }
    if (!mounted.current) return;
    setBusy((b) => b.filter((id) => id !== p.r.id));
    if (stop) setNote(declineStopLine(p.r.name, p.how, stop));
    else setGone((g) => [...g, p.r.id]);
  };

  useEffect(() => {
    if (!pending) return;
    const tick = () => {
      const ms = pending.until - Date.now();
      setLeft(ms / 1000);
      if (ms <= 0) void commit(pending);
    };
    tick();
    const timer = setInterval(tick, 250);
    // Put away before it went through: nothing is sent behind his back.
    const hidden = () => {
      if (document.visibilityState !== "hidden" || pendingRef.current !== pending) return;
      set(null);
      setNote(declineStopLine(pending.r.name, pending.how, "left"));
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", hidden);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  // Moving on to another screen is him not undoing it.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const p = pendingRef.current;
      if (p) void commit(p);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const wrapped = useMemo<RequestActions>(
    () => ({
      confirm: (r, choice) => live.current.confirm(r, choice),
      reschedule: (r, to) => live.current.reschedule(r, to),
      decline: async (r, how) => {
        // A second decline settles the first: only one can be waiting.
        const earlier = pendingRef.current;
        if (earlier) void commit(earlier);
        setNote(null);
        set({ r, how, until: Date.now() + DECLINE_UNDO_MS });
        return { ok: true, pending: true };
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const hidden = new Set([...(pending ? [pending.r.id] : []), ...busy, ...gone]);
  return {
    actions: wrapped,
    /** Requests to leave out of the list: being declined, or declined. */
    hides: (id: string) => hidden.has(id),
    pending,
    left,
    note,
    undo: () => set(null),
    dismiss: () => setNote(null),
  };
}

/** Sits at the bottom of the list, in thumb reach, while a decline can still be stopped. */
export function DeclineUndoBar({ undo }: { undo: ReturnType<typeof useUndoableDecline> }) {
  if (!undo.pending && !undo.note) return null;
  return (
    <div className="sticky bottom-2 z-10 rounded-2xl border-2 border-section-dark-fg bg-section-dark p-4 shadow-lg">
      {undo.pending ? (
        <div data-decline-pending={undo.pending.r.id}>
          <p role="status" className="text-lg font-semibold">
            {pendingDeclineLine(undo.pending.r.name, undo.pending.how, undo.left)}
          </p>
          <button
            type="button"
            onClick={undo.undo}
            className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-section-dark-fg px-4 text-lg font-bold text-section-dark"
          >
            <Undo2 className="h-5 w-5 shrink-0" aria-hidden /> {undoLabel(undo.pending.how)}
          </button>
        </div>
      ) : (
        <div role="alert" data-decline-note>
          <p className="text-lg font-semibold">{undo.note}</p>
          <button
            type="button"
            onClick={undo.dismiss}
            className="mt-3 min-h-12 w-full rounded-xl border-2 border-border-dark px-4 text-base font-bold"
          >
            OK
          </button>
        </div>
      )}
    </div>
  );
}
