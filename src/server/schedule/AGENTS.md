# src/server/schedule

- One scheduled run does both customer reminders and owner texts; add new timed work here, not as a second endpoint. It is reached only through /api/public/scheduled-run, which needs SCHEDULED_RUN_SECRET (header x-run-secret) and returns counts, never customer data.
- Each job has its own switch and its own try/catch, so one failing never stops the other.
- Every run is logged in scheduled_runs whether or not anything is switched on, with gap_minutes when the previous run was more than 40 minutes earlier. A missed run must stay visible: Today says when the check has stopped, and the sent record lists the gap.
- Rules are evaluated from current state on every run, never from "what happened since last time", so a missed run delays a text rather than losing it.
- Nothing schedules it yet. It is meant to run every 15 minutes; scheduling is a go-live step that needs the user's say-so.
- Every run on the live site also asks Wave one small question, at most hourly (checkWaveHealth), so a dead Wave link is noticed with nobody signed in. It does nothing on any other host.
