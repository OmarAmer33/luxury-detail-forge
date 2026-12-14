# src/server/messaging

- customer-sms.server.ts is the only place a booking text to a customer is sent. Exactly three files may import it: the booking endpoint (booking received), src/lib/owner/requests.functions.ts (confirm, move, decline) and reminders.server.ts (reminders, imported only by the scheduled run). ESLint and tests/customer-messages.test.tsx enforce it.
- Off unless CUSTOMER_TEXTS_ENABLED is exactly "true" and the host is topeliteauto.com, checked before any database or network call, so previews and tests can never text a customer.
- Record first, then send once: a row in customer_messages (unique dedupe key) is written before the send, so a text that cannot be recorded is not sent and the same text can never go twice. Never retry.
- Consent is the booking form's transactional box only, matched on the last ten digits, newest booking wins; the marketing box is never read here.
- All wording lives in src/lib/messaging/customer-messages.ts so the owner app shows the exact text before he taps. Bodies carry no opt-out or sign-off wording and only the shop number (908) 293-3934, never the messaging number; bodyProblem() blocks a send that breaks this.
- Reminders run inside the shared scheduled run (src/server/schedule), which is the only importer of reminders.server.ts; see that folder's AGENTS.md for the secret and schedule.
- Customer booking texts send automatically by the owner's decision: the one exception to "nothing reaches a customer without a tap". Replies and quotes still need his tap.
- A reminder that was due and did not go is written in the run's record (ReminderRun.notSent: appointment id, kind, reason; never a name or number), so due minus sent is always explained. Add a reason there for any new way a reminder can be skipped.
