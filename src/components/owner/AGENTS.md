# src/components/owner

- Owner-facing copy may say "CRM" (he knows it by that name) for the system, never "diary"; "jobs in the diary" for his schedule stays. Never the CRM's brand, the build platform or AI tooling.
- Any action that can text a customer shows the exact text first (TextNote) and says on the button whether a message goes.
- First-run screen (WelcomeView): every sentence must be true the day he reads it. Lines come from welcomeLines(SendingState), fed by ownerSendingState, which reads the same switches the send paths read; render only the state he has, never wording for another setting. When quote sending gets a reachable path, the quote line must follow its switch too. tests/browser/welcome-fit.py keeps Show me on screen at 390x844.
- Decline goes through useUndoableDecline (DeclineUndo.tsx) on every screen that can decline: the real action runs only after DECLINE_UNDO_MS, a hidden page cancels it, an in-app screen change commits it. Never call actions.decline straight from a sheet.
- A button that concerns a customer carries a caption under it saying what it sends or that it sends nothing; quote-builder buttons share QUOTE_CAPTION.
- Request lists use sortByUrgency (still-ahead soonest first, gone-by last) with the "Missed — still needs a new time" heading; never lead with missed times.
- A "not loaded / not linked / not switched on yet" line is never a literal in a screen: it comes from the state it describes (todayGaps for Today, sendLockWords for replies, Wave's own reason string) and disappears when that state is fine. tests/owner-sweep.test.tsx scans for fixed Wave sentences.
- Today's "Needs you" order is orderToday (today-work.ts); elapsed requests render after it under their own heading.
- Search and filter is one control (ListSearch.tsx + src/lib/owner/search.ts), directly under the title on Requests, Quotes, Inbox, Sent and the customer record; never a second search box or a per-screen variant, so the habit transfers. It matches name, phone, car, service and card text only (matchesSearch), never an id or quote number.
- A screen's headline counts are computed from the unfiltered data; only the list is narrowed, and ListSearch states "Showing X of TOTAL" with one clear button. Filters reuse words already on that screen's cards or headings. The control has no actions: nothing may ever act on several customers at once.
- Search state is passed from the route (address q/show, so AppChrome remembers it per tab) and held locally by useListSearch for typing.
- ListSearch keeps its box always visible; the filter buttons open from the Filter button beside it (never by focusing the box, so the keyboard does not come up to filter) and stay while a filter is on.
- A line stating a fact about a car renders only once the fact is known: nothing while the records that carry cars are loading (vehiclesKnown), and nothing on a card that came from Wave unless a car was matched.
- A way of paying with no Wave account says so on its button and under it (accountUnsetNote); no default account is ever assumed.
- Gone-by requests are called "Missed" everywhere he reads it (card, filter, heading); "elapsed" is a code word only.
