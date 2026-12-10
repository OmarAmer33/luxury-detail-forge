export type SentActivity = {
  id: string;
  /** "text" is a booking text to a customer (confirmation, reminder and so on). */
  /** "nudge" is a text the app sent to the owner himself; "gap" is time the check was not running. */
  kind: "reply" | "quote" | "text" | "nudge" | "gap";
  /** For booking texts: which one, e.g. "Booking confirmed". */
  label?: string;
  /** True when no tap of his sent it (booking received, reminders). */
  automatic?: boolean;
  /** Booking texts only. "unknown" means it was started and never reported back. */
  outcome?: "sent" | "failed" | "unknown";
  recipientName: string;
  recipientDetail: string | null;
  body: string;
  sentAt: string;
};

/** The kinds the Sent screen names, in the words on its cards. */
export const SENT_KINDS: { id: SentActivity["kind"]; label: string }[] = [
  { id: "text", label: "Booking text" },
  { id: "reply", label: "Text message" },
  { id: "quote", label: "Quote" },
  { id: "nudge", label: "To you" },
];

export function sortSentActivity(items: SentActivity[]): SentActivity[] {
  return [...items].sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}

type CustomerMessageRow = {
  id: string;
  kind: string;
  recipient_name: string;
  recipient_phone: string | null;
  body: string;
  status: string;
  sent_by: string | null;
  created_at: string;
  sent_at: string | null;
};

/** A stored booking text, as a line in the sent record. */
export function customerMessageActivity(
  row: CustomerMessageRow,
  labels: Record<string, string>,
): SentActivity {
  return {
    id: `text-${row.id}`,
    kind: "text",
    label: labels[row.kind] ?? "Booking text",
    automatic: row.sent_by === null,
    outcome: row.status === "sent" ? "sent" : row.status === "failed" ? "failed" : "unknown",
    recipientName: row.recipient_name,
    recipientDetail: row.recipient_phone,
    body: row.body,
    sentAt: row.sent_at ?? row.created_at,
  };
}

type NudgeRow = {
  id: string;
  rule: string;
  about_name: string;
  body: string;
  status: string;
  created_at: string;
  sent_at: string | null;
};

/** A text the app sent to the owner, as a line in the sent record. */
export function nudgeActivity(row: NudgeRow, labels: Record<string, string>): SentActivity {
  return {
    id: `nudge-${row.id}`,
    kind: "nudge",
    label: labels[row.rule] ?? "Text to you",
    automatic: true,
    outcome: row.status === "sent" ? "sent" : row.status === "failed" ? "failed" : "unknown",
    recipientName: row.about_name,
    recipientDetail: null,
    body: row.body,
    sentAt: row.sent_at ?? row.created_at,
  };
}

/** Time the scheduled check was not running, as a line in the sent record. */
export function gapActivity(
  row: { id: string; started_at: string; gap_minutes: number | null },
  describe: (fromMs: number, toMs: number) => string,
): SentActivity | null {
  if (!row.gap_minutes) return null;
  const to = Date.parse(row.started_at);
  return {
    id: `gap-${row.id}`,
    kind: "gap",
    recipientName: "",
    recipientDetail: null,
    body: describe(to - row.gap_minutes * 60_000, to),
    sentAt: row.started_at,
  };
}
