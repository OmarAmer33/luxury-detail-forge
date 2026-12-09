// What the app can honestly know about whether the owner has laid eyes on
// something that needs him. Pure.
//
// It records two facts and nothing else:
//   - the app was open (signed in, on screen) at a certain time
//   - he tapped into a particular item (any button or link on its card)
// A card merely being drawn on a screen is NOT recorded: scrolling past is not
// looking. Whether he read a text, or thought about it, cannot be known and is
// not modelled. "Acted on" is never stored: an item that has been confirmed,
// declined, replied to or invoiced simply stops being in the list.
export const itemKey = {
  request: (appointmentId: string) => `request:${appointmentId}`,
  /** A new message from the customer is a new item: the time is part of the key. */
  message: (conversationId: string, lastAt: string) => `message:${conversationId}:${lastAt}`,
  accepted: (quoteId: string) => `accepted:${quoteId}`,
  quote: (inquiryId: string) => `quote:${inquiryId}`,
};

/** never_opened: no tap recorded. opened: he tapped into it and left it as it was. */
export type Attention = "never_opened" | "opened";

export function attentionOf(key: string, opened: ReadonlySet<string>): Attention {
  return opened.has(key) ? "opened" : "never_opened";
}

/** True when the app has been on screen at any time since the item arrived. */
export function appOpenedSince(arrivedAt: number, appOpenedAt: number | null): boolean {
  return appOpenedAt !== null && Number.isFinite(arrivedAt) && appOpenedAt >= arrivedAt;
}

/** The short words a card shows. Nothing is shown until opens have loaded. */
export const ATTENTION_WORD: Record<Attention, string> = {
  never_opened: "not opened",
  opened: "opened",
};
