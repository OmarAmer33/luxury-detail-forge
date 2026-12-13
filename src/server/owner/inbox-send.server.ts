// THE ONLY place a reply may be sent from. Imported solely by the owner's
// ownerSendReply server function (src/lib/owner/inbox.functions.ts), which runs
// only when he taps Send. ESLint and tests/owner-inbox.test.ts forbid every
// other import, so no webhook, scheduled job or automation can reach it.
import { cleanReply } from "@/lib/owner/inbox";
import { clearSms, isRefused, postSms } from "@/server/outbound/send-gate.server";
import { CONVERSATIONS_VERSION } from "./crm.server";
import { repliesSendingEnabled } from "./reply-switch.server";

const refused = (status: number) => status === 401 || status === 403;
const BASE = "https://services.leadconnectorhq.com";

export type ReplyResult =
  | { sent: true }
  | {
      sent: false;
      reason: "disabled" | "empty" | "no_contact" | "no_access" | "held_back" | "failed";
    };

export async function sendReply(
  token: string,
  input: { conversationId: string; message: string; flag: string | undefined; host: string | null },
): Promise<ReplyResult> {
  // Checked first, before any network call: off everywhere but the live site.
  if (!repliesSendingEnabled(input.flag, input.host)) return { sent: false, reason: "disabled" };
  const message = cleanReply(input.message);
  if (!message) return { sent: false, reason: "empty" };
  const headers = {
    Authorization: `Bearer ${token}`,
    Version: CONVERSATIONS_VERSION,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  // The recipient comes from the conversation itself, never from the browser.
  const conv = await fetch(`${BASE}/conversations/${encodeURIComponent(input.conversationId)}`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  const convBody = await conv.text().catch(() => "");
  if (!conv.ok) {
    console.error(`[owner][inbox] conversation lookup -> ${conv.status}: ${convBody}`);
    return { sent: false, reason: refused(conv.status) ? "no_access" : "failed" };
  }
  let contactId: unknown;
  try {
    const j = JSON.parse(convBody) as {
      contactId?: unknown;
      conversation?: { contactId?: unknown };
    };
    contactId = j.contactId ?? j.conversation?.contactId;
  } catch {
    contactId = undefined;
  }
  if (typeof contactId !== "string" || !contactId) return { sent: false, reason: "no_contact" };
  // Exactly one send attempt; never retried, so a text can never go twice.
  const pass = await clearSms({
    kind: "inbox_reply",
    contactId,
    token,
    ref: input.conversationId,
  });
  if (isRefused(pass)) return { sent: false, reason: "held_back" };
  const res = await postSms(pass, { message, timeoutMs: 10000 });
  if (!res.ok) {
    console.error(`[owner][inbox] send -> ${res.status}: ${await res.text().catch(() => "")}`);
    return { sent: false, reason: refused(res.status) ? "no_access" : "failed" };
  }
  return { sent: true };
}
