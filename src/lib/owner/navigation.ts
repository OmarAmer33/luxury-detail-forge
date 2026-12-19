export const OWNER_APP_VERSION = "1.2.0";

export const OWNER_TAB_PATHS = [
  "/app",
  "/app/requests",
  "/app/quotes",
  "/app/inbox",
  "/app/money",
  "/app/assistant",
] as const;
export type OwnerTabPath = (typeof OWNER_TAB_PATHS)[number];

export type DemoScreen =
  | "today"
  | "requests"
  | "quotes"
  | "inbox"
  | "money"
  | "welcome"
  | "sent"
  | "account"
  | "customer"
  | "job"
  | "install";

const DEMO_TAB: Record<string, OwnerTabPath | undefined> = {
  today: "/app",
  requests: "/app/requests",
  quotes: "/app/quotes",
  inbox: "/app/inbox",
  money: "/app/money",
};

export function normalizeDemoScreen(value: unknown): DemoScreen {
  return value === "requests" ||
    value === "quotes" ||
    value === "inbox" ||
    value === "money" ||
    value === "welcome" ||
    value === "sent" ||
    value === "account" ||
    value === "customer" ||
    value === "job" ||
    value === "install"
    ? value
    : "today";
}

/** Secondary screens have no active tab; Calendar remains part of Today. */
export function ownerTabForPath(pathname: string, demo?: DemoScreen): OwnerTabPath | null {
  if (demo) return DEMO_TAB[demo] ?? null;
  if (pathname === "/app" || pathname === "/app/") return "/app";
  return (
    OWNER_TAB_PATHS.slice(1).find((tab) => pathname.startsWith(`${tab}/`) || pathname === tab) ??
    null
  );
}

export function ownerLocationTitle(pathname: string, demo?: DemoScreen, calendar = false): string {
  if (demo === "account" || pathname === "/app/account") return "Account";
  if (demo === "customer" || pathname.startsWith("/app/customers/")) return "Customer";
  if (demo === "job" || pathname.startsWith("/app/jobs/")) return "Job";
  if (demo === "sent" || pathname === "/app/sent") return "Sent to customers";
  if (demo === "welcome" || pathname === "/app/welcome") return "Help";
  if (demo === "install" || pathname === "/app/install") return "Install the app";
  const tab = ownerTabForPath(pathname, demo);
  if (tab === "/app") return calendar ? "Today · Calendar" : "Today";
  if (tab === "/app/requests") return "Requests";
  if (tab === "/app/quotes") return "Quotes";
  if (tab === "/app/inbox") return "Inbox";
  if (tab === "/app/money") return "Money";
  if (tab === "/app/assistant") return "Ask";
  return "Shop app";
}

export function ownerTabClass(active: boolean): string {
  return `flex min-h-16 flex-col items-center justify-center gap-1 border-t-3 px-1 text-xs ${
    active
      ? "border-star-gold bg-star-gold/10 font-extrabold text-star-gold"
      : "border-transparent font-semibold text-section-dark-fg/60"
  }`;
}

const SCROLL_PREFIX = "owner-nav-scroll-v1:";
const SEARCH_PREFIX = "owner-nav-search-v1:";

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveOwnerScroll(tab: OwnerTabPath, top: number): void {
  session()?.setItem(`${SCROLL_PREFIX}${tab}`, String(Math.max(0, Math.round(top))));
}

export function readOwnerScroll(tab: OwnerTabPath): number {
  const value = Number(session()?.getItem(`${SCROLL_PREFIX}${tab}`));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Address parameters that open one thing once (a quote sheet, a conversation,
 * a Money drill-down). They are never remembered for a tab: a remembered one
 * reopens the same sheet every time he returns, with no way out.
 */
export const ONE_SHOT_SEARCH_KEYS = ["inquiry", "conversation", "bucket"] as const;

export function withoutOneShot(search: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(search))
    if (!(ONE_SHOT_SEARCH_KEYS as readonly string[]).includes(key)) kept[key] = value;
  return kept;
}

export function saveOwnerTabSearch(tab: OwnerTabPath, search: Record<string, unknown>): void {
  session()?.setItem(`${SEARCH_PREFIX}${tab}`, JSON.stringify(withoutOneShot(search)));
}

export function readOwnerTabSearch(tab: OwnerTabPath): Record<string, unknown> {
  try {
    const raw = session()?.getItem(`${SEARCH_PREFIX}${tab}`);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? withoutOneShot(parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
