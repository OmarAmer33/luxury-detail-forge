/** True for the owner app (/app and anything beneath it), never for marketing paths like /apple. */
export function isOwnerAppPath(pathname: string): boolean {
  return pathname === "/app" || pathname.startsWith("/app/");
}
