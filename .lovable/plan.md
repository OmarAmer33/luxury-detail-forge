# Confirming and moving bookings is refused by the calendar

## What the investigation proved (all read-only; nothing was changed)

### The error is real, and there are two of them

From the live site's own server log, 1 Jan 2027 (UTC), quoted as written:

```text
14:48:37  [owner][crm] PUT /calendars/events/appointments/QmnkyI8ADmri81uWPJYg -> 400:
          {"message":"Selected slot duration is not a valid duration option for this calendar","error":"Bad Request","statusCode":400}
02:06:41  same PUT, same appointment, same 400
02:06:12  same PUT, same appointment, same 400
02:05:53  same PUT, same appointment, same 400
01:29:40  [owner][crm] POST /calendars/events/appointments -> 422:
          {"message":"assignedUserId is required on a team calendar when ignoreFreeSlotValidation is true.","error":"Unprocessable Entity","statusCode":422}
```

- The four 400s are the Confirm / Move button (all four hit the same server function). Appointment `QmnkyI8ADmri81uWPJYg` is Tom Rembish, Mon 4 Jan, 10:00 AM.
- The 422 is a second, separate fault the report did not mention: booking someone through Ask. That one is certainly the owner (his login, 8:29 PM ET on 31 Dec, "3.5 hours").
- The log does not say who pressed Confirm the four times. Three were 9:05-9:06 PM ET, half an hour after the owner's failed Ask attempt; one was 9:48 AM ET today. I cannot tell which were the owner and which were testing.
- No such lines exist for 5-26 Dec: nobody attempted a confirm or move on the live site in that time.

### The cause, shown

The booking calendar's own settings, read today:

```text
slotDuration: 30 mins
durationOptions: [{"duration":30,"durationUnit":"mins","isDefault":true}]
teamMembers: one (G6ttznE3iWPWGtSzIDID)
```

| | Lengths |
|---|---|
| Calendar accepts | 30 minutes. Nothing else. |
| Owner app, Confirm / Move chips | 1h, 2h, 4h, Full day (to closing), 2 days (to next open day's closing) |
| Owner app, Custom | any half hour from 0.5h to 72h |
| Ask, "book" | any length from 0.5h to 72h |
| Ask, "move" | keeps the appointment's current length |

The only length the app offers that the calendar accepts is a custom 0.5h. Every chip fails, every time.

Where they diverge in the code:
- New appointments (`create` in `appointment-writes.server.ts`) send `ignoreFreeSlotValidation` and `ignoreDateRange` but no `assignedUserId`. The calendar answers 422. The website form's retry sends all three and works.
- Confirm and Move (`update`) send only start, end, status: no override at all, so the calendar checks the length against its one 30-minute option and answers 400.

Supporting records: every appointment on the calendar in the last 45 days is exactly 30 minutes; there are no jobs rows and no "confirmed" or "moved" customer texts on record. As far as the records show, no confirm or move with a real job length has ever succeeded from the live app.

### Was the owner ever told it was confirmed when it was not?

No, in what the records show.
- Ask said: "Not done: Book tom rembish viking pest control ... Appointments service error 422". Honest, but meaningless to him.
- The Confirm screen shows "Couldn't confirm. Try again." Honest, but it invites retries that can never work.
- The Move screen shows "Couldn't move it — that time may be taken." That states a cause the app does not know, and here it was the wrong one.

One thing to know: after the failure the owner wrote "I've booked this and put it on my calendar", and Ask replied "Got it". In the shop's booking calendar Tom Rembish is still unconfirmed, 30 minutes.

### Stuck bookings, from the calendar itself

`booking_submissions.status` is not evidence: the app never updates it for bookings (only for quote requests he puts away), so every booking row reads `new` for ever. The calendar is the record:

| Customer | Asked for | Calendar says now |
|---|---|---|
| Tom Rembish (Viking Pest Control) | Mon 4 Jan 2027, 10:00 AM, Interior Detail, 2019 Nissan Rogue | **Unconfirmed.** 30-minute placeholder. The owner said 3.5 hours. |
| Sophie H | Wed 23 Dec, 10:00 AM | Cancelled (21 Dec, seven minutes after she booked) |
| Steven Arroyave | Mon 14 Dec, 12:00 PM, Window Tint | No longer on the calendar; removed. Not determinable from here by whom or when. |
| Ben Allan | Thu 10 Dec, 10:00 AM, Interior Detail | Marked no-show |
| Gianni Piccininni | Fri 27 Nov, 2:30 PM, Full Detail | Marked showed |

So one real customer is stuck today: Tom Rembish, three days out. What each of these customers was sent by the calendar's own automatic messages is not in our records and I have not read their conversations.

## The plan

### Step 1: prove the fix on a labelled test booking before writing any code

Not yet known: whether the calendar accepts a longer appointment when the write carries the same override the website form uses. On a contact for omar@priklpay.com / 2014529152, titled "TEST - DELETE ME":

1. Create a 30-minute test appointment well in the future, with the team member named.
2. Update it to 3.5 hours with `ignoreFreeSlotValidation`, `ignoreDateRange` and `assignedUserId`; read it back and check start, end and status exactly.
3. Repeat for a full day, two days, and a move to another day.
4. Create one directly at 3.5 hours (the Ask path).
5. Delete every test appointment in the same pass and read the calendar back to confirm they are gone.

Each of these writes sets off the calendar's automatic message to the test contact; that is expected and reaches only the test address and number.

If the calendar accepts them: go to step 2.
If it still refuses: stop. The only remaining fix is a calendar setting (adding length options or allowing custom lengths), which I will not change; I will report exactly which setting and why. I will not work around it by shortening the job.

### Step 2: the fix (only if step 1 passes)

- `appointment-writes.server.ts`: `create` and `update` both send the override and the calendar's team member. The start and end are sent exactly as chosen; nothing is rounded, padded or snapped.
- After every confirm, move and book, read the appointment back. It counts as done only if the calendar now shows the chosen start, end and status. Anything else is reported as not done.
- Plain failure wording, replacing "Try again", "that time may be taken" and "Appointments service error 422": the calendar refused that length, the booking is still unconfirmed, the customer has not been told, and what he can do (pick another length, or call the customer). A cause is named only when the calendar's answer names it.
- The customer's text is already built from the time just written and sent only after the write succeeds; that order stays, now behind the read-back.
- Ask's "move" and "book" go through the same write, so they are fixed in the same place.

### Step 3: tests (offline)

- Every length the app offers (five chips, custom 0.5h to 72h, Ask's hours) produces a write with the override, the team member, and the exact end time.
- A calendar refusal is never reported as confirmed or moved, in the screen or in Ask, and no customer text is sent.
- A read-back that disagrees with what was asked is "not done".
- The existing rule still holds: no write leaves without a chosen status.

### Not touched

Calendar settings, the quote work, the send gate, any real booking, any customer. Nothing is published.

## Technical details

- Files: `src/server/owner/appointment-writes.server.ts`, `crm.server.ts` (team member id beside the calendar id; the owner app may not import it from the public endpoint), `requests.server.ts` / `requests.functions.ts` (read-back, failure reason), `RequestsView.tsx` (wording), `src/server/assistant/writes.server.ts` and the appointment tools' error text, `tests/appointment-write-fence.test.ts` plus a new test file, `src/server/owner/AGENTS.md`.
- Monitoring finding `error_log_finding_53ebb…` matches finding one; it is resolved only after the live check.

## Decision needed from you

Tom Rembish is unconfirmed for Monday 10:00 AM and the owner believes it is booked. I will not touch that booking. Someone should tell the owner before Monday, whatever happens with this fix.
