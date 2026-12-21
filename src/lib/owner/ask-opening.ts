// The opening of the Ask screen. Pure. It says only what is true for the
// switches as they are read for this request, the same ones the send paths use.

/** What can actually leave right now. "unread" when the check itself failed. */
export type AskSending = { quotes: boolean; replies: boolean; testList: boolean } | "unread";

export const ASK_STARTERS = [
  "Where do things stand?",
  "Quote a full detail on an SUV",
  "I just took a call",
  "Who still needs confirming?",
] as const;

export const ASK_OPENING =
  "Tell me what you need, the way you'd say it across the shop. I can price a job and build the quote, log a call you just took, confirm or move a booking, text a customer back, or tell you where things stand. Anything that goes to a customer waits for your yes.";

/** The one line about what really goes out, or null while that is still being read. */
export function askSendingLine(sending: AskSending | null): string | null {
  if (sending === null) return null;
  if (sending === "unread")
    return "I couldn't check what's switched on just now. I'll tell you before anything goes.";
  // The test list outranks every switch: while it is on, no real customer is reached.
  if (sending.testList)
    return "Test mode is on: quotes and texts go only to the approved test numbers and addresses, so nothing I send reaches a real customer yet. I'll say so each time.";
  if (!sending.quotes && !sending.replies)
    return "Sending isn't switched on here, so I can build a quote and word a text, but neither will go.";
  if (!sending.quotes)
    return "Sending quotes isn't switched on here yet: I can build one and show it to you, but it won't go. Texts do go, once you say yes.";
  if (!sending.replies)
    return "Texting isn't switched on here yet, so a text won't go. Quotes do go, by email, once you say yes.";
  return "Quotes go by email and texts go to the customer's phone, once you say yes.";
}
