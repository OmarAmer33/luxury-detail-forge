import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  CalendarCheck,
  CircleUserRound,
  DollarSign,
  FileText,
  Inbox,
  MessageCircleQuestion,
  Sun,
  WifiOff,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { OwnerFrame } from "./OwnerShell";
import { InstallPrompt } from "./InstallPrompt";
import { timeOfDay } from "@/lib/owner/time";
import { useOnline } from "@/lib/owner/use-online";
import { useLastFetched } from "@/lib/owner/use-last-fetched";
import { useQueryClient } from "@tanstack/react-query";
import { registerOwnerServiceWorker } from "@/lib/owner/sw-register";
import {
  normalizeDemoScreen,
  ownerLocationTitle,
  ownerTabClass,
  ownerTabForPath,
  readOwnerScroll,
  readOwnerTabSearch,
  saveOwnerScroll,
  saveOwnerTabSearch,
  type DemoScreen,
  type OwnerTabPath,
} from "@/lib/owner/navigation";
import {
  IOS_WALKTHROUGH_SEEN_KEY,
  readDevice,
  shouldShowIosWalkthrough,
} from "@/lib/owner/standalone";

const tabs = [
  { to: "/app", label: "Today", icon: Sun, screen: "today" },
  { to: "/app/requests", label: "Requests", icon: CalendarCheck, screen: "requests" },
  { to: "/app/quotes", label: "Quotes", icon: FileText, screen: "quotes" },
  { to: "/app/inbox", label: "Inbox", icon: Inbox, screen: "inbox" },
  { to: "/app/money", label: "Money", icon: DollarSign, screen: "money" },
  // No demo screen: asking needs the real records, so the demo leaves this tab out.
  { to: "/app/assistant", label: "Ask", icon: MessageCircleQuestion, screen: null },
] as const;

export type { DemoScreen } from "@/lib/owner/navigation";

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
  const queryClient = useQueryClient();
  const location = useRouterState({ select: (s) => s.location });
  const path = location.pathname;
  const shownFetched = lastFetched ?? cacheFetched;
  const demoScreen = demo ? normalizeDemoScreen(location.search["screen"]) : undefined;
  const activeTab = ownerTabForPath(path, demoScreen);
  const calendar = location.search["view"] === "calendar";
  const title = ownerLocationTitle(path, demoScreen, calendar);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollKey = activeTab ?? `detail:${demoScreen ? `demo-${demoScreen}` : path}`;

  // Router scroll restoration varies with navigation direction. This single
  // per-tab session memory behaves the same for every tab pair.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const restore = () => {
      element.scrollTop = activeTab ? readOwnerScroll(activeTab) : 0;
    };
    const frame = requestAnimationFrame(restore);
    const onScroll = () => {
      if (activeTab) saveOwnerScroll(activeTab, element.scrollTop);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("scroll", onScroll);
    };
  }, [scrollKey, activeTab]);

  useEffect(() => {
    if (activeTab) saveOwnerTabSearch(activeTab, location.search);
  }, [activeTab, location.search, location.searchStr]);

  useEffect(() => {
    if (demo) return;
    registerOwnerServiceWorker();
    const seen = localStorage.getItem(IOS_WALKTHROUGH_SEEN_KEY) === "1";
    if (path !== "/app/install" && shouldShowIosWalkthrough(readDevice(), seen))
      navigate({ to: "/app/install" });
    // first mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (demo) return;
    const refresh = () => {
      if (document.visibilityState === "visible")
        void queryClient.invalidateQueries({ queryKey: ["owner"] });
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [demo, queryClient]);

  return (
    <OwnerFrame>
      <header className="flex min-h-14 shrink-0 items-center justify-between border-b border-border-dark px-4 pt-[env(safe-area-inset-top)]">
        <p data-owner-location className="text-base font-extrabold text-section-dark-fg">
          {title}
        </p>
        {demo ? (
          <button
            type="button"
            aria-label="Account and settings"
            onClick={() => demo.onScreen("account")}
            className="flex min-h-12 min-w-12 items-center justify-center rounded-xl text-section-dark-fg/80"
          >
            <CircleUserRound className="h-6 w-6" aria-hidden />
          </button>
        ) : (
          <Link
            to="/app/account"
            aria-label="Account and settings"
            className="flex min-h-12 min-w-12 items-center justify-center rounded-xl text-section-dark-fg/80"
          >
            <CircleUserRound className="h-6 w-6" aria-hidden />
          </Link>
        )}
      </header>
      <div
        className={`shrink-0 border-b px-3 py-0.5 text-center text-[10px] font-semibold ${demo ? "border-star-gold/40 text-star-gold" : online ? "border-border-dark text-section-dark-fg/50" : "border-star-gold text-star-gold"}`}
      >
        {demo
          ? "Demo data — not real customers"
          : online
            ? `Online${cacheFetched ? ` · loaded ${timeOfDay(cacheFetched)}` : " · pull to refresh"}`
            : `Offline — changes paused${shownFetched ? ` · loaded ${timeOfDay(shownFetched)}` : ""}`}
      </div>
      <div
        ref={scrollRef}
        data-owner-scroll
        className="flex-1 overflow-x-hidden overflow-y-auto px-4 pt-4 pb-6"
      >
        {!demo && <InstallPrompt />}
        {children}
      </div>
      <nav
        aria-label="Main navigation"
        className={`grid shrink-0 ${demo ? "grid-cols-5" : "grid-cols-6"} border-t border-border-dark bg-section-dark pb-[env(safe-area-inset-bottom)]`}
      >
        {tabs.map((t) => {
          if (demo && !t.screen) return null;
          const screen = t.screen;
          const active = activeTab === t.to;
          const icon = (
            <t.icon
              className="h-6 w-6"
              aria-hidden
              strokeWidth={active ? 3 : 2}
              fill={active ? "currentColor" : "none"}
              fillOpacity={active ? 0.28 : 0}
            />
          );
          if (demo && screen) {
            return (
              <button
                key={t.to}
                type="button"
                data-owner-tab={t.label}
                data-active={active ? "true" : "false"}
                onClick={() => demo.onScreen(screen)}
                aria-current={active ? "page" : undefined}
                className={ownerTabClass(active)}
              >
                {icon}
                {t.label}
              </button>
            );
          }
          return (
            <Link
              key={t.to}
              to={t.to}
              replace
              resetScroll={false}
              search={() => readOwnerTabSearch(t.to as OwnerTabPath)}
              data-owner-tab={t.label}
              data-active={active ? "true" : "false"}
              aria-current={active ? "page" : undefined}
              className={ownerTabClass(active)}
            >
              {icon}
              {t.label}
            </Link>
          );
        })}
      </nav>
    </OwnerFrame>
  );
}
