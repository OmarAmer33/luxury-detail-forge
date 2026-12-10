## 4. The design

```text
inquiry / request ─┐
quote (Wave) ──────┤
booking (CRM) ─────┼──> JOB (one car, one visit) ──> one Wave invoice
                   │        └─ money ledger: 0..n events ──> Wave payments
customer, vehicle ─┘
```

**The job.** One record per car per visit: customer, vehicle, service, links to the request, the Wave estimate, the CRM appointment and the Wave invoice. Created when a request is confirmed or a quote is accepted, whichever comes first; the other attaches to it. Jobs exist only from the go-live line forward; nothing is back-filled from history.

**The ledger.** Each event: job, amount, method, time taken, who recorded it, where it came from (recorded in the app, or read from Wave), the Wave payment id, and its write state. No "deposit" or "balance" type and no order. Owed = invoice total minus the ledger, always derived. An event is never edited; a mistake is a reversing event, which removes the Wave payment and keeps both rows.

**Write states, visible.** Saving, Saved in Wave, Not saved (with the reason and Retry), Not sure (the app is checking Wave). "Not saved" and "Not sure" show on the job and as a line on Today, the same way missed bookings do. Nothing is caught and dropped.

**One write module.** A single server module is the only code allowed to change Wave, called only from the owner's tap, with the same guards as quote sending: owner signed in, switch on, live site only, off everywhere else. The existing read module keeps refusing writes. Steps for every write: claim in our records, read Wave for our key, write only if absent, store the Wave id, read back to confirm.

**Online payments.** Read from the job's invoice when a job is opened and by the existing scheduled run; each Wave payment id enters the ledger once.

**Settings, empty until he answers.** When he is prompted to collect (at acceptance, before work, at handover, or any mix), deposit as amount or percent with a minimum and a rule for small jobs, which account each method lands in, and the catch-all product for work not in the catalogue. With a setting unset, the app prompts for nothing and assumes nothing; he can still record money on a job at any time.

**Screens, one action each.**
- Job: who, what car, what work, total, taken so far, still owed, and one button: Take payment.
- Take payment: amount (pre-filled with what is owed, editable), method as four big buttons, Save. Then the saved state.
- Prompt: at the configured moment the job card says what is owed and offers Take payment. No instruction to remember.
- Money: collected and owed come from the ledger, counted from the go-live line.

**Tests.** The write module runs against a stand-in for Wave that records every call: same key twice makes one invoice and one payment; a timeout leads to a read, not a second write; a refusal shows as Not saved; nothing can import the module except the one owner action; off on every non-live host. No test contacts Wave.

## 5. Build order, each step gated

1. Jobs and ledger, read-only: jobs form from confirmed requests and accepted quotes; ledger fills from Wave reads. No writes. Safe to build on approval.
2. Write module against the stand-in, locked off, with the Take payment screens.
3. Write test in a test business (needs your decision in section 3).
4. Settings filled from Derrick's answers; prompts switched on.
5. Go live on your instruction only.

## 6. For you to do in Wave, not code

- Deactivate each of the four checkout links (Wave, Checkouts), and remove them from wherever they are published or saved: text templates, email signatures, Google profile, social bios. The website code contains none.
- Confirm whether partial payments on an invoice link are allowed in his Wave payment settings.
- Stop taking deposits on estimates once this is live.

## 7. Questions only Derrick can answer (blocking step 4, not steps 1 to 3)

- When does he take money, and does it vary by job size?
- How does he take a card in person today?
- Deposit: amount or percent, any minimum, and what happens on a small job.
- Where cash, card and transfers should land in his accounts (he or his bookkeeper).
- Does he want the invoice to exist from acceptance, or only once work is done? It changes when his books show the sale.

## 8. Not verified

- That any write succeeds; how Wave treats a repeated invoice number; what the customer invoice page offers.
- That checkout payments are absent from every read: the connection has no such record type, but I did not compare against his Wave screens.
- Whether the Wave login is Derrick's own, and so who can make a test business.
- How the app would text an invoice link; that is a customer send and stays locked.
