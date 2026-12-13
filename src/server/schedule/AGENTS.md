# src/server/schedule

- One scheduled run does both customer reminders and owner texts; add new timed work here, not as a second endpoint. It is reached only through /api/public/scheduled-run, which needs the run secret (header x-run-secret) and returns counts, never customer data.
- Each job has its own switch and its own try/catch, so one failing never stops the other.
- Every run is logged in scheduled_runs whether or not anything is switched on, with gap_minutes when the previous run was more than 40 minutes earlier. A missed run must stay visible: Today says when the check has stopped, and the sent record lists the gap.
- Rules are evaluated from current state on every run, never from "what happened since last time", so a missed run delays a text rather than losing it.
- A database timer (pg_cron job top-elite-scheduled-run, every 15 minutes) calls the live address with a secret it reads from the database's secure store. The timer, the stored secret and the two extensions were set up by hand outside migrations: never add a migration that creates or enables any of them.
- The run secret is decided only in run-secret.server.ts: SCHEDULED_RUN_SECRET wins when it is 16+ characters (then the stored one is NOT accepted, so setting it stops the timer); otherwise public.scheduled_run_secret(), service_role only. That function is also created by hand (docs/manual-sql/scheduled_run_secret.sql): the migration tool refuses SQL that reads the secure store. Never log or return the value; an unreadable store answers 503 "Not ready", a wrong secret 401.
- Every run on the live site also asks Wave one small question, at most hourly (checkWaveHealth), so a dead Wave link is noticed with nobody signed in. It does nothing on any other host.
