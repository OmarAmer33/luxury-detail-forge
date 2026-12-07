import { useEffect, useState } from "react";

/** Relative words always use the live clock, never the age of the last fetch. */
export function useLiveClock(initial: number | null = null, intervalMs = 30_000): number {
  const [now, setNow] = useState(() => initial ?? 0);
  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const timer = setInterval(update, intervalMs);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
    };
  }, [intervalMs]);
  return now;
}
