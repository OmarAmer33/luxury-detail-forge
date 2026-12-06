# Project rules

- Booking persistence is the success boundary; CRM and email are bounded, best-effort operations so provider failures cannot invalidate saved bookings.
- Booking endpoint tests run offline with mocked database, router, and fetch using Bun's built-in test runner; this prevents live bookings without adding packages.
- Owner app code (src/routes/app*, src/server/owner, src/lib/owner, src/components/owner) never imports, calls or reuses send-booking-email or booking-rules; enforced by ESLint and tests/owner-isolation.test.ts so owner actions can never create bookings or fire conversions.
- The owner app lives under /app with its own full-screen frame (covers the marketing Nav/Footer without editing __root.tsx); sign-in pages are app_.* routes outside the guarded layout, and access is the owner_allowlist table via is_owner().
- Owner appointment declines delete the appointment rather than cancelling it, because cancelled appointments keep holding their slot.
- The shop app's service worker (public/app/sw.js, scope /app/) is hand-written because packages may not be added; it caches only the page shell and static files, never server-function/API/data responses, registers only on topeliteauto.com via src/lib/owner/sw-register.ts, and /app/sw-reset.html is the kill switch.
- Quotes engine logic is pure (src/lib/owner/quotes.ts); a line with no catalogue price stays null ("Price needed") and blocks sending, so the app never quotes a number it cannot stand behind. Writing to Wave stays impossible until a single owner-authenticated send path exists; tests/owner-quotes.test.ts enforces both.
