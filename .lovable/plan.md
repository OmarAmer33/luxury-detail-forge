# Phase C: the assistant sends messages and quotes

On top of `7e31956`. Nothing is built or published until this is approved.

## What I found first

**Quoting against Wave**

- Wave's connection offers what a quote needs: `estimateCreate`, `estimateSend`, `estimateDelete`, `customerCreate`. I read this from Wave's own schema today. The linked connection holds `estimate:*` and `customer:*`.
- `estimateCreate` needs a Wave customer id, so a new customer has to be added to Wave first.
- `estimateSend` makes Wave send the email itself. It takes the estimate id, the addresses, a subject and a message.
- `estimateCreate` also carries deposit and online-payment fields. I did not find out what Wave does when they are left out.
- What exists in the app: the price engine, the service map, the single-use token bound to owner and quote hash, the switch, and `sendQuote`, which checks all of those and then stops with "not_connected". There is no Wave call in it and nothing imports it. Confirmed.
- What is missing: a read of Wave customers, the create call, the send call, the claim-read-write-read-back safety the payment module has, a record of the send, and an importer.
- **The host check: I could not confirm it fails.** The code lists `topeliteauto.com` and reads the host from the request address, the same way the reply switch does. Reading alone does not show a fault. Step 1 of the build is to see what the live site reports before anything depends on it.

**Consent, which decides how useful chasing is**

- Every text today uses one rule: the number's most recent website booking ticked "text me about my booking". No booking on file means no.
- A quote written in Wave has no website booking behind it. Under today's rule, those customers are skipped. "Chase the four quiet quotes" may honestly come back as "0 sent, 4 skipped: no permission on file".
- I will not loosen that rule. Whether a quote customer can be texted without a ticked box is a decision listed below.

**Reviews**

- A live source can be connected: Google Business Profile is available to this workspace and reads the full review list, rating and count for a profile the signed-in Google account manages. No such connection exists yet. It needs the Google login that manages the shop's profile.
- Until that login is connected, review questions stay captured exactly as now. The website's fixed figures are never read.

## What gets built

### 1. `send_message` (confirm)

- One text to one named customer, or several in one go. "Chase the quiet quotes" makes one held batch.
- Channel: text only in this phase. Email to customers is left out (see "Not built").
- The words: the app's existing chase wording, or his own words as he said them. Any dollar figure in the words must have come from a lookup in that message, the same check replies already have.
- Order of checks per recipient, before the question is asked: sending switch, phone number, consent, test list. The same order `textStateFor` uses.
- Leaves only through `clearSms` + `postSms` in the send gate, with the number read in that run passed as `knownNumber`. No new provider call, no flag, no bypass.
- Off unless `REPLIES_SEND_ENABLED` is "true" on topeliteauto.com, as now. Previews never send.
- One attempt per message, never retried.
- At most 10 messages per yes.

### 2. `send_quote` (confirm)

- Builds lines with `buildDraftLines` over the live Wave price list. The snapshot is never used; if the list can't be read, nothing is quoted.
- A line with no price refuses the whole quote and names the service: "There is no price on your list for Ceramic Coating." Today that covers Ceramic Coating, Window Tint, VIP Detail for the largest size, Paint Correction, PPF, Vinyl Wrap and "Not sure".
- The assistant never takes a price he says aloud. Typed prices stay in the Quotes screen.
- Services on hold refuse, as the screen does.
- Only State Tax, id pinned. No deposit and no discount are ever set.
- Path: check the address against the test list first, so a refused address creates nothing in Wave. Then find or add the Wave customer, create the estimate, send it, read it back.
- `quote-send.server.ts` gains the create step and exactly one importer: the assistant's confirm bridge. The Wave send call lives in the send gate file beside the other providers, behind `clearEmail`.
- The single-use token is minted when the question is asked and used up on yes, so any change to lines or address needs a new question.
- Off unless `QUOTES_SEND_ENABLED` is "true" on topeliteauto.com.

### 3. Reviews (only once the Google login is connected)

- `review_standing` (act, look only): count, average rating, reviews since a date. Read server-side, never cached on the device. If the connection is missing or refuses, the question is captured as now.

### 4. Never list

Stays: `move_money_out`, `change_price_list`, `change_automatic_messages`, `change_texting_registration`, `delete_customer`.
Added by name, each with a reason and nothing behind it: `issue_invoice`, `take_deposit`, `charge_card`, `refund_customer`.

### 5. Records

- New table `assistant_sends`: one row per message or quote. Owner, conversation, the confirmation it ran under, kind, channel, recipient, the exact words (or quote lines and total), outcome (`sent`, `held`, `skipped`, `off`, `failed`, `unsure`), reason, Wave id. Server-write-only, owner read-only, like the other assistant records.
- The row is written as "started" before the send. No record, no send.
- Each confirmed send also goes into `owner_sent_activity`, the permanent "What I sent" record.
- Gate refusals keep landing in `send_refusals` and on Today, unchanged.

## What the owner sees

Before texts:

> Send 3 texts, yes?
> Maria Lopez, ends 4471. Dan Reyes, ends 0932. Kim Tran, ends 7718.
> Each one reads: "Hi Maria, it's Derrick at Top Elite Auto. Just checking you got the quote…"
> Not sending to Paul Cho: no permission to text on file.
> Each text is charged. These are 2 parts each, so 6 charged.

After:

> Sent to Maria Lopez and Dan Reyes.
> Not sent to Kim Tran: held back, their number isn't on the test list.

Before a quote:

> Send this quote to Maria Lopez at maria@…, yes?
> Full Detail, SUV: $…
> State tax: $… Total: $…
> Wave emails it to her. She is added to Wave as a customer. It can't be taken back once sent.

A held or failed send is never worded as sent. A reply that claims "sent" with no `sent` row is replaced by the code.

## What undo means

| Tool | Undo |
|---|---|
| `send_message` | None. A sent text cannot be unsent. "Undo that" says who it went to and when, and that it can't be taken back. The protection is the question, which shows the exact words. |
| `send_quote`, sent | None. The assistant will not delete a sent quote: that breaks the link the customer holds. He can void it in Wave. |
| `send_quote`, created but not sent | The app deletes the unsent estimate itself and says so. If it can't, it says an unsent quote is sitting in Wave. |
| Customer added to Wave | None. Removing a customer is on the never list. The question says she will be added. |
| `review_standing` | Changes nothing. |

## Not built, and why

- **Email chases to customers.** No consent rule exists for email. Texts only until someone decides it.
- **Any deposit, invoice, payment, refund or card charge from the assistant.** Never list.
- **A quote for an unpriced service.** Refused until the price is on the Wave list.
- **Re-sending or editing a sent quote.** One send per yes.
- **Review replies.** Reading only.
- **A second way round the test list.** `SEND_ALLOWLIST` is untouched.

## Said loudly: rules this plan changes

1. **"Nothing sends without the owner tapping send in that moment."** A typed yes to a question that shows the recipients and words takes the place of the tap. Still one yes per intent, ten-minute expiry, used once.
2. **`quote-send.server.ts` "imported by nothing"** becomes "imported by one file". The lint rule and test change to name that one file.
3. **"Writing quotes to Wave stays impossible."** It becomes possible, through that one path. `wave-write.server.ts` still gains no quote call.
4. **The assistant fence's "it cannot send".** It becomes: only the confirm bridge may reach the send gate and the quote module; no act tool, look-up or the brain may.
5. **Possible weakening of "never charge a card".** A Wave quote email may carry a pay-online button or a deposit request, depending on Wave's own settings. The app would not be charging, but the customer could pay from it. I will read a real estimate's settings before building and report; if it can't be switched off per quote, I stop and ask.

Unchanged: the send gate's ordinary paths, the two sign-in exceptions, the appointment-write module and its explicit-status rule, consent checks, every switch, the booking and quote-request endpoints.

## Facts only the shop owner can give

The assistant keeps refusing each of these until answered. None is guessed.

1. Ceramic Coating: the price per size on the Wave list. (He confirmed $1,200 five-year and $950 two-year on 13 Dec, but not whether size changes it, and neither is mapped.)
2. Window Tint: prices for the Wave list. (He said the website's are right; they are not in Wave.)
3. VIP Detail, three-row: the price.
4. Services with no length. I find four in the services list: Paint Correction, PPF, Vinyl Wrap, "Not sure". You said five. Which is the fifth?
5. Deposit tiers. Settings hold $50 up to $500 and $150 above it. I can't show he confirmed them.
6. Powder Coat Rims: $160 per rim or per set.
7. Paintless Dent Removal: still on hold?

Decisions for you, not him:

- May a quote customer with no ticked box be texted about their own quote? Until answered: no.
- Who signs in to Google for reviews?
- Prices reach Wave only through you; say when they are in.

## Build order

1. Read the live host as the switches see it. Read one real estimate's deposit and payment settings.
2. Migration: `assistant_sends`.
3. `send_message`, offline tests.
4. Quote path: customer read, create, send via the gate, read-back, compensation.
5. `send_quote`.
6. Never list additions, instructions, wording.
7. Fence, then break each rule.
8. Reviews, only if the Google login is connected by then.

## Fence: rules broken on purpose, one at a time

- an act tool reaches the send gate
- the brain or a look-up reaches the send gate or the quote module
- a send runs without a recorded yes
- a yes for 3 recipients is used for 4, or for different words
- a recipient with no consent is sent to
- a gate refusal is reported as sent
- a send with no record row
- a second importer of `quote-send.server.ts`
- a quote line priced from the snapshot, or from a figure he said
- an unpriced line sent
- a tax other than State Tax, or a deposit field set
- a Wave quote call outside the quote module and the gate
- a never tool given something to run
- an appointment write outside its module (existing, re-checked)

## Technical notes

- `ConfirmContext` gains two ports built only inside `runHeld`: `messages` and `quotes`. `ActContext` gets neither.
- Preview reads contacts, consent rows and the test list (`parseAllowlist`, read-only) and builds the plan; execute re-checks each recipient and the plan hash.
- Quote writes copy `runWrite`: claim, read, write, store id, read back; unclear is "unsure" and is never resent.
- Tests offline with fakes, `SEND_ALLOWLIST` unset; 870 today.

## What I will not be able to prove without a live step

- A real text or quote leaving. Both are off in previews.
- The first real Wave estimate. It is a write to his books and needs a test customer and your go-ahead.
- Whether the CRM contact's consent fields can be read with the app's token.
