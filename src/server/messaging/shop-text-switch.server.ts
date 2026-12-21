// The switch for the new-booking text to the shop's own phone, and nothing
// else: no send path is reachable from this file, so a screen can ask how it
// is set. The send (owner-sms.server.ts) reads this same function.
const LIVE_HOSTS = new Set(["topeliteauto.com", "www.topeliteauto.com"]);

/** Off unless the flag is exactly "true" AND the request is on the real site. */
export function ownerSmsEnabled(
  flag: string | undefined,
  host: string | null | undefined,
): boolean {
  if (flag !== "true" || !host) return false;
  return LIVE_HOSTS.has(host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, ""));
}
