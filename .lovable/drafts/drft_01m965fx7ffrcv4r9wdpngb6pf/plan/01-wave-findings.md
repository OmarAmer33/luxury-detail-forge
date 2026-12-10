# Forward money flow: Wave findings, then the plan

No code, no writes. Three read-only calls were made to Wave (schema twice, one settings read); a fourth was refused by Wave for its format and read nothing.

## 1. What the app can write to Wave

The connection's permissions cover invoices, estimates, customers, products and transactions for writing. No write has been attempted, so "exists" below means Wave offers it and the permission is there, not that it has been seen to work.

| Need | Exists? | What it requires | What is missing |
|---|---|---|---|
| Create a customer | Yes | Name; email, phone optional | No duplicate guard. Read back by email only, not phone |
| Create an invoice | Yes | Customer, lines; we may choose the invoice number and a reference | Every line must be a catalogue product; no free-text line |
| Approve / mark sent | Yes | Invoice id | |
| Send an invoice | Yes, email only | Recipient address. Emailing is switched on for this business | No text delivery |
| Payment link for an invoice | No call to make one | Each invoice has a customer page address; his invoices allow card payment | Cannot request a part amount (a deposit) through an invoice link. Not confirmed the page shows a Pay button |
| Record a payment on an invoice | **Yes** | Invoice, amount, date, method, and which account it lands in | No retry key. No refund call; a recorded payment can be edited or deleted |
| Payment methods | Cash, credit card, bank transfer, cheque, PayPal, other | | Recording "credit card" records it; it does not charge a card |
| Create / send an estimate | Yes | Same shape as invoice; can carry a deposit as amount or percent | Email only |
| Mark estimate accepted | Yes | Estimate id | |
| Convert estimate to invoice | Yes | Estimate id; returns the invoice id | No retry key |
| Record a deposit on an estimate | Yes | Estimate, amount, date, method | This is the path that produced the deposit/credit double count |
| Read back a write | Partly | Invoice by its number or by the estimate it came from; payments listed on one invoice with their notes | **No retry key on any invoice, estimate or payment call** |
| Be told when a customer pays online | **No** | | No notifications. The app only learns by reading |
| See or switch off checkout links | **No** | | They do not exist in the connection at all. Their payments cannot be read either |

Accounts a payment can land in today: BUSINESS CHECKING ...0964, Cash on Hand, Wave Payments.

## 2. What this forces

- **The one-path idea survives.** "Paid cash" can be written to Wave by the app.
- **Retry safety must be built by us.** Wave offers none. Each write is claimed in our records first, stamped with our own key (invoice number/reference for invoices, the note for payments), and after any unclear result the app reads Wave for that key before writing again.
- **Money lives on the invoice, never on the estimate.** One invoice per job, any number of payments against it, in any order. This is what makes "deposit first", "all up front" and "pay at the end" the same mechanism, and it avoids the estimate-deposit path that double counted.
- **"The app is the only way in" is true for money he takes in person, not for cards paid online.** Wave records those itself. They land on the same job invoice, and the app picks them up by reading. I disagree with wording the rule as "every event is written by the app"; the accurate rule is "every payment lands on a job's invoice".
- **A deposit link for a part amount is not available.** If he wants a deposit paid online before work, the options are a full-amount invoice link or an estimate with a deposit. That choice waits on his answer about when he collects.
- **Checkout links can only be retired by hand**, and until they are, money through them is invisible to the app.

## 3. A write test is needed, and it is your call

Nothing above proves a write lands, how Wave reacts to a repeated invoice number, or what the customer page shows. That cannot be learned in his books. Options: a second, empty test business under a Wave login you control, connected separately; or accept an untested first live write. I recommend the first. **Blocking: I stop here on anything that writes until you choose.**
