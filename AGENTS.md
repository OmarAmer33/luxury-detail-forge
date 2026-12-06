# Project rules

- Booking persistence is the success boundary; CRM and email are bounded, best-effort operations so provider failures cannot invalidate saved bookings.
- Booking endpoint tests run offline with mocked database, router, and fetch using Bun's built-in test runner; this prevents live bookings without adding packages.
- Owner app code (src/routes/app*, src/server/owner, src/lib/owner, src/components/owner) never imports, calls or reuses send-booking-email or booking-rules; enforced by ESLint and tests/owner-isolation.test.ts so owner actions can never create bookings or fire conversions.
- The owner app lives under /app with its own full-screen frame (covers the marketing Nav/Footer without editing __root.tsx); sign-in pages are app_.* routes outside the guarded layout, and access is the owner_allowlist table via is_owner().
- Owner appointment declines delete the appointment rather than cancelling it, because cancelled appointments keep holding their slot.
- The shop app's service worker (public/app/sw.js, scope /app/) is hand-written because packages may not be added; it caches only the page shell and static files, never server-function/API/data responses, registers only on topeliteauto.com via src/lib/owner/sw-register.ts, and /app/sw-reset.html is the kill switch.
- Quotes engine logic is pure (src/lib/owner/quotes.ts); a line with no catalogue price stays null ("Price needed") and blocks sending, so the app never quotes a number it cannot stand behind. Writing to Wave stays impossible until a single owner-authenticated send path exists; tests/owner-quotes.test.ts enforces both.
- Quote sending: src/server/owner/quote-send.server.ts is the only send path and is imported by nothing (ESLint + test); webhooks, reconciliation and scheduled jobs must never reach it. It needs a single-use token bound to owner + quote hash and the QUOTES_SEND_ENABLED switch, which is forced off on every host except topeliteauto.com.
- Quote prices map through the quote_service_map table (service × size → Wave product or manual); only State Tax may be attached to a quote line.
- Quote drafts autosave (debounced, flushed on close/backgrounding) to quote_drafts keyed by owner + inquiry under owner-only RLS; a stored draft that fails validation is dropped rather than half-restored.
- Draft keeping rules live in mayClearDraft (src/lib/owner/quote-drafts.ts); owner-typed prices are also upserted into owner_set_prices, which has no delete policy, so the only record of his own pricing can't be lost.
- Stale-draft cleanup runs when he opens the drafts list, not on a schedule, to avoid polling compute.
- Inbox replies: src/server/owner/inbox-send.server.ts is the only send path, imported solely by ownerSendReply in src/lib/owner/inbox.functions.ts, called only from the Send button (ESLint + tests/owner-inbox.test.ts); it sends once, never retries, and takes the recipient from the conversation, not the browser.
- The Inbox shows text conversations only and must never present call data: calls do not route through the CRM.
- Reply sending has the same switch as quotes (reply-switch.server.ts): REPLIES_SEND_ENABLED must be "true" and the host topeliteauto.com, checked in ownerSendReply and again in sendReply before any network call; previews show a locked Send.
- CRM 401/403 on inbox reads or sends surface as "no access" messages, never a generic error, so the reader checks permissions rather than hunting elsewhere.
- owner_allowlist holds Derrick's two addresses plus omar@priklpay.com, which is the building agency's support/testing login, not a second owner; it is a candidate for removal at handover.
