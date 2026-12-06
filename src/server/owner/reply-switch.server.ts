// The reply-sending switch, same treatment as quotes: off unless
// REPLIES_SEND_ENABLED is exactly "true" AND the request is on the real site.
// Previews and localhost are always off, so testing can never text a customer.
import { quoteSendingEnabled } from "./quote-switch.server";

export function repliesSendingEnabled(
  flag: string | undefined,
  host: string | null | undefined,
): boolean {
  return quoteSendingEnabled(flag, host);
}
