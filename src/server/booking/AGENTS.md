# src/server/booking

- owner-sms.server.ts texts the shop's own phone about a new booking and must never be given a customer's contact: the recipient is the contact in OWNER_SMS_CONTACT_ID, never anything from the booking.
- OWNER_SMS_NUMBER, when set, must be the phone number on that same record: the send gate checks it instead of looking the record up, which the form's access cannot do. Unset, the text is held back as "unchecked" whenever a test list is on.
- It is off unless OWNER_BOOKING_SMS_ENABLED is exactly "true" and the host is topeliteauto.com, checked before any network call, so previews and tests can never text anyone.
- One attempt, own timeout, never throws: the booking endpoint starts it after the save, alongside the CRM and email work, so it cannot hold either back.
- The body carries no opt-out or sign-off wording, because the messaging platform appends its own.
- Services are split in src/lib/services.ts: a known same-day length is booked into a slot; anything else (2 days or more, or no fixed length) is a request for a quote. The form posts those to /api/public/request-quote (quote-request.server.ts), which saves the lead (kind "quote", no date or time), puts the contact in the CRM and emails the shop. It must never create an appointment, text anyone, or accept a bookable service; the owner app may not import it (owner-isolation test).
- Closed days live in the closed_dates table (owner-editable in Account), never in code. The picker and the submit check both go through closedOn; the booking endpoint re-reads the list before saving. CLOSED_FLOOR (25 Dec, 1 Jan) applies only when the list cannot be read, so a failed read never re-opens a holiday; an emptied list is the owner's call.
- A new endpoint writes its outcome onto the row, retries that write once, and logs [outcome-not-recorded] if both fail.
