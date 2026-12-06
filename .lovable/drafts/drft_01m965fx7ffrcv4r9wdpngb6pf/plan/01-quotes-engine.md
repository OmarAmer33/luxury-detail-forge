# Quotes as a quoting engine inside the owner app

## Verdict
Fold it in. One inbox of "things that need you" is the point of this app; a second dashboard splits his attention and duplicates sign-in, offline handling and the request list. One reason to keep something apart, and I would: the code. The quoting engine is its own server module with its own isolation test (like the booking route), so it can be audited, switched off, or handed over as "the quoting engine" for the contract without untangling it from the rest of the app. One screen, separate engine.

## Where I disagree with the proposed shape
1. "A draft is already filled in" should be a draft in this app, not in Wave. Wave already holds 19 untouched DRAFT estimates; auto-creating one per inquiry fills his Wave with junk and makes Wave the place half-finished quotes live. The Wave estimate is created only when he taps Send.
2. "When accepted, the appointment follows without him." An accepted quote has no agreed date for multi-day work (PPF, wraps, correction). Accepted should move the job into Needs you as "Accepted — book it", with the requested slot pre-chosen if one exists. Auto-confirming a calendar slot is exactly the kind of silent write he cannot see.
3. "Chase message already written" is fine; sending it automatically is not. Same rule as quotes: he taps.
4. Two capabilities must be proven before anything else, because I cannot confirm them from here: that Wave's public API lets us create and send estimates (our exports proved estimates can be read, not written), and that Wave delivers estimate status events by webhook. If either is missing the design changes (see Risks).

## Catalogue and pricing
- Source of truth for prices: the Wave product catalogue, read live when a draft is built, so a price he changes in Wave is what gets quoted.
- A mapping table in the app's database: website service × vehicle size → list of Wave product ids and quantities, plus a pricing mode per row: `auto` (price from Wave) or `manual` (no number shown).
- Vehicle size (Car / SUV / Large SUV-truck, matching how products are already split, e.g. "Elite UFD SUVs" vs "SUVs XL"): asked in the app as the first tap when he opens the inquiry, with a guess from the vehicle text that he confirms. Optionally later, an optional size question on the booking form — that touches the protected booking form and its saved fields, so it needs your explicit go-ahead and stays out of this plan's critical path.
- Cannot-auto-price work (PPF, wraps, tint combinations, "Not sure — recommend something", any multi-service combo not in the map): the draft carries the line items with an empty price and a "Price needed" marker. Send is disabled until every line has a price he entered. The app never shows a number it did not get from his catalogue or from him.
- Mapping maintenance: a small screen to fix a mapping when he overrides the same line repeatedly (later phase).

## Status coming back
- Receiver: one public server route for Wave events, outside the booking route and under the same isolation rules.
- Security: verify Wave's signature on every delivery (shared secret stored as a server secret), reject unsigned or stale requests, store each event id so repeats are ignored, respond 200 fast and process after.
- Delivery failure and suspension: a nightly (and on-open) reconciliation reads the status of every open quote straight from Wave, so a missed or suspended webhook only delays updates, never loses them. Health record: last event received, last reconciliation, failures. If no event has arrived while reconciliation finds changes, the subscription is treated as suspended: a quiet banner in the app ("Quote updates are delayed — tap to fix") and an email to Omar. Reactivation stays manual, as Wave requires, with the step written down.
- Statuses: Sent, Viewed, Accepted, Expired/lapsed, plus "Quiet" (sent, not viewed or answered after N days, N agreed with Derrick) which produces a chase item.
- Drafts cannot receive webhooks; the full round trip is only testable after the draft is accepted.

## What writes to Wave (the serious part)
Mutations, exact names confirmed by introspection in step 1: create estimate (customer, items, taxes — State Tax id only, never Amex/CC Fee), send estimate, and customer create/patch when the customer is new. Nothing else: no product, invoice, archive or delete mutations in this module. Webhook subscription setup is a one-off admin action, not app code.

Guarantees that nothing sends on its own:
- Exactly one server function can call send. It requires the signed-in owner and a single-use send token minted when he opens the review sheet, bound to that quote and a hash of its exact lines and total; any change invalidates it.
- The webhook handler, reconciliation and any scheduled job live in files that a test forbids from importing the send module (same pattern as the booking isolation test), plus a lint rule.
- A server switch: sending is off unless a "quotes send enabled" setting is on, and it is always off in previews.
- Every Wave write is logged (who, when, quote, payload hash, Wave response).

Testing without a real customer receiving anything:
- Offline tests with mocked fetch for all logic, as now.
- Live tests only against a separate Wave test business, or with the customer email set to an address Omar controls — never Derrick's real customers. The test business id must be explicitly configured; the code refuses to send to the live business from a preview.

## What access is needed
- Link the existing Wave connection ("Omar's Wave", already in the workspace and linkable) to this project. That unlocks server-side reads and, if its permissions allow, writes.
- Confirm that connection's permissions include writing estimates/customers and that Wave exposes estimate webhooks; if it was authorised read-only, it must be reconnected with write access.
- Ownership question worth raising: quotes go out under the business, but the connection is Omar's login. If Omar leaves, quoting stops. Better: Derrick (or a shop login) authorises it.
- A webhook signing secret from Wave, stored as a server secret.

## Phasing
1. Now, no Wave: Quotes tab against fixtures — inquiry list, size step, auto-built draft from a catalogue snapshot (the 6 Dec export), "Price needed" handling, edit lines, review sheet with Send disabled and labelled. Mapping table and draft storage in the app's database. Demo route extended. Status timeline and chase items rendered from fixture events. All offline tests incl. the send-isolation test.
2. Wave linked, read-only: live catalogue prices in drafts, live customer lookup, reconciliation of existing estimates' statuses into the tab.
3. Writes behind the switch: create + send, tested against the test business only; then enable for the live business.
4. After draft is accepted: webhook receiver live, health monitoring, chase items, accepted → "book it".

## Risks
- If Wave cannot create/send estimates via API: drafts stay in the app and Send becomes "Open in Wave" with lines ready to paste — weaker, and I would tell you before building phase 3.
- If Wave has no estimate webhooks: reconciliation polling becomes the only status path (every 15–30 min); everything else holds.
- Message-sourced inquiries depend on the Inbox phase; until then quotes start from booking requests or "New quote" by hand.
