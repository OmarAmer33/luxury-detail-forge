# src/server/wave

- notices.server.ts receives Wave's payment notices (route /api/public/wave-notices, secret WAVE_NOTICE_SECRET). It only reads Wave and writes our own records; ESLint and tests/owner-jobs.test.tsx bar it from the Wave write module and every send module.
- A notice is checked against the raw body (HMAC-SHA256 over `t.body`, five-minute window), kept once by event id, then filed. Once kept, Wave always gets 200: a filing failure shows on Today instead of pushing Wave toward suspending deliveries.
- A notice becomes a ledger row only when it names both a payment id and that payment's amount; otherwise it is kept as "unread" and shown on the job. The field names inside `data` are unpinned until a real delivery is seen (readNotice in src/lib/owner/wave-events.ts).
- Never read deposit state from an estimate record (it goes stale after conversion); deposits come from notices only.
- No subscription is registered at Wave; doing so is a live change that needs the user's say-so. collection_settings.notices_expected_since stays null until then, which keeps the health line and the hourly watch silent.
