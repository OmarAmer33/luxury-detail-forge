// Inbox logic: pure and offline. CRM shapes are normalised here so the screen
// never depends on the provider's field names.
import { formatDuration } from "./time";

export type Conversation = {
  id: string;
  contactId: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  /** Optional contact vehicle; unknown real records say so rather than inventing one. */
  vehicle?: string | null;
  preview: string;
  lastAt: string; // ISO
  lastDirection: "inbound" | "outbound";
};

export type Message = {
  id: string;
  direction: "inbound" | "outbound";
  body: string;
  at: string; // ISO
};

/** More than this long without a reply earns the overdue badge. */
export const OVERDUE_AFTER_MIN = 60;

// Message types that carry text he can read and answer. Calls and activity
// entries are left out: call tracking is not set up.
const TEXT_TYPES = new Set([
  "TYPE_SMS",
  "SMS",
  "TYPE_EMAIL",
  "Email",
  "TYPE_WEBCHAT",
  "TYPE_LIVE_CHAT",
  "TYPE_FACEBOOK",
  "TYPE_INSTAGRAM",
  "TYPE_WHATSAPP",
  "TYPE_GMB",
]);

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function toIso(v: unknown): string | null {
  const t = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function normalizeConversation(raw: unknown): Conversation | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r["id"]);
  const lastAt = toIso(r["lastMessageDate"] ?? r["dateUpdated"]);
  const type = str(r["lastMessageType"]);
  if (!id || !lastAt) return null;
  if (type && !TEXT_TYPES.has(type)) return null;
  return {
    id,
    contactId: str(r["contactId"]),
    name: str(r["fullName"]) ?? str(r["contactName"]) ?? str(r["phone"]) ?? "Unknown customer",
    phone: str(r["phone"]),
    email: str(r["email"]),
    vehicle: str(r["vehicle"]),
    preview: str(r["lastMessageBody"]) ?? "",
    lastAt,
    lastDirection: r["lastMessageDirection"] === "outbound" ? "outbound" : "inbound",
  };
}

export function normalizeMessage(raw: unknown): Message | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r["id"]);
  const body = str(r["body"]);
  const at = toIso(r["dateAdded"]);
  const type = str(r["messageType"]);
  if (!id || !body || !at || (type && !TEXT_TYPES.has(type))) return null;
  return { id, body, at, direction: r["direction"] === "outbound" ? "outbound" : "inbound" };
}

/** Minutes the customer has waited for a reply; null once he has answered. */
export function waitingMinutes(c: Conversation, now: number): number | null {
  if (c.lastDirection !== "inbound") return null;
  return Math.max(0, Math.floor((now - Date.parse(c.lastAt)) / 60000));
}

export function isOverdue(c: Conversation, now: number): boolean {
  const w = waitingMinutes(c, now);
  return w !== null && w > OVERDUE_AFTER_MIN;
}

export function waitingLabel(min: number): string {
  return min < 1 ? "Waiting just now" : `Waiting ${formatDuration(min)}`;
}

/** Red is reserved for a customer who has already waited over four hours. */
export function replyUrgency(c: Conversation, now: number): "routine" | "watch" | "urgent" | null {
  const waiting = waitingMinutes(c, now);
  if (waiting === null) return null;
  if (waiting > 240) return "urgent";
  if (waiting > 60) return "watch";
  return "routine";
}

/**
 * The same rule as Today: people waiting on a reply first, the longest wait at
 * the top; then the ones he has answered, most recent first.
 */
export function sortConversations(cs: Conversation[]): Conversation[] {
  const waiting = (c: Conversation) => c.lastDirection === "inbound";
  return [...cs].sort((a, b) => {
    if (waiting(a) !== waiting(b)) return waiting(a) ? -1 : 1;
    const ta = Date.parse(a.lastAt);
    const tb = Date.parse(b.lastAt);
    return waiting(a) ? ta - tb : tb - ta;
  });
}

/** The two states the Inbox names, in the words on its cards. */
export const INBOX_STATES = { waiting: "Waiting for a reply", answered: "Answered" } as const;

/** Digits only, last ten: 9082933934, 908-293-3934 and +1 (908) 293-3934 are one number. */
export const phoneKey = (p: string | null): string => {
  const d = p ? p.replace(/\D/g, "") : "";
  return d.length >= 10 ? d.slice(-10) : "";
};

export type OpenQuote = { label: string; email: string | null; phone: string | null };

/** The open quote for this customer, matched by email or phone. */
export function openQuoteFor(c: Conversation, quotes: OpenQuote[]): OpenQuote | null {
  const email = c.email?.toLowerCase() ?? "";
  const phone = phoneKey(c.phone);
  return (
    quotes.find(
      (q) =>
        (email && q.email?.toLowerCase() === email) ||
        (phone !== "" && phoneKey(q.phone) === phone),
    ) ?? null
  );
}

export const MAX_REPLY_CHARS = 1000;

export function cleanReply(text: string): string | null {
  const t = text.trim();
  return t && t.length <= MAX_REPLY_CHARS ? t : null;
}

/** A tel: link that dials the number. */
export function telHref(phone: string): string {
  const d = phone.replace(/[^\d+]/g, "");
  return `tel:${d}`;
}

/**
 * "denied" = the connection was refused access to messages (permissions), not an outage.
 * "unlinked" = the app has no CRM connection at all yet.
 */
export type InboxList = {
  access: "ok" | "denied" | "unlinked";
  conversations: Conversation[];
  sendingEnabled: boolean;
  /** Why replies can't be sent: this isn't the real site, or the switch is off there. */
  sendingLock?: SendingLock;
};
export type SendingLock = "preview" | "off";
export type ThreadResult = { access: "ok" | "denied" | "unlinked"; messages: Message[] };

export const NO_ACCESS_READ =
  "Messages can't be loaded because the connection doesn't have access to them.";
export const NO_ACCESS_SEND =
  "Not sent — the connection doesn't have permission to send texts. Nothing went to the customer.";
export const SEND_LOCKED = "Replies send only from topeliteauto.com";

/** The locked Send button and the line under the reply box, for the lock he actually has. */
export function sendLockWords(lock: SendingLock): { button: string; note: string } {
  return lock === "off"
    ? {
        button: "Replying isn't switched on yet",
        note: "You can review a reply here, but replying from here isn't switched on yet and no customer can be texted.",
      }
    : {
        button: SEND_LOCKED,
        note: "You can review a reply here, but sending is switched off on this preview and no customer can be texted.",
      };
}
