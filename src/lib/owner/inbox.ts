// Inbox logic: pure and offline. CRM shapes are normalised here so the screen
// never depends on the provider's field names.
import { isAutomaticText } from "@/lib/messaging/automatic-texts";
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
  /** True when the last thing sent was an automatic notice, not written by a person. */
  lastAutomatic?: boolean;
  /** What really happened here. Absent only on records built before it existed. */
  standing?: Standing;
  /**
   * The test list is on and this number is not on it, so a reply would be held
   * back. Decided on the server, per conversation; the list itself never leaves it.
   */
  sendHeld?: boolean;
};

/**
 * Where a conversation really stands. An automatic notice is never an answer:
 * only something a person sent counts as answered.
 *
 * - "waiting": the customer wrote, or asked for a time through the website and
 *   that request is still open, and no person has replied since.
 * - "answered": a person replied after the customer's last message or request.
 * - "automatic": no person's message reached them (only automatic notices, or
 *   a text that failed) and nothing of the customer's is known to be open.
 *   Never called answered, never counted as waiting.
 */
export type Standing = {
  state: "waiting" | "answered" | "automatic";
  /** What the customer last did: wrote a message, or asked for a time through the website. */
  ask: "wrote" | "requested" | null;
  /** When they did it (ISO). Always set while waiting. */
  askedAt: string | null;
  /** An automatic notice went out after it. */
  notice: boolean;
  /** A message a person sent since then failed to reach them. It answers nobody. */
  undelivered?: true;
  /** For a website request that is no longer open: what became of it. */
  request?: "booked" | "gone";
};

export type Message = {
  id: string;
  direction: "inbound" | "outbound";
  body: string;
  at: string; // ISO
  /** Sent by the system, not typed by a person. */
  automatic?: boolean;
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

/** Who sent a message, as the CRM records it. These were not written by a person. */
const AUTOMATIC_SOURCES = new Set(["workflow", "campaign", "bulk_actions"]);
/**
 * The one test for "nobody typed this". Either the CRM says a workflow sent
 * it, or it is one of the shop's own templated texts: those go out by the same
 * route as a typed reply, so only their wording tells them apart.
 */
export function isAutomaticSend(m: { source?: unknown; body?: unknown }): boolean {
  return (
    AUTOMATIC_SOURCES.has(typeof m.source === "string" ? m.source.trim() : "") ||
    isAutomaticText(typeof m.body === "string" ? m.body : null)
  );
}
/** A booking request made through the website shows in the thread as this entry. */
const REQUEST_TYPE = "TYPE_ACTIVITY_APPOINTMENT";
const REQUEST_PREFIX = "Website request";
/** A message that never reached the customer answers nobody. */
const NOT_DELIVERED = new Set(["failed", "undelivered"]);

/**
 * Text fit to read on one line: web addresses and image links are removed, so
 * a preview is words rather than a link dumped into it.
 */
export function readableText(body: string, keepLines = false): string {
  const t = body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\((?:https?:\/\/|www\.)[^)]*\)/g, "$1")
    .replace(/<?(?:https?:\/\/|www\.)[^\s<>)\]]+>?/g, " ")
    .replace(/[[\]()]{1,2}(?=\s|$)/g, " ");
  return keepLines
    ? t
        .replace(/[ \t]+/g, " ")
        .replace(/ ?\n ?/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
    : t.replace(/\s+/g, " ").trim();
}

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
  const lastDirection = r["lastMessageDirection"] === "outbound" ? "outbound" : "inbound";
  const lastAutomatic =
    lastDirection === "outbound" &&
    (r["lastOutboundMessageAction"] === "automated" ||
      isAutomaticSend({ body: r["lastMessageBody"] }));
  // What the list alone can say. A thread read (standingFromThread) says more.
  const standing: Standing =
    lastDirection === "inbound"
      ? { state: "waiting", ask: "wrote", askedAt: lastAt, notice: false }
      : lastAutomatic
        ? { state: "automatic", ask: null, askedAt: null, notice: true }
        : { state: "answered", ask: null, askedAt: null, notice: false };
  return {
    id,
    contactId: str(r["contactId"]),
    name: str(r["fullName"]) ?? str(r["contactName"]) ?? str(r["phone"]) ?? "Unknown customer",
    phone: str(r["phone"]),
    email: str(r["email"]),
    vehicle: str(r["vehicle"]),
    preview: readableText(str(r["lastMessageBody"]) ?? ""),
    lastAt,
    lastDirection,
    lastAutomatic,
    standing,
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
  const direction = r["direction"] === "outbound" ? "outbound" : "inbound";
  const text = readableText(body, true);
  if (!text) return null;
  return {
    id,
    body: text,
    at,
    direction,
    ...(direction === "outbound" && isAutomaticSend({ source: r["source"], body })
      ? { automatic: true }
      : {}),
  };
}

/** Where a conversation stands; records without one are read from their last message. */
export function standingOf(c: Conversation): Standing {
  if (c.standing) return c.standing;
  return c.lastDirection === "inbound"
    ? { state: "waiting", ask: "wrote", askedAt: c.lastAt, notice: false }
    : { state: "answered", ask: null, askedAt: null, notice: false };
}

/** What became of a website request: still open, booked, gone, or not known. */
export type RequestFate = "open" | "booked" | "gone" | "unknown";

/**
 * Reads the whole thread to say what really happened. Walks it oldest first:
 * a customer's message or website request opens a wait; only a delivered
 * message a person sent closes it. Automatic notices never do.
 */
export function standingFromThread(
  raw: unknown[],
  fate: (appointmentId: string | null) => RequestFate,
): Standing {
  const rows = raw
    .map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>) : null))
    .filter((m): m is Record<string, unknown> => m !== null)
    .map((m) => ({ m, at: toIso(m["dateAdded"]) }))
    .filter((x): x is { m: Record<string, unknown>; at: string } => x.at !== null)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let ask: Standing["ask"] = null;
  let askedAt: string | null = null;
  let appointmentId: string | null = null;
  let notice = false;
  let answered = false;
  let failed = false;
  for (const { m, at } of rows) {
    const type = str(m["messageType"]) ?? "";
    if (type === REQUEST_TYPE) {
      if (!(str(m["body"]) ?? "").startsWith(REQUEST_PREFIX)) continue;
      const data = (m["activity"] as { data?: { id?: unknown } } | undefined)?.data;
      ask = "requested";
      askedAt = at;
      appointmentId = str(data?.id);
      notice = false;
      answered = false;
      failed = false;
      continue;
    }
    if (!TEXT_TYPES.has(type)) continue;
    if (m["direction"] !== "outbound") {
      ask = "wrote";
      askedAt = at;
      appointmentId = null;
      notice = false;
      answered = false;
      failed = false;
    } else if (NOT_DELIVERED.has(str(m["status"]) ?? "")) {
      failed = true;
    } else if (isAutomaticSend(m)) {
      notice = true;
    } else {
      answered = true;
    }
  }
  if (answered) return { state: "answered", ask, askedAt, notice };
  const lost = failed ? { undelivered: true as const } : {};
  if (ask === "wrote") return { state: "waiting", ask, askedAt, notice, ...lost };
  if (ask === "requested") {
    const f = fate(appointmentId);
    // Not being able to check is not proof it was handled.
    if (f === "open" || f === "unknown") return { state: "waiting", ask, askedAt, notice, ...lost };
    return { state: "automatic", ask, askedAt, notice, ...lost, request: f };
  }
  return { state: "automatic", ask: null, askedAt: null, notice, ...lost };
}

/**
 * When the customer wrote the message nobody has answered (ISO), or null.
 * Today, the Inbox and the owner's reminder texts all key on this one moment,
 * so "seen" on one is "seen" on all. A website request is not included: that
 * is a request, and is tracked as one.
 */
export function unansweredSince(c: Conversation): string | null {
  const s = standingOf(c);
  return s.state === "waiting" && s.ask === "wrote" ? (s.askedAt ?? c.lastAt) : null;
}

/** Minutes the customer has waited for a person to reply; null when nobody is waiting. */
export function waitingMinutes(c: Conversation, now: number): number | null {
  const s = standingOf(c);
  if (s.state !== "waiting") return null;
  return Math.max(0, Math.floor((now - Date.parse(s.askedAt ?? c.lastAt)) / 60000));
}

/**
 * What actually happened, in plain words, for a row that is not simply
 * answered. Carries no time of its own: the row shows one clock.
 */
export function standingLine(c: Conversation): string | null {
  const s = standingOf(c);
  if (s.state === "answered") return null;
  const did =
    s.ask === "wrote"
      ? "They wrote to you"
      : s.ask === "requested"
        ? "They asked for a time on the website"
        : null;
  const tried = s.undelivered ? "a text to them was not delivered" : null;
  const sent = s.notice ? "only an automatic notice went out" : null;
  const what = [tried, sent].filter(Boolean).join(", ");
  if (s.state === "waiting")
    return `${did ?? "They are waiting"} · ${what ? `${what}, ` : ""}no one has replied`;
  const up = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  const tail = what ? ` ${up(what)}; no one has reached them.` : "";
  if (s.request === "booked") return `${did} · it is booked.${tail}`;
  if (s.request === "gone") return `${did} · that request is no longer open.${tail}`;
  return `${what ? `${up(what)}.` : "No reply has been sent."} Nothing from the customer is here, and no one has reached them.`;
}

/** Who the preview line is from, so an automatic notice never reads as his words. */
export function previewLead(c: Conversation): string {
  if (c.lastDirection !== "outbound") return "";
  if (c.lastAutomatic) return "Automatic notice: ";
  // His words are only "You:" when they reached the customer or stand as his reply.
  return standingOf(c).state === "answered" ? "You: " : "Not delivered: ";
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
 * the top; then the ones only automatic notices reached; then the ones a
 * person answered. Both most recent first.
 */
export function sortConversations(cs: Conversation[]): Conversation[] {
  const rank = { waiting: 0, automatic: 1, answered: 2 } as const;
  const since = (c: Conversation) => Date.parse(standingOf(c).askedAt ?? c.lastAt);
  return [...cs].sort((a, b) => {
    const ra = rank[standingOf(a).state];
    const rb = rank[standingOf(b).state];
    if (ra !== rb) return ra - rb;
    return ra === 0 ? since(a) - since(b) : Date.parse(b.lastAt) - Date.parse(a.lastAt);
  });
}

/** The states the Inbox names, in the words on its cards. */
export const INBOX_STATES = {
  waiting: "Waiting for a reply",
  automatic: "No reply sent",
  answered: "Answered",
} as const;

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
/** A reply the test list would hold, or did hold: said before the tap and after it. */
export const SEND_HELD_BUTTON = "Not on the test list — nothing would be sent";
export const sendHeldNote = (name: string) =>
  `${name}'s number isn't on the test list, so a reply would be held back and nothing would be sent. Call instead.`;
export const sendHeldAfter = (name: string) =>
  `Nothing was sent: the test list held back the text to ${name}. Call instead.`;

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
