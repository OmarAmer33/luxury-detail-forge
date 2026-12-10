// The quote-sending switch. Off unless QUOTES_SEND_ENABLED is exactly "true"
// AND the request is on the real site; previews and localhost are always off.
const LIVE_HOSTS = new Set(["topeliteauto.com", "www.topeliteauto.com"]);

/** True only on the real site; every preview and localhost is false. */
export function isLiveHost(host: string | null | undefined): boolean {
  if (!host) return false;
  return LIVE_HOSTS.has(host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, ""));
}

export function quoteSendingEnabled(
  flag: string | undefined,
  host: string | null | undefined,
): boolean {
  if (flag !== "true" || !host) return false;
  const name = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  return LIVE_HOSTS.has(name);
}
