export type SentActivity = {
  id: string;
  /** "text" is a booking text to a customer (confirmation, reminder and so on). */
  kind: "reply" | "quote" | "text";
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
