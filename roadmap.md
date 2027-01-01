# Roadmap

- [x] 1. Calendar: include Sunday, make today reachable, unify Today/Calendar fixtures, add coverage tests.
- [x] 2. First run: owner-scoped orientation on every authenticated entry, including email, code and iOS install paths.
- [x] 3–8. Trust: complete counts/lists, live clocks/foreground refresh, shared fixture values, Money scope, one Inbox clock, read-only What I sent.
- [x] 9–10. Safety: explicit decline consequences and consistent exact-effect confirmations; never enable appointment notifications.
- [x] 11–20. Consistency: time format, shared controls, card ownership, vehicles/call controls, prices, badges and empty states.
- [x] 21–23. Design: purposeful red/green/amber, action-first Today, collected-first Money.
- [x] Record live 194-review observation and prohibited automation/accounting/forecast non-goals.
- [x] Run offline tests, build checks and browser verification at phone sizes; block the public booking endpoint.
- [x] Report exercised behavior, test count and every unfinished or unverified item. Do not accept, merge or publish.

## Navigation review N1–N11

- [x] N1/N2/N3/N9: make active tabs and Today/Calendar selection unmistakable; Calendar remains a view inside Today and location stays visible after scrolling.
- [x] N4/N5: preserve scroll per tab for the session and retain Calendar view when returning to Today; test every tab pair.
- [x] N6: make primary tab switches replace history while detail navigation keeps normal Back behavior.
- [x] N7: unknown demo screens fall back plainly to Today.
- [x] N8: add read-only customer details with jobs, quotes, conversation and vehicles, linked from names.
- [x] N10: name Money controls and audit owner controls for accessible names.
- [x] N11: add findable account details, sign out, Help/orientation and app version.
- [x] Add focused offline tests and exercise all navigation fixes in a phone-sized browser with the public booking endpoint blocked.
- [x] Report the chosen history model, customer scope, five-tab active-state verification, test count and every unverified item; do not accept, merge or publish.

## Forward money flow (10 Dec)

- [x] Step 1: jobs, money ledger, Wave notice receiver (signed synthetic events only; no subscription registered), notice health.
- [x] Step 2: single Wave write module (locked off), Job and Take payment screens, job status, ready and review texts (locked off), photos, tests.
- [x] Follow-ups: known deposit fields read (never as a payment), review link stored, publish-before-notices recorded.\n- [ ] Step 3 (waits on Omar): Wave account per payment method; live write test in a sandbox Wave business; registering the notice subscription on our Wave application, which can only happen after /app is published on topeliteauto.com.

## User-testing sweep (10 Dec)

- [x] Confirm or close the eight defects; fix Requests leading with missed times and demo times that drifted between loads.
- [x] Buttons say what they send; the car on messages, Wave quotes and the decline, reply and chase sheets; undo on Decline.
- [x] Review count 195; tests and browser check at 390x844 (tests/browser/sweep.py).
- [x] Today reads Wave quotes; its gap lines, the locked quote and reply buttons and the customer page's Wave note follow real state.
- [x] Today ordered by how soon each item stops being actionable.

## Search and filter (10 Dec)

- [x] Inbox longest-waiting first; Money's job count on the same window as its figures.
- [x] One search-and-filter control on Requests, Quotes, Inbox, Sent and the customer record; real totals never move; no bulk actions.
- [x] Tests and browser check at 390x844 (tests/browser/search.py).
- [x] Customers settled: the control stays on the single customer record; no find-any-customer screen.

## Real-data pass (10 Dec)

- [x] Inbox: an automatic notice is never an answer; rows say what happened; web addresses stripped from previews.
- [x] The shop's own contact and test records left out of Today, Requests, Inbox, Calendar, Money's job count and reminder texts (one list: src/lib/owner/not-customers.ts).
- [x] Gone-quiet quotes off Today's headline, on their own count-only line.
- [x] Nothing said about a car that isn't known; Wave labels used whole; Money's refunds on the same stated window as its payments.
- [x] Filter button beside the search box; cash, transfer and other payment accounts set.
- [ ] Waits on Derrick: which Wave account card payments land in (left unset; the payment screen says so).
- [ ] Waits on Omar: whether Money's "Gone quiet — chase" row should also lose its dollar figure.

## Derrick's answers (13 Dec)

- [x] Service lengths: ceramic 4h, tint 2h, the known four kept; huge-SUV extra hour said when confirming.
- [x] Paintless Dent Removal on hold: named with its reason, blocks quotes, switched back on in Account.
- [x] Booked vs quoted: PPF, vinyl wrap and paint correction are a quote request with no slot; the form says why.
- [x] Closed days: editable list (Account), seeded 25 Dec and 1 Jan; the booking endpoint checks it.
- [x] Booking outcomes: recording works since the 10 Dec publish; a later row with no outcome now shows as a problem.
- [x] Confirmed prices and the website's tint prices offered as buttons in the quote builder.
- [ ] Waits on Omar: publish. None of this is live until then (the closed-days list is already in the database, unused by the live form).
- [ ] Waits on Derrick: is ceramic the same price for every size; is powder coat $160 per rim or per set; should "Not sure" still book a slot.
- [ ] Waits on Omar: the home page still lists Paintless Dent Removal under "Also we do".
- [ ] Waits on Omar: 3 old website requests for quote-only work (2 paint correction, 1 vinyl wrap) still sit unconfirmed in 30-minute slots that have passed.
- [ ] Not built: a text to the shop's phone for a quote request (email and the app only), and the customer "we got your request" text for quote requests.

## Wave on the live site, 13 Dec

- [x] Wave reads now keep their real failure and a health record; /api/public/health reports it; Today says how long Wave has been unreadable.
- [ ] Waits on Omar: publish, then read /api/public/health on topeliteauto.com after opening Money once. That is the first time the live failure's real cause will exist anywhere; the version live now discards it.
- [x] The scheduled check accepts the secret kept in the database when SCHEDULED_RUN_SECRET is not set (timer and stored secret set up by Omar).
- [ ] Waits on Omar: create public.scheduled_run_secret() by hand (docs/manual-sql/scheduled_run_secret.sql; the migration tool refuses it), then publish. Until both, the timer gets 401 (old version live) or 503 "Not ready" (new version, function missing).
- [ ] Waits on Omar: set OWNER_SMS_NUMBER to the number on the shop's own contact record, or the new-booking text to the shop is still held back as "couldn't be looked up" while a test list is on.
- [ ] Waits on Omar: Wave payment notices can only be registered by hand in Wave's developer portal (no API for it). Before that: set WAVE_NOTICE_SECRET, publish, and only then add the address, or every delivery is refused and Wave suspends after 10.
- [ ] Waits on Derrick/Omar: Wave refused to archive "PDR (Paintless Dent Removal)" $200 (on 2 invoices) and "Pin Stripe Removal (real paint))" $0 (on 1 invoice). Both still active.

## Publishing (only on an explicit instruction)

1. Confirm every secret the owner app needs is set in project settings: GHL_DASHBOARD_TOKEN (the owner app's own; never the booking form's). Send switches stay off unless told otherwise.
2. A secret added or changed after the last publish is not in the running app. The preview had to be restarted before it read GHL_DASHBOARD_TOKEN, and the live app will not read it until it is published again. After publishing, open /app and check the "Not connected to your CRM yet" notice is gone before telling Derrick it is ready.
3. If the notice is still there after publishing, the live app has not picked the secret up: publish again rather than changing code.
4. Wave notices can only be registered after /app is live on topeliteauto.com.
5. After publishing, open https://topeliteauto.com/email/logo.png: it must show the wordmark. Customer emails load their header picture from there (it was a 404 before the 1 Jan 2027 work was published; the emails still name the shop in text without it).


## Assistant Phase B (review before publishing)

- [x] Classify calendar writes conservatively after reading workflow metadata and calendar settings; retain no direct sending.
- [x] Reversible internal acts, one recorded yes per appointment intent, scoped undo, and audit-before-change safety.
- [x] Add message, money and customer look-ups using existing records; retain pricing refusal.
- [x] Keep notes, reminders and unsent drafts in the app; show due reminders on Ask.
- [x] Offline tests and eight deliberate mutation checks passed; independent review finding on JSONB plan comparison fixed and regression-tested.
- [ ] Blocked: review standing needs a live review source; fixed website copy is not a source.
- [x] Proven 15 Dec on this account: every appointment create/update messages the customer, toNotify false does not stop it, a missing status means confirmed. One write module with an explicit status, fenced by tests/appointment-write-fence.test.ts.
- [x] Confirm, Move, the request cards and the first-run screen say the customer is emailed; no owner screen calls either one silent.
- [ ] Decision for Omar/owner: the 8 Dec website request got two near-identical CRM emails 4 seconds apart; with customer texts on a customer also gets the app's text beside the CRM email on booking, confirm and move. Fix proposed, not built. Not established: whether removing an appointment messages the customer.
- [ ] Waits on Omar: review and publish. No real assistant action was exercised by a signed-in owner.

## Assistant Phase C (review before publishing)

- [x] send_message and send_quote, both confirm: one question, one yes, through the send gate and the quote module only; assistant_sends records every send, skip and hold with its basis.
- [x] Never list gained issue_invoice, take_deposit, charge_card, refund_customer.
- [x] 27 rules broken on purpose, each caught; review findings on undo wording and a mixed yes fixed.
- [ ] Not built: review_standing. Waits on a Google Business Profile sign-in by whoever manages the shop's profile.
- [ ] Owner's decision: whether products for ceramic coating and window tint are added to the Wave price list. The connection is able to; nothing was created or changed.
- [ ] Waits on the owner: window tint prices in Wave, three-row VIP price, whether ceramic varies by size, rims per rim or per set, deposit tiers confirmed.
- [x] Quote send fixed and proven, 20 Dec: Wave refuses to email a draft, so the quote is approved first; quotes are valid 30 days (QUOTE_VALID_DAYS). Quote 378 to the test customer reads SENT via WAVE.
- [ ] Not published: the live site still runs the old quote path, which cannot send. Publish only on instruction.
- [ ] Not proven live: a real text, the switches on a signed-in request on the live site.
- [x] Chase gap closed (option B): email then whole name in his messages, exactly one match or skipped and named.

## Assistant Phase D (built 20 Dec, not published, no live send)
- [x] Several lines on one quote, a discount he asked for, a price he states himself (read back as his, recorded per line), totals to Wave's own arithmetic, Wave's total checked before the email.
- [x] send_quote_again: the same quote emailed once more.
- [ ] Void: not possible in Wave. The assistant explains. Waits on the owner: offer delete instead, or leave it.
- [ ] Not proven live: a multi-line or discounted quote, an own-figure line, sending again from SENT or VIEWED, the chase lookup against real contacts, the model filling the new quote shape.
- [ ] Test quote in Wave is now number 379 and shows as saved, after the void probe renumbered it.
- [ ] Left in Wave on purpose: test customer "ZZ TEST - DELETE ME" and its quote (now 379).

## Phase E: four tabs (20 Dec 2026, not published)
- [x] Today, Waiting, Money, Ask. Waiting is one list in three groups (Confirm a booking, Price a job, Reply), oldest wait first; sent quotes moved to Money; old addresses redirect.
- [x] One count (src/lib/owner/waiting.ts) on the Waiting tab, Today's headline and Today's bottom line.
- [x] One-line rows that open in place on Today, Waiting and Money (Row.tsx); demo reworked to the same four tabs.
- [ ] Owner decisions: older missed bookings in the count; accepted quotes outside it; oldest-first versus soonest-first for bookings (see the Phase E report).
- [ ] Browser scripts written for the six-tab layout need rewriting: sweep, search, customer-texts, dec13-rules, quote-drawer, attention, money-line, tracking-boundary's path list. tests/browser/four-tabs.py covers the new layout.
- [ ] RequestsView, InboxView and QuotesView (the old whole screens) are no longer shown anywhere; their cards, sheets and builder are reused. Remove the unused screen shells and move their tests once the layout is accepted.

## Final owner handover build (20 Dec, no publish)
- [x] Pending quote preview from the recorded question; no Wave creation before yes.
- [x] Call logging against a clearly matched person or a new app-only person, reversible and unsent.
- [x] Text an already-emailed open quote's Wave link, as a copy for their phone, through the existing consent and gate.
- [x] Replace a sent quote with a new one carrying a replacement note; never edit or delete the earlier one.
- [x] Conversational wording and a persistent, once-only next-step rule tied to the actual underlying items.
- [x] APPROVED is saved, not accepted; check each Wave line and its tax before emailing; usable first-name greeting and catalogue case.
- [x] App reminders and both website shop text/email alerts use the shared not-customers filter. Test requests still save, with alerts held back.
- [ ] Existing test alerts in the owner's messages came from appointment workflows. Those cannot be filtered by app code; waits on an explicitly approved workflow change, which this request forbids.
- [x] Final offline suite, phone-width quote/link checks and four-tab checks passed; independent review clean. No live customer send, booking change or publish.
- [ ] Whole-repository lint has existing failures in unchanged files; changed files have no lint errors. Kept outside this handover request.

## Welcome screen and tint names (21 Dec, no publish)
- [x] Welcome screen: four tabs and Ask; quote line follows its switch; the test list outranks every switch, so nothing is said to reach a customer while it is on.
- [x] Wave: nine tint items renamed, duplicate windshield item marked "do not use" (Wave refuses to archive it). Name only.
- [ ] Waits on the owner's side: the test list is still on live, so no customer text, reply or quote reaches a real customer, and the shop's own booking email alert is held back too.
- [ ] Reported, not built: test quote shows on Money as an open quote; Ask's intro still describes the old abilities; "windshield standard tint" still offers the marked duplicate; smallest phones (375x667) scroll on the welcome screen.
