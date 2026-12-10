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
- [ ] Waits on Omar: whether "Customers" meant a find-any-customer screen (none exists; the control is on the single customer record).
