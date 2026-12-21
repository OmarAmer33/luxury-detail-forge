// The send allow-list, as pure rules. SEND_ALLOWLIST is a comma-separated list
// of phone numbers and email addresses. Empty or unset means there is no list
// and every send behaves exactly as it always has. When it holds anything, a
// message may only go to a destination on it.
import { lastTen } from "./consent";

export type SendAllowlist = { phones: Set<string>; emails: Set<string>; unreadable: number };

/** null when there is no list. A list with only unreadable entries allows nobody. */
export function parseAllowlist(raw: string | null | undefined): SendAllowlist | null {
  const entries = (raw ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
  if (!entries.length) return null;
  const list: SendAllowlist = { phones: new Set(), emails: new Set(), unreadable: 0 };
  for (const entry of entries) {
    if (entry.includes("@")) list.emails.add(entry.toLowerCase());
    else if (entry.replace(/\D/g, "").length >= 10) list.phones.add(lastTen(entry));
    else list.unreadable += 1;
  }
  return list;
}

/** Matched on the last ten digits, so formatting never matters. */
export const phoneAllowed = (list: SendAllowlist, phone: string | null | undefined): boolean => {
  const key = lastTen(phone);
  return key.length === 10 && list.phones.has(key);
};

/** Matched trimmed and without regard to case. */
export const emailAllowed = (list: SendAllowlist, email: string | null | undefined): boolean =>
  list.emails.has((email ?? "").trim().toLowerCase());

export type RefusalReason = "not_listed" | "no_number" | "unchecked";
export type SendChannel = "sms" | "email";

/** A message that was refused, as the app shows it. */
export type SendRefusal = {
  id: string;
  kind: string;
  channel: SendChannel;
  destination: string;
  reason: string;
  firstAt: string;
  lastAt: string;
  times: number;
};
export type SendListStatus = {
  /** Whether a list is set on the server answering. */
  on: boolean;
  phones: number;
  emails: number;
  unreadable: number;
  refusals: SendRefusal[];
};

const REASON_WORDS: Record<string, string> = {
  not_listed: "Not on the test list",
  no_number: "No phone number on the contact, so it couldn't be checked against the test list",
  unchecked:
    "The contact's number couldn't be looked up, so it couldn't be checked against the test list",
};
export const refusalWords = (reason: string): string => REASON_WORDS[reason] ?? reason;

const KIND_WORDS: Record<string, string> = {
  owner_booking_text: "New-booking text to the shop",
  owner_nudge: "Reminder text to the shop",
  inbox_reply: "Reply to a customer",
  booking_shop_email: "New-booking email to the shop",
  quote_request_shop_email: "Quote-request email to the shop",
  quote: "Quote to a customer",
};
export const kindWords = (kind: string): string =>
  KIND_WORDS[kind] ??
  (kind.startsWith("customer_text:")
    ? `Text to a customer (${kind.slice("customer_text:".length).replace(/_/g, " ")})`
    : kind);

/** The words on the strip at the top of every screen, and the heading in Account. */
export const TEST_MODE_LABEL = "Test mode";

/**
 * Test mode in his words, for Account. Empty when it is off and held nothing
 * back, so nothing is drawn. It is our setting, not a fault of his shop, so no
 * line reads as an alarm, and none says a customer is reached while it is on.
 */
export function testModeLines(s: SendListStatus | undefined): string[] {
  if (!s) return [];
  if (!s.on) return s.refusals.length ? ["Test mode is off now."] : [];
  const lines =
    s.phones + s.emails === 0
      ? [
          "Test mode is on, and its list of test numbers and addresses couldn't be read, so no text or quote can go out from this app at all.",
        ]
      : [
          "Test mode is on. No real customer gets a text or a quote from this app yet.",
          "While the app is being set up, texts and quotes go only to a short list of test numbers and addresses. Anything else is held back: it is not sent, and it says so when you try.",
        ];
  if (s.unreadable > 0)
    lines.push(
      s.unreadable === 1
        ? "1 entry on the test list couldn't be read and is ignored."
        : `${s.unreadable} entries on the test list couldn't be read and are ignored.`,
    );
  lines.push("You can't switch it off from here. It comes off when the app is set to go live.");
  return lines;
}

/** How many messages test mode held back in the days shown, or null for none. */
export function heldCountLine(s: SendListStatus | undefined): string | null {
  const n = s?.refusals.length ?? 0;
  if (n === 0) return null;
  return `${n === 1 ? "1 message was" : `${n} messages were`} held back in the last 14 days.`;
}
