// The only place the shop app's service worker is registered.
// It registers only on the real site, never in previews, the editor or dev.
export const SW_URL = "/app/sw.js";
export const SW_SCOPE = "/app/";
const REAL_HOSTS = ["topeliteauto.com", "www.topeliteauto.com"];

export function canRegisterServiceWorker(opts: {
  hostname: string;
  prod: boolean;
  inIframe: boolean;
  search: string;
}): boolean {
  if (!opts.prod || opts.inIframe) return false;
  if (new URLSearchParams(opts.search).has("sw")) return false; // ?sw=off kill switch
  return REAL_HOSTS.includes(opts.hostname.toLowerCase());
}

async function removeWorker() {
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.all(regs.filter((r) => r.scope.endsWith(SW_SCOPE)).map((r) => r.unregister()));
  if ("caches" in window) {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith("owner-")).map((n) => caches.delete(n)));
  }
}

export function registerOwnerServiceWorker(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  let inIframe = true;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }
  const ok = canRegisterServiceWorker({
    hostname: window.location.hostname,
    prod: import.meta.env.PROD,
    inIframe,
    search: window.location.search,
  });
  if (!ok) {
    removeWorker().catch(() => {});
    return;
  }
  navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE }).catch(() => {});
}
