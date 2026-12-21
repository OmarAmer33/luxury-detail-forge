import { useRef, useState, type ReactNode } from "react";
import { timeOfDay } from "@/lib/owner/time";

/** Pull down at the top of the screen to refresh (installed apps have no browser refresh). */
export function PullToRefresh({
  onRefresh,
  children,
  fetchedAt,
}: {
  onRefresh: () => Promise<unknown> | void;
  children: ReactNode;
  fetchedAt?: number | null;
}) {
  const startY = useRef<number | null>(null);
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const THRESHOLD = 70;

  const atTop = (el: HTMLElement) =>
    (el.closest("[data-owner-scroll]") as HTMLElement | null)?.scrollTop === 0;
  // A box that scrolls by itself inside the page (the calendar's hours): a drag that
  // starts in it while it is scrolled down is moving that box, not asking for a refresh.
  const innerAtTop = (target: HTMLElement) =>
    (target.closest("[data-inner-scroll]")?.scrollTop ?? 0) <= 0;

  return (
    <div
      onTouchStart={(e) => {
        // A drag inside an open sheet is his, not a refresh: it must not reload under what he is doing.
        const inSheet = (e.target as HTMLElement).closest('[role="dialog"]') !== null;
        startY.current =
          !inSheet && atTop(e.currentTarget) && innerAtTop(e.target as HTMLElement)
            ? (e.touches[0]?.clientY ?? null)
            : null;
      }}
      onTouchMove={(e) => {
        if (startY.current === null || busy) return;
        const dy = (e.touches[0]?.clientY ?? 0) - startY.current;
        setPull(dy > 0 ? Math.min(dy * 0.5, 90) : 0);
      }}
      onTouchEnd={async () => {
        const go = pull >= THRESHOLD * 0.8;
        startY.current = null;
        setPull(0);
        if (go && !busy) {
          setBusy(true);
          try {
            await onRefresh();
          } finally {
            setBusy(false);
          }
        }
      }}
    >
      <div
        aria-live="polite"
        className="flex items-end justify-center overflow-hidden text-sm text-app-muted"
        style={{ height: busy ? 32 : pull }}
      >
        {busy
          ? "Refreshing…"
          : pull > 0
            ? `${pull >= THRESHOLD * 0.8 ? "Let go to refresh" : "Pull to refresh"}${fetchedAt ? ` · Updated ${timeOfDay(fetchedAt)}` : ""}`
            : null}
      </div>
      {children}
    </div>
  );
}
