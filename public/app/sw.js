/* Top Elite Auto shop app — service worker (scope /app/).
 * Caches ONLY the app's page shell and static files. Never caches server
 * function calls, API calls, sign-in calls or any appointment data: those
 * always go straight to the network.
 * Kill switch: open /app/sw-reset.html (or any /app page with ?sw=off).
 */
const VERSION = "v1";
const SHELL_CACHE = "owner-shell-" + VERSION;
const ASSET_CACHE = "owner-assets-" + VERSION;
const SHELL_FALLBACK = "/app";

function classify(request, origin) {
  if (request.method !== "GET") return "network";
  const url = new URL(request.url);
  if (url.origin !== origin) return "network"; // sign-in, data providers, analytics
  const path = url.pathname;
  if (path.includes("_serverFn") || path.startsWith("/api/")) return "network";
  if (url.searchParams.has("sw")) return "network";
  if (path === "/app/sw.js" || path === "/app/sw-reset.html" || path.endsWith(".webmanifest"))
    return "network";
  if (request.mode === "navigate") {
    if (path.startsWith("/app/demo") || path.startsWith("/app/auth")) return "network";
    if (path === "/app" || path.startsWith("/app/")) return "shell";
    return "network";
  }
  if (/^\/assets\/[^?]+\.(js|css|woff2?|png|jpe?g|svg|webp|avif)$/.test(path)) return "asset";
  if (path.startsWith("/app/icons/")) return "asset";
  return "network";
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((c) => c.add(new Request(SHELL_FALLBACK, { cache: "reload" })))
      .catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = [SHELL_CACHE, ASSET_CACHE];
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith("owner-") && !keep.includes(n))
          .map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const kind = classify(event.request, self.location.origin);
  if (kind === "network") return; // browser handles it; nothing stored
  if (kind === "shell") {
    const key = new URL(event.request.url).pathname;
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            caches
              .open(SHELL_CACHE)
              .then((c) => c.put(key, copy))
              .catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const c = await caches.open(SHELL_CACHE);
          return (await c.match(key)) || (await c.match(SHELL_FALLBACK)) || Response.error();
        }),
    );
    return;
  }
  event.respondWith(
    caches.open(ASSET_CACHE).then(async (c) => {
      const hit = await c.match(event.request);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok && res.type === "basic") c.put(event.request, res.clone()).catch(() => {});
      return res;
    }),
  );
});
