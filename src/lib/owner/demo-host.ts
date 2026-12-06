/**
 * Published addresses. These serve the live app, so the demo is refused there
 * explicitly rather than relying on the redirect to the custom domain.
 */
export const PUBLISHED_LOVABLE_HOSTS = ["top-elite-auto.lovable.app"];

/** Demo mode is allowed only on preview hosts (*.lovable.app) and localhost. */
export function isDemoHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const name = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (name === "localhost" || name === "127.0.0.1") return true;
  if (PUBLISHED_LOVABLE_HOSTS.includes(name)) return false;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.lovable\.app$/.test(name);
}
