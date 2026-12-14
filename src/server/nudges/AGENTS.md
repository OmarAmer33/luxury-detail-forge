# src/server/nudges

- owner-nudge-send.server.ts is the only place a chasing text to the owner is sent. It goes to the shop's own contact record (OWNER_SMS_CONTACT_ID), never to a customer. Only nudge-run.server.ts imports it, only scheduled-run.server.ts imports that; tests/owner-nudges.test.tsx enforces the chain (not ESLint: each override block there replaces the rule).
- Off unless OWNER_NUDGES_ENABLED is exactly "true" and the host is topeliteauto.com, checked before any database, CRM or Wave read.
- Record first (owner_nudges, unique dedupe key), one attempt, never retried: a failed text counts as said for that step, and the next step up still fires.
- Rules live in src/lib/owner/nudges.ts and are pure. Escalate, never repeat: one text per rule per item, never a lower step after a higher one. Only items the owner has never tapped into; once opened, nothing more is sent about it.
- "Opened" means he tapped a button or link on the item (owner_item_opens, written once, no update or delete). A card being on screen is never recorded, and nothing is named "acknowledged" or "seen": the app cannot know that.
- A support login (owner_allowlist.support) never counts as the owner: its opens are stored with support = true and every reader filters them out.
- Shop hours only (src/lib/owner/shop-hours.ts), except the two texts tied to a job that is about to start or has just started.
- If what he has opened cannot be read, nothing is sent: a text about something already dealt with is the mistake to avoid.
- A text the test list held is counted as `refused` in the run's record, never as `failed`, and the gate writes it to send_refusals; nothing is claimed, so it can still go once the list allows it.
