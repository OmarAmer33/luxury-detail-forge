# Send the quote email ourselves, with a link that works

## What I checked before planning

- Today both quote paths end in Wave's own email: a new quote (`sendQuote`) and "email it again" (`sendQuoteAgain`) both call `estimateSend` through `sendWaveEstimate` in the send gate. There is no other caller.
- Wave does have a mark-as-sent call. I read Wave's live schema through the shop's Wave connection (a read, nothing changed): `estimateMarkSent` takes the quote id, a required "how it was sent" value (`MARKED_SENT`, `SHARED_LINK`, `GMAIL`, `WAVE`, and others) and an optional `sentAt` time.
- The readers already cope with a quote Wave shows as sent with no sent time: `estimateToQuote` treats status `SENT` without `lastSentAt` as "sent, undated", and the open-quote list, the chase path and the link-text path all accept that (`quoteHas` counts undated steps).
- `viewUrl` is already read for the quotes list, but the create and approve calls on the send path do not ask for it yet.
- A quote does not carry a vehicle. The assistant's quote holds the customer, the lines, the size he said (car / SUV / large SUV or truck), any discount and the total. No make or model is recorded anywhere on it.
- `tests/quote-send.test.ts` currently forbids `estimateMarkSent` in the send module. That rule will be changed on purpose.

## What I have not been able to confirm yet (the plan's first steps settle them)

1. Whether `estimateMarkSent` fills `lastSentAt`, moves the status to SENT from "saved", and sends nothing to the customer. Wave's schema does not say.
2. Whether the customer page at `viewUrl` opens for a quote that is saved but not yet marked sent.
3. Whether the email service has link tracking switched on for `mail.topeliteauto.com`. If it does, it would wrap our link the same way Wave's does, and the whole fix would be undone.

## Steps, in build order

### 1. Settle the three unknowns on the shop's own test record only
- Read the email service's domain settings for `mail.topeliteauto.com` (a read). If click tracking is on, stop and report: turning it off is a live setting and needs your say-so.
- In Wave, on the existing test customer "ZZ TEST - DELETE ME" (omar@priklpay.com) only: write one quote, approve it, open its `viewUrl`, call `estimateMarkSent`, read it back. Record the status, `lastSentAt`, and whether any email arrived. This writes one more test quote into the books, as the 20 Dec test did. I will not do it without your go-ahead (see Decisions).
- Pick the `sendMethod` from that result: `SHARED_LINK` if Wave accepts it from a saved quote, else `MARKED_SENT`. Pass `sentAt` as the moment our email was accepted.

### 2. One shared link check
- Move `waveLink` (https, host `link.waveapps.com`, no user or password) into the pure quotes module so the send module and the assistant's text path use the same check. Behaviour unchanged.

### 3. The quote email (pure, tested on its own)
- New pure builder for the email's subject, text and HTML from: customer name, quote number, lines as he was shown them, size when known, discount, tax, total, valid-until date, and the link.
- Shop voice, same plain look as the shop's other emails (white page, system font, no images).
- States the amount, what it covers, the size, and "good until <date>" (the quote's own due date).
- One plain `<a href>` whose value is the `viewUrl` exactly as Wave returned it, plus the same address written out in the text part. No wrapper, no shortener, no added parameters. The builder refuses to build if the link fails the check.
- From `Top Elite Auto <bookings@mail.topeliteauto.com>`, reply-to the shop's own inbox, so a customer's reply reaches him.
- No PDF attached (our sending path has no attachments); the link is the quote.

### 4. New quote: create as now, then our email, then mark sent
Order in `sendQuote` after this change (steps 1 to 7 are exactly today's):
1. switch, 2. blockers, 3. send gate's list, 4. single-use token, 5. customer, 6. draft + figure check, 7. approve.
8. Read `viewUrl` (asked for on the approve answer; read again once if absent). No usable Wave link: nothing is emailed, the quote is left in Wave, and he is told plainly: "Wave gave no link for quote <number>, so nothing was emailed. The quote is saved in Wave."
9. Send our email through the gate's `sendEmail` (kind `quote`, ref the quote id). One attempt, never retried. Held back or refused: the unsent quote is taken out again, as today. No clear answer: "unsure", as today, and nothing is sent again.
10. Call `estimateMarkSent`. If it fails, try that one call once more (it reaches nobody). If it still fails, the send is still reported as sent, with a plain extra line: "It was emailed, but Wave still shows it as saved. Mark it as sent in Wave."

Estimate creation, pricing, tax and the catalogue mapping are not touched.

### 5. "Email it again": the same email, no Wave email
- `sendQuoteAgain` reads the quote fresh (now also its lines, due date and `viewUrl`), applies today's checks (still open, same address, same total), then sends our email once through the gate. Same no-link refusal. It already shows as sent in Wave, so nothing is written there.

### 6. Remove Wave's email from the code entirely
- Delete `sendWaveEstimate` from the send gate and the `email` port that called it, so no path can produce a Wave email. Update the gate's notes, the lint rule's wording and the allow-list test to match. The two sign-in exceptions and `clearEmail` / `sendEmail` are not touched; no bypass is added.

### 7. Records
- `assistant_sends` is written exactly as now (started before, closed once after), with the Wave id and number. The detail also keeps the link that was emailed and whether Wave was marked as sent.
- "What I sent" record unchanged.

### 8. Tests (all offline)
- The email's HTML holds exactly one link and its href equals the `viewUrl` byte for byte; the text part holds the same string; no tracking host, redirect or added query appears.
- The words `estimateSend` appear nowhere under `src`; the send module's Wave changes are exactly customer create, quote create, approve, delete and mark sent.
- One yes produces exactly one email request and no Wave send, for a new quote, a replacement and "again".
- Missing link, non-Wave host, http, and a link with a username each refuse the send, email nothing, leave the quote in Wave, and return the plain reason.
- After a send, a quote read back as SENT with and without `lastSentAt` is open, chaseable, eligible for the link text, and counted on Money as before.
- Mark-sent failing twice still reports one email sent, with the extra line.
- The confirmation question for a quote is asserted word for word against today's text.
- Test list on: a refused address creates nothing in Wave and emails nothing (existing test, kept).

### 9. Notes and memory
- Update the send module's header, the two AGENTS files and the "Wave quote sending facts" memory: the app sends the email, Wave is marked as sent, and why (Wave's tracked button failed on 1 Jan 2027).

## Decisions I need from you

1. **Three sentences become untrue.** You asked for the confirmation wording to stay as it is, and I will keep it unless you say otherwise. But under the question it says "Wave emails the quote to the customer", on "again" it says "Wave emails the same quote again", and the laid-out preview says "Wave emails it in its own layout". After this change none of those is true. My recommendation is the smallest edit: "The quote is emailed to the customer", "The same quote is emailed again", and "It is emailed with a link to this quote in Wave". The question line itself ("Reply yes and it goes to their email…") would not change.
2. **The vehicle.** The quote has no make or model, only the size. The email can say "for your SUV" when he gave a size, and say nothing about the vehicle when he did not. Adding a vehicle field to the quote would change what he is asked and is outside this request. I will not invent one.
3. **The live test in step 1.** One more test quote written to the "ZZ TEST - DELETE ME" customer in the real books, and one email to omar@priklpay.com. Without it, the mark-as-sent behaviour is built from the schema alone and first proven on a real customer's quote.

## Risks worth knowing

- If marking as sent fails after the email has gone, Wave shows the quote as saved until he marks it himself, and until then the app will not chase it. He is told at the time. An overlay from the app's own send record could cover this, but a quote edited after sending also shows as saved, and the two cannot be told apart safely, so I have left it out.
- If Wave's page at `viewUrl` does not open until the quote is marked sent, steps 9 and 10 swap, and a failed email after marking would leave a quote showing as sent that nobody received. Step 1 tells us which order is safe before anything is built.
- Customers who already received a Wave email with the broken button are not helped by this. The existing "text the quote link" and the new "email it again" both carry the working link.

## Technical details

- Files: `src/server/owner/quote-send.server.ts` (order, ports: `sendMail`, `markSent`, `readQuote` widened), `src/server/outbound/send-gate.server.ts` (remove `sendWaveEstimate`), new `src/lib/owner/quote-email.ts` (pure builder), `src/lib/owner/quotes.ts` (`waveLink`), `src/server/assistant/tools/send.server.ts` (import the shared check), `src/server/assistant/writes.server.ts` (pass size and line names through, record detail), tests in `tests/quote-send.test.ts`, `tests/send-allowlist.test.ts`, `tests/owner-quotes.test.ts`, new `tests/quote-email.test.ts`.
- The email key is `RESEND_API_KEY`, read inside the handler as the booking and sign-in emails do; `fetch` is bound where captured.
- Mutation: `estimateMarkSent(input: { estimateId, sendMethod, sentAt })` returning `didSucceed`, `inputErrors` and the estimate's `status` and `lastSentAt`.
- Nothing is published, and no switch, list or flag is changed.
