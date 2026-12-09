# src/server/owner

- Decline needs a choice first: he called the customer, or the decline text is sent (ownerDeclineRequest `how`). If the text fails nothing is deleted, so no customer is declined in silence.
- Reschedule writes status confirmed with the real job length, like Confirm: a new start time sent without a status drops the appointment back to unconfirmed, which keeps it out of his calendar.
- Text content for customer messages is re-read from the CRM at send time (findAppointment), never taken from the browser.
- wave.server.ts is the only file that names the Wave connection and it can only read: every document must be a `query` (assertReadOnly, before any network call), the business id and name are pinned, and a different business is refused. Sending a quote stays in quote-send.server.ts, locked.
- Wave values are mapped in src/lib/owner/wave-map.ts and never guessed: a quote is placed in time by when it was written (createdAt), never by the date printed on it, because estimates are dated ahead; a step Wave reports without a time goes in `undated` and is named on screen instead of counted in a window.
- Collected counts an estimate deposit once, when paid; the same money repeated on the invoice (origin ESTIMATE) is left out. Negative entries are refunds and come off the total.
- The quote builder prices only from the live Wave price list passed in as `catalog`; if it can't be read nothing is priced. The snapshot in quotes-catalog.ts is for the demo and tests only, never a fallback.
- A Wave failure never becomes a number: Money and Quotes show the reason (not linked / no access / couldn't read) and keep everything else working.
