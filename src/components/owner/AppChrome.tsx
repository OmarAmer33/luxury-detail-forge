import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { CalendarCheck, DollarSign, FileText, Inbox, Sun, WifiOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { OwnerFrame } from "./OwnerShell";
import { InstallPrompt } from "./InstallPrompt";
import { timeOfDay } from "@/lib/owner/time";
import { useOnline } from "@/lib/owner/use-online";
import { WELCOME_SEEN_KEY } from "@/lib/owner/welcome";
import { useLastFetched } from "@/lib/owner/use-last-fetched";
import { registerOwnerServiceWorker } from "@/lib/owner/sw-register";
import {
  IOS_WALKTHROUGH_SEEN_KEY,
  readDevice,
  shouldShowIosWalkthrough,
} from "@/lib/owner/standalone";

const tabs = [
  { to: "/app", label: "Today", icon: Sun, exact: true },
  { to: "/app/requests", label: "Requests", icon: CalendarCheck, exact: false },
  { to: "/app/quotes", label: "Quotes", icon: FileText, exact: false },
  { to: "/app/inbox", label: "Inbox", icon: Inbox, exact: false },
  { to: "/app/money", label: "Money", icon: DollarSign, exact: false },
] as const;

export type DemoScreen = "today" | "requests" | "quotes" | "inbox" | "money" | "welcome";

const tabClass =
  "flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold text-section-dark-fg/60";

export function OfflineBanner({ lastFetched }: { lastFetched: number | null }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 bg-star-gold px-4 py-2 text-sm font-semibold text-section-dark"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
      <span>
        Offline — changes are paused.{" "}
        {lastFetched
          ? `Showing what was loaded at ${timeOfDay(lastFetched)}.`
          : "Nothing loaded yet."}
      </span>
    </div>
  );
}

/** Signed-in shell. In demo mode the tabs switch demo screens only. */
export function AppChrome({
  children,
  demo,
  lastFetched,
}: {
  children: ReactNode;
  demo?: { screen: DemoScreen; onScreen: (s: DemoScreen) => void };
  lastFetched?: number | null;
}) {
  const online = useOnline();
  const cacheFetched = useLastFetched();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
    if (demo) return;
    registerOwnerServiceWorker();
    const seen = localStorage.getItem(IOS_WALKTHROUGH_SEEN_KEY) === "1";
    if (path !== "/app/install" && shouldShowIosWalkthrough(readDevice(), seen))
      navigate({ to: "/app/install" });
    else if (path === "/app" && localStorage.getItem(WELCOME_SEEN_KEY) !== "1")
      navigate({ to: "/app/welcome" });
    // first mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <OwnerFrame>
      {demo && (
        <div className="bg-star-gold px-4 pt-[max(0.25rem,env(safe-area-inset-top))] pb-1 text-center text-xs font-bold tracking-wide text-section-dark uppercase">
          Demo data — not real customers
        </div>
      )}
      {ready && !online && <OfflineBanner lastFetched={lastFetched ?? cacheFetched} />}
      <div
        data-owner-scroll
        className="flex-1 overflow-x-hidden overflow-y-auto px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-6"
      >
        {!demo && <InstallPrompt />}
        {children}
      </div>
      <nav className="grid grid-cols-5 border-t border-border-dark bg-section-dark pb-[env(safe-area-inset-bottom)]">
        {tabs.map((t) => {
          if (demo) {
            const screen =
              t.label === "Today"
                ? "today"
                : t.label === "Requests"
                  ? "requests"
                  : t.label === "Quotes"
                    ? "quotes"
                    : t.label === "Inbox"
                      ? "inbox"
                      : "money";
            const active = screen === demo.screen;
            return (
              <button
                key={t.to}
                type="button"
                onClick={() => demo.onScreen(screen)}
                aria-current={active ? "page" : undefined}
                className={`${tabClass} ${active ? "text-section-dark-fg" : ""}`}
              >
                <t.icon className="h-6 w-6" aria-hidden />
                {t.label}
              </button>
            );
          }
          return (
            <Link
              key={t.to}
              to={t.to}
              activeOptions={{ exact: t.exact }}
              className={tabClass}
              activeProps={{ className: "text-section-dark-fg" }}
            >
              <t.icon className="h-6 w-6" aria-hidden />
              {t.label}
            </Link>
          );
        })}
      </nav>
    </OwnerFrame>
  );
}
