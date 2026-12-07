/** Offline fallback only; the owner-scoped database record is authoritative online. */
export const WELCOME_SEEN_KEY = "owner-welcome-seen";

/** Every authenticated entry path is gated, not just Today. */
export function welcomeRequired(pathname: string, seen: boolean): boolean {
  return pathname !== "/app/welcome" && !seen;
}

/** Never allow a return path outside the owner app. */
export function safeWelcomeNext(value: unknown): string {
  if (
    typeof value === "string" &&
    (value === "/app" || value.startsWith("/app?") || value.startsWith("/app/")) &&
    !value.startsWith("//") &&
    !value.includes("://")
  )
    return value;
  return "/app";
}
