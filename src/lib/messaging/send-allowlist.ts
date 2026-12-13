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

/** The one line Today shows. null when there is nothing to say. */
export function sendListLine(s: SendListStatus | undefined): string | null {
  if (!s) return null;
  const n = s.refusals.length;
  const held = n === 1 ? "1 message was held back" : `${n} messages were held back`;
  if (s.on) {
    const allowed = s.phones + s.emails;
    const who =
      allowed === 0
        ? "Test list is on and nothing on it could be read, so no message can go out."
        : `Test list is on: messages only go to ${allowed === 1 ? "1 approved number or address" : `${allowed} approved numbers and addresses`}.`;
    return n ? `${who} ${held}.` : who;
  }
  return n ? `${held} by the test list in the last 14 days. The list is off now.` : null;
}
