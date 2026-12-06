# Owner operations app at /app

## Findings that change the brief
- There is no Wave read endpoint in this project. The only server route is `/api/public/send-booking-email`. The earlier Wave exports went through the agent's own connector calls, which the app cannot use. The Wave connection is also not linked to the project yet: the only secrets are the CRM token, the email key, the Search Console key and the platform key.
- The CRM token is set and is used only inside `send-booking-email.ts`. Its fetch/retry helper lives inline in that file, so the owner app needs its own client.
- No PWA, manifest or service worker exists yet.
- Memory note: cancelling a CRM appointment does not free its slot. Declining has to delete it.

## 1. Placement
I agree with keeping it in this project under `/app`. It shares the CRM token, the database and the published domain (topeliteauto.com/app). Wave works the same either way once it is linked.
Isolation:
- A pathless layout `src/routes/app.tsx` with its own shell and bottom navigation. It does not render the marketing Nav or Footer. `__root.tsx` stays as it is, except one optional change: skip the marketing tracking scripts when the path starts with `/app`. I'll check with you before making it.
- No existing route file is edited. `/app` is added to `robots.txt` Disallow and kept out of `sitemap.xml`.
- The manifest is at `/app/manifest.webmanifest` with `scope: "/app/"` and `start_url: "/app"`. It is linked only from the `/app` layout head. The service worker is at `/app/sw.js` and registers with scope `/app/`. It never registers in the preview or editor. The marketing pages get no manifest link, so they never become installable.

## 2. Safety (send-booking-email)
- The new code goes in `src/routes/app*`, `src/server/owner/*` and `src/lib/owner/*`. ESLint `no-restricted-imports` blocks any import from `routes/api/public/send-booking-email` or `lib/booking-rules` in those paths.
- Test `tests/owner-isolation.test.ts` (Bun, offline) fails the build if:
  1. any file under the owner paths contains the string `send-booking-email`, or imports that module directly or through other files (it walks the import graph);
  2. any owner server function makes a call to that path while it runs (fetch is mocked and records every URL).
- The owner app writes to the CRM through its own `crm.server.ts`. It never creates booking_submissions rows and never fires an ads conversion.
- This rule is also recorded in AGENTS.md.

## 3. Sign-in
- Magic link only, using the platform's sign-in system. New accounts are turned off. A table `owner_allowlist(email)` is protected by row-level security, and an `is_owner()` security-definer function checks it.
- Before sending a link, a server function checks the address against the allow-list and returns the same neutral reply either way.
- Guard: `/app` layout `beforeLoad`. With no session it goes to `/app/login`. With a session but not on the allow-list, it signs out and goes to `/app/login`. Every owner server function uses the auth middleware plus `is_owner()`.
- Session store: the browser keeps the session (persisted, auto-refresh). Refresh tokens are long-lived, and a refresh on every open keeps him signed in indefinitely. I'll set the session limit to about 90 days if the platform allows it; otherwise refreshes cover it.
- Expired or reused link: `/app/auth/callback` shows "That link expired" with one big Send a new link button, with his email already filled in.
- iOS caveat: a link opened from Mail opens in Safari, not in the installed app. The plan: sign in once inside the installed app using a 6-digit code from the same email as a fallback, since that sign-in system supports codes.

## 4. Installable app and push
- Manifest with icons at 192, 512 and maskable sizes, `display: standalone` and a dark theme colour. A hand-written app-shell service worker, following the PWA guide: it caches the shell, never caches anything from the server, and gives a kill-switch path. When offline it shows the last data with an "offline" banner.
- Install: on Android, a button driven by `beforeinstallprompt`. On iOS (Safari, not standalone), a first-run screen with three illustrated steps: Share, Add to Home Screen, Open. The push prompt shows only once the app runs standalone.
- Push needs, on the server:
  - VAPID keys stored as secrets (I generate them)
  - a `push_subscriptions` table
  - a `send-push` server helper using a Workers-compatible web-push library
  - triggers:
    - new request: a CRM webhook to `/api/public/hooks/crm`, signature-verified
    - new inbound lead and missed call: the same webhook
    - quote about to expire: a scheduled job `/api/public/cron/quotes-expiring` with a cron secret, running daily
  - a `notifications_sent` table so nothing alerts twice
- From you:
  - confirmation that the CRM account can send webhooks for appointment created, inbound message and missed call, and that phone calls go through the CRM's phone system (otherwise no missed-call data exists)
  - Derrick's email
  - an icon or logo choice

## 5. Screens (mobile first, bottom nav: Today · Requests · Quotes · Inbox · Money)
- Today: a "Needs you" stack at the top (unconfirmed requests, quotes expiring within 3 days, unanswered messages over 1 hour), then today's confirmed jobs in time order. Each card has one large action.
- Requests: cards showing name, service, vehicle, requested slot and age. Three full-width buttons:
  - Confirm opens a bottom sheet of duration chips (1h, 2h, 4h, Full day, 2 days, Custom), then one Confirm tap. This updates the CRM appointment to confirmed with the real end time. His own calendar picks it up through the CRM's calendar sync (to be verified in phase 1); otherwise each confirmation also adds a calendar event.
  - Reschedule opens a sheet with date chips and slot chips.
  - Decline asks once to confirm, then deletes the appointment so the slot frees up.
- Quotes: three groups (Open, Accepted not invoiced, Lapsed). Each row shows customer, total, age and days left, sorted by amount. Follow up opens the text message app with a prefilled message and the quote link. That sends no Wave mutation; sending a quote through Wave stays out of scope unless you approve it.
- Inbox: CRM conversations and missed calls, newest first, with an "unanswered 3h" badge and buttons to call back or reply by text.
- Money: four large figures for this week: booked (CRM appointments' values), quoted, accepted (Wave estimates), collected (Wave invoice payments).

## 6. Data
Real data today: none in the app. Needed endpoints (all owner-only server functions):
- `owner.requests.list`, `confirm`, `reschedule`, `decline`: CRM calendars and appointments. Phase 1.
- `owner.quotes.list`: Wave estimates, invoices and customers. Needs the Wave connection linked first.
- `owner.money.summary`: Wave invoices and payments plus the CRM appointments.
- `owner.inbox.list`: CRM conversations and calls.
- `owner.today`: built from the endpoints above.
- `owner.push.subscribe`; the webhook `/api/public/hooks/crm`; the scheduled job `/api/public/cron/quotes-expiring`.
"Accepted but not invoiced" comes from the estimate status (ACCEPTED or APPROVED, not CONVERTED).

## 7. Phasing
1. Shell, sign-in, allow-list, isolation test, and Requests with Confirm/Reschedule/Decline against the CRM. This clears the seven requests. It is usable in the browser.
2. Installable app: manifest, service worker, iOS walkthrough. Today screen built from requests.
3. Quotes and Money (after linking Wave).
4. Inbox.
5. Push: keys, subscriptions, webhook, scheduled job, the four events.

## 8. Risk
Build it in a draft and merge it phase by phase. The work adds a sign-in setting, new tables, a service worker, and a robots.txt edit, which all affect the live site. A draft keeps the live lead site untouched until each phase is checked. One caveat: the draft's CRM calls hit the real CRM, so phase 1 tests use mocked fetch and the first real confirmation is Derrick's own.

## Technical details (files)
New: `src/routes/app.tsx`, `app.index.tsx` (Today), `app.requests.tsx`, `app.quotes.tsx`, `app.inbox.tsx`, `app.money.tsx`, `app.login.tsx`, `app.auth.callback.tsx`, `app.install.tsx`; `src/server/owner/{crm.server.ts,wave.server.ts,push.server.ts,guard.ts}` plus server functions; `src/routes/api/public/hooks/crm.ts`, `src/routes/api/public/cron/quotes-expiring.ts`; `public/app/{manifest.webmanifest,sw.js,icons/*}`; `src/components/owner/*`; `tests/owner-isolation.test.ts`, `tests/owner-requests.test.ts`.
Migrations: `owner_allowlist`, `is_owner()`, `push_subscriptions`, `notifications_sent`, all owner-only under row-level security.
Edited: `public/robots.txt`, `AGENTS.md`, optionally `__root.tsx` (tracking skip).
UI copy says "appointments", "messages" and "calls"; it never names the CRM, the build platform or AI.
