# src/server/booking

- owner-sms.server.ts texts the shop's own phone about a new booking and must never be given a customer's contact: the recipient is the contact in OWNER_SMS_CONTACT_ID, never anything from the booking.
- It is off unless OWNER_BOOKING_SMS_ENABLED is exactly "true" and the host is topeliteauto.com, checked before any network call, so previews and tests can never text anyone.
- One attempt, own timeout, never throws: the booking endpoint starts it after the save, alongside the CRM and email work, so it cannot hold either back.
- The body carries no opt-out or sign-off wording, because the messaging platform appends its own.
