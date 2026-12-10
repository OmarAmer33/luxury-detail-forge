# Owner logic rules

- Money uses lastSevenDays, never a calendar week; BUCKET_LABELS names quote states for both Money and Quotes.
- The app surfaces work, not bookkeeping: Money totals only work states (BUCKETS: open, gone quiet). Accepted-not-invoiced and expired are never totalled as money, because the books cannot say what was paid; no toggle brings them back.
- The go-live line is owner_app_started_at(): the first first-run tap by a non-support owner, written once (never moved by a later tap). Money counts nothing dated before that day, and a quote accepted before it is history (needsBooking/isHistory in quotes.ts): listed, never shown or texted as needing action.
- Demo appointment times are measured from the last half hour (onTheHalfHour), not from the load instant, so separately loaded screens agree and times read like real slots.
- Items with no car of their own (conversations, Wave quotes) get one only through withVehiclesOnFile at the route, matched on phone/email and prefixed "On file:"; never matched on name, never invented.
- Every dated figure on Money, the job count included, uses moneyWindow; a count on a different window from its neighbours is a bug. Jobs are placed by their own start time (bookedInWindow) because an appointment records no confirm time.
- Inbox order is sortConversations (waiting first, longest wait on top; then answered, newest first), the same rule as Today's replies; the view applies it too so every path agrees.
