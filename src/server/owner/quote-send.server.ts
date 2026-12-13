// THE ONLY place a quote may ever be sent from. Imported by nothing yet:
// tests/owner-quotes.test.ts and ESLint forbid every import of this module, so
// no webhook, reconciliation or scheduled job can reach it. When sending is
// built, exactly one owner-authenticated server function will be allowed.
import { quoteHash, sendBlockers, type QuoteLine } from "@/lib/owner/quotes";
import { clearEmail } from "@/server/outbound/send-gate.server";
import { quoteSendingEnabled } from "./quote-switch.server";
import { consumeSendToken, type TokenStore } from "./quote-token.server";

export type SendResult = {
  sent: false;
  reason: "disabled" | "blocked" | "held_back" | "bad_token" | "not_connected";
};

export async function sendQuote(input: {
  store: TokenStore;
  ownerId: string;
  token: string;
  lines: QuoteLine[];
  email: string;
  flag: string | undefined;
  host: string | null;
}): Promise<SendResult> {
  if (!quoteSendingEnabled(input.flag, input.host)) return { sent: false, reason: "disabled" };
  if (sendBlockers(input.lines, input.email).length) return { sent: false, reason: "blocked" };
  // The send gate, before the token is used up: a refusal is not a send.
  const cleared = await clearEmail({ kind: "quote", to: [input.email] });
  if (cleared.refused) return { sent: false, reason: "held_back" };
  const hash = await quoteHash(input.lines, input.email);
  const ok = await consumeSendToken(input.store, {
    id: input.token,
    ownerId: input.ownerId,
    quoteHash: hash,
  });
  if (!ok) return { sent: false, reason: "bad_token" };
  // Wave is not linked: there is deliberately no Wave call here yet. When one
  // is added it must go out through send-gate.server.ts like every other send. When it
  // succeeds, clear the draft with clearDraftIfAllowed(..., "sent"), which keeps
  // any draft holding a price he typed.
  return { sent: false, reason: "not_connected" };
}
