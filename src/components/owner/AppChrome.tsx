import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  CircleUserRound,
  DollarSign,
  Hourglass,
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
import { waitingBadge, waitingLine } from "@/lib/owner/waiting";
import { TEST_MODE_LABEL } from "@/lib/messaging/send-allowlist";
import {
  IOS_WALKTHROUGH_SEEN_KEY,
  readDevice,
  shouldShowIosWalkthrough,
} from "@/lib/owner/standalone";

// Four tabs, named for what he wants to know. The same four in the demo: its
// Ask screen says plainly that asking needs the real records.
const tabs = [
  { to: "/app", label: "Today", icon: Sun, screen: "today" },
  { to: "/app/waiting", label: "Waiting", icon: Hourglass, screen: "waiting" },
  { to: "/app/money", label: "Money", icon: DollarSign, screen: "money" },
  { to: "/app/assistant", label: "Ask", icon: MessageCircleQuestion, screen: "ask" },
] as const;

/** The count on the Waiting tab: on every screen, whichever tab is open. */
function WaitingBadge({ total }: { total: number | null }) {
  const clear = total === 0;
  return (
    <span
      data-waiting-badge={total === null ? "unknown" : String(total)}
      aria-label={waitingLine(total)}
      className={`absolute top-1.5 left-1/2 ml-2 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-extrabold tabular-nums ${
        total === null
          ? "border border-app-line bg-app-bg text-app-muted"
          : clear
            ? "border border-app-green bg-app-bg text-app-green"
            : "bg-app-red text-app-on-red"
      }`}
    >
      {waitingBadge(total)}
    </span>
  );
}

export type { DemoScreen } from "@/lib/owner/navigation";

export function OfflineBanner({ lastFetched }: { lastFetched: number | null }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 bg-app-gold px-4 py-2 text-sm font-semibold text-app-on-gold"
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
  waiting,
  testMode = false,
}: {
  /**
   * Test mode is on: said in the strip on every screen, in plain type, and the
   * strip then opens Account, which carries the whole explanation. Never red:
   * it is a setting, not a fault.
   */
  testMode?: boolean;
  /** Everything waiting on him, across the three groups. Null: not known right now. */
  waiting: number | null;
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

  // The list and the calendar are different pages of the same tab: a place
  // kept from one means nothing in the other, so the other opens at its top.
  const shownView = useRef(calendar);
  useLayoutEffect(() => {
    if (shownView.current === calendar) return;
    shownView.current = calendar;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [calendar]);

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
    <OwnerFrame locked>
      <header className="flex min-h-14 shrink-0 items-center justify-between border-b border-app-line px-4 pt-[env(safe-area-inset-top)]">
        <p data-owner-location className="font-lead text-base font-extrabold text-app-text">
          {title}
        </p>
        {demo ? (
          <button
            type="button"
            aria-label="Account and settings"
            onClick={() => demo.onScreen("account")}
            className="flex min-h-12 min-w-12 items-center justify-center rounded-xl text-app-muted"
          >
            <CircleUserRound className="h-6 w-6" aria-hidden />
          </button>
        ) : (
          <Link
            to="/app/account"
            aria-label="Account and settings"
            className="flex min-h-12 min-w-12 items-center justify-center rounded-xl text-app-muted"
          >
            <CircleUserRound className="h-6 w-6" aria-hidden />
          </Link>
        )}
      </header>
      {testMode && !demo ? (
        <Link
          to="/app/account"
          data-test-mode-strip
          aria-label={`${TEST_MODE_LABEL} is on. Open Account for what that means.`}
          className={`relative shrink-0 border-b px-3 py-0.5 text-center text-[10px] font-semibold before:absolute before:inset-x-0 before:-top-7 before:bottom-0 ${online ? "border-app-line text-app-muted" : "border-app-gold text-app-gold-text"}`}
        >
          {online ? "Online" : "Offline — changes paused"}
          {" · "}
          <span className="text-app-text underline underline-offset-2">{TEST_MODE_LABEL}</span>
          {online
            ? cacheFetched
              ? ` · loaded ${timeOfDay(cacheFetched)}`
              : " · pull to refresh"
            : shownFetched
              ? ` · loaded ${timeOfDay(shownFetched)}`
              : ""}
        </Link>
      ) : (
        <div
          className={`shrink-0 border-b px-3 py-0.5 text-center text-[10px] font-semibold ${demo ? "border-app-gold/40 text-app-gold-text" : online ? "border-app-line text-app-muted" : "border-app-gold text-app-gold-text"}`}
        >
          {demo
            ? "Demo data — not real customers"
            : online
              ? `Online${cacheFetched ? ` · loaded ${timeOfDay(cacheFetched)}` : " · pull to refresh"}`
              : `Offline — changes paused${shownFetched ? ` · loaded ${timeOfDay(shownFetched)}` : ""}`}
        </div>
      )}
      <div
        ref={scrollRef}
        data-owner-scroll
        // `relative` and `min-h-0` hold the frame still: anything positioned
        // inside a screen (a label for screen readers, say) is placed against
        // this region and scrolls with it, instead of against the frame, where
        // it sat past the tabs and made the whole frame scroll.
        className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-4 pb-6"
      >
        {!demo && <InstallPrompt />}
        {children}
      </div>
      <nav
        aria-label="Main navigation"
        className={`grid shrink-0 grid-cols-4 border-t border-app-line bg-app-bg pb-[env(safe-area-inset-bottom)]`}
      >
        {tabs.map((t) => {
          const screen = t.screen;
          const badge = t.to === "/app/waiting" ? <WaitingBadge total={waiting} /> : null;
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
          if (demo) {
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
                {badge}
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
              {badge}
            </Link>
          );
        })}
      </nav>
    </OwnerFrame>
  );
}
