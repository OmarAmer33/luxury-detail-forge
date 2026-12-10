// The switch for saving to Wave, and nothing else: no write is reachable from
// this file. Off unless WAVE_WRITES_ENABLED is exactly "true" AND the request
// is on topeliteauto.com. A missing value, any other value, every preview,
// localhost and the platform address are all off.
const LIVE_HOSTS = new Set(["topeliteauto.com", "www.topeliteauto.com"]);

export function waveWritesEnabled(
  flag: string | undefined,
  host: string | null | undefined,
): boolean {
  if (flag !== "true" || !host) return false;
  return LIVE_HOSTS.has(host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, ""));
}
