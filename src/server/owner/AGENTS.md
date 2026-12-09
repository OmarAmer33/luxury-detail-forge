# src/server/owner

- Decline needs a choice first: he called the customer, or the decline text is sent (ownerDeclineRequest `how`). If the text fails nothing is deleted, so no customer is declined in silence.
- Reschedule writes status confirmed with the real job length, like Confirm: a new start time sent without a status drops the appointment back to unconfirmed, which keeps it out of his calendar.
- Text content for customer messages is re-read from the CRM at send time (findAppointment), never taken from the browser.
