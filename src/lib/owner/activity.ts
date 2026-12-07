export type SentActivity = {
  id: string;
  kind: "reply" | "quote";
  recipientName: string;
  recipientDetail: string | null;
  body: string;
  sentAt: string;
};

export function sortSentActivity(items: SentActivity[]): SentActivity[] {
  return [...items].sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}
