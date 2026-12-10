// Which texts the owner is owed right now, and their exact words. Pure: the
// caller supplies what is waiting, what he has opened and what was already sent.
//
// Three rules hold everything else up:
//   1. Escalate, never repeat. Each rule fires at most once per item, and a
//      lower rung is never sent after a higher one.
//   2. Only things he has never opened. Once he taps into an item and leaves
//      it, that was his decision and nothing more is sent about it.
//   3. Shop hours only, except when the appointment itself is about to start.
import { appOpenedSince, itemKey } from "./attention";
import { isShopOpen, nextShopDay, shopMinutesBetween } from "./shop-hours";
import { nyWall, timeOfDay } from "./time";

export const NUDGE_RULES = [
  "request_unseen",
  "request_day_before",
  "request_two_hours",
  "request_started",
  "message_waiting",
  "accepted_unbooked",
] as const;
export type NudgeRule = (typeof NUDGE_RULES)[number];

export const NUDGE_LABEL: Record<NudgeRule, string> = {
  request_unseen: "Request not opened",
  request_day_before: "Unconfirmed, job is close",
  request_two_hours: "Unconfirmed, under 2 hours away",
  request_started: "Unconfirmed, time has come",
  message_waiting: "Message with no reply",
  accepted_unbooked: "Accepted quote, not booked",
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** A request nobody has opened is chased after this much shop time. */
export const UNSEEN_AFTER_SHOP_MIN = 180;
/** A message is chased after this much shop time without a reply. */
export const MESSAGE_AFTER_SHOP_MIN = 60;
/** He gets this long to act on a new booking before the "job is close" text. */
export const DAY_BEFORE_GRACE_SHOP_MIN = 60;
/** And this long before the "under 2 hours" text. */
export const TWO_HOURS_GRACE_MS = 15 * MIN;
export const TWO_HOURS_MS = 2 * HOUR;
/** After a job's time has passed unconfirmed, how long the catch-up text may still go. */
export const STARTED_WINDOW_MS = 3 * HOUR;
export const ACCEPTED_AFTER_MS = DAY;
/** Older than this is backlog he can see on screen, not something to text about. */
export const BACKLOG_AFTER_MS = 7 * DAY;
export const MESSAGE_BACKLOG_AFTER_MS = 3 * DAY;
/** At most this many texts leave in one run; the rest wait for the next one. */
export const MAX_NUDGES_PER_RUN = 3;

export type NudgeRequest = {
  id: string;
  name: string;
  service: string;
  phone: string | null;
  startTime: string;
  createdAt: string | null;
};
export type NudgeMessage = { id: string; name: string; preview: string; lastAt: string };
export type NudgeQuote = {
  id: string;
  name: string;
  service: string;
  phone: string | null;
  totalCents: number;
  acceptedAt: string;
};
export type NudgeState = {
  /** Item keys the owner himself has tapped into. A support login never counts. */
  opened: ReadonlySet<string>;
  /** The last time the owner had the app on screen. */
  appOpenedAt: number | null;
  /** Every text already recorded, sent or failed. */
  sent: readonly { itemKey: string; rule: string }[];
  /** When the shop started using this app. Missing or null: accepted quotes are not chased. */
  startedAt?: number | null;
};
export type Nudge = {
  itemKey: string;
  rule: NudgeRule;
  dedupeKey: string;
  about: string;
  body: string;
  /** Lower goes first. */
  rank: number;
  at: number;
};

const clip = (s: string, max: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 3).trimEnd()}...` : one;
};
const first = (name: string) => name.trim().split(/\s+/)[0] || "them";

export function nudgePhone(phone: string | null): string | null {
  const d = (phone ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : null;
}

/** "today at 10:00 AM", "tomorrow at 10:00 AM", "Mon Dec 14 at 10:00 AM". */
export function whenWords(startMs: number, now: number): string {
  const today = nyWall(now).date;
  const date = nyWall(startMs).date;
  const time = timeOfDay(startMs);
  if (date === today) return `today at ${time}`;
  const diff = Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY,
  );
  if (diff === 1) return `tomorrow at ${time}`;
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
  })
    .format(new Date(startMs))
    .replace(",", "");
  return `${day} at ${time}`;
}

/** "40 min", "1 hour 20 min", "5 hours", "2 days". */
export function waitWords(ms: number): string {
  const min = Math.max(1, Math.round(ms / MIN));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h >= 48) return `${Math.floor(h / 24)} days`;
  const m = min % 60;
  const hours = `${h} hour${h === 1 ? "" : "s"}`;
  return h < 4 && m >= 5 ? `${hours} ${m} min` : hours;
}

const money = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const callLine = (name: string, phone: string | null) => {
  const p = nudgePhone(phone);
  return p ? `Call ${first(name)}: ${p}` : "No phone number on file. Open the shop app.";
};

/** The exact words of each text. No opt-out or sign-off wording: the platform adds its own. */
export const nudgeBody = {
  request_unseen(r: NudgeRequest, now: number, appSeen: boolean): string {
    const came = r.createdAt ? ` It came in ${waitWords(now - Date.parse(r.createdAt))} ago.` : "";
    return (
      `${clip(r.name, 40)} asked for ${clip(r.service, 50)}, ${whenWords(Date.parse(r.startTime), now)}.` +
      `${came} ${appSeen ? "Nobody has opened it." : "The shop app hasn't been opened since."} ` +
      `Confirm or decline in the shop app.`
    );
  },
  request_day_before(r: NudgeRequest, now: number): string {
    return (
      `${clip(r.name, 40)} is booked for ${whenWords(Date.parse(r.startTime), now)} ` +
      `(${clip(r.service, 50)}) and has not been confirmed. Confirm or decline in the shop app.`
    );
  },
  request_two_hours(r: NudgeRequest, now: number): string {
    const start = Date.parse(r.startTime);
    return (
      `${clip(r.name, 40)} is due at ${timeOfDay(start)}, in ${waitWords(start - now)}, ` +
      `and is still not confirmed. ${clip(r.service, 50)}. ${callLine(r.name, r.phone)}`
    );
  },
  request_started(r: NudgeRequest): string {
    return (
      `${clip(r.name, 40)} was booked for ${timeOfDay(Date.parse(r.startTime))} today ` +
      `(${clip(r.service, 50)}) and was never confirmed. They may be at the door. ${callLine(r.name, r.phone)}`
    );
  },
  message_waiting(m: NudgeMessage, now: number): string {
    const said = m.preview.trim() ? `: "${clip(m.preview, 70)}"` : "";
    return (
      `${clip(m.name, 40)} messaged ${waitWords(now - Date.parse(m.lastAt))} ago ` +
      `and has no reply${said}. Reply in the shop app.`
    );
  },
  accepted_unbooked(q: NudgeQuote, now: number): string {
    return (
      `${clip(q.name, 40)} accepted the ${money(q.totalCents)} quote ` +
      `${waitWords(now - Date.parse(q.acceptedAt))} ago (${clip(q.service, 50)}). ` +
      `No booking found for them yet. ${callLine(q.name, q.phone)}`
    );
  },
};

export function nudgesDue(input: {
  now: number;
  requests: NudgeRequest[];
  messages: NudgeMessage[];
  quotes: NudgeQuote[];
  state: NudgeState;
}): Nudge[] {
  const { now, state } = input;
  const open = isShopOpen(now);
  const today = nyWall(now).date;
  const sentFor = (key: string) =>
    new Set(state.sent.filter((s) => s.itemKey === key).map((s) => s.rule));
  const out: Nudge[] = [];

  for (const r of input.requests) {
    const key = itemKey.request(r.id);
    if (state.opened.has(key)) continue;
    const start = Date.parse(r.startTime);
    if (!Number.isFinite(start)) continue;
    const created = r.createdAt ? Date.parse(r.createdAt) : NaN;
    const sent = sentFor(key);
    const lead = start - now;
    // Each appointment-timed text is tied to the start time, so a job that is
    // moved in the CRM and left unconfirmed is chased afresh.
    const push = (rule: NudgeRule, body: string, rank: number) =>
      out.push({
        itemKey: key,
        rule,
        dedupeKey: `${rule}:${key}:${new Date(start).toISOString()}`,
        about: r.name,
        body,
        rank,
        at: start,
      });
    if (lead <= 0) {
      // Catch-up: only when the "under 2 hours" text never went, e.g. the
      // checker was not running. Never a second text about the same moment.
      if (
        -lead <= STARTED_WINDOW_MS &&
        !sent.has("request_two_hours") &&
        !sent.has("request_started")
      )
        push("request_started", nudgeBody.request_started(r), 0);
    } else if (lead <= TWO_HOURS_MS) {
      const fresh = Number.isFinite(created) && now - created < TWO_HOURS_GRACE_MS;
      if (!sent.has("request_two_hours") && !fresh)
        push("request_two_hours", nudgeBody.request_two_hours(r, now), 0);
    } else if (open && nyWall(start).date <= nextShopDay(today)) {
      // "Inside 24 hours" would land on a Sunday for a Monday job. This is the
      // last working day before it instead (or the day itself).
      const settled =
        !Number.isFinite(created) || shopMinutesBetween(created, now) >= DAY_BEFORE_GRACE_SHOP_MIN;
      if (!sent.has("request_day_before") && !sent.has("request_two_hours") && settled)
        push("request_day_before", nudgeBody.request_day_before(r, now), 1);
    } else if (
      open &&
      sent.size === 0 &&
      Number.isFinite(created) &&
      now - created <= BACKLOG_AFTER_MS &&
      shopMinutesBetween(created, now) >= UNSEEN_AFTER_SHOP_MIN
    ) {
      push(
        "request_unseen",
        nudgeBody.request_unseen(r, now, appOpenedSince(created, state.appOpenedAt)),
        4,
      );
    }
  }

  if (open) {
    for (const m of input.messages) {
      const at = Date.parse(m.lastAt);
      const key = itemKey.message(m.id, m.lastAt);
      if (!Number.isFinite(at) || state.opened.has(key) || sentFor(key).size > 0) continue;
      if (now - at > MESSAGE_BACKLOG_AFTER_MS) continue;
      if (shopMinutesBetween(at, now) < MESSAGE_AFTER_SHOP_MIN) continue;
      out.push({
        itemKey: key,
        rule: "message_waiting",
        dedupeKey: `message_waiting:${key}`,
        about: m.name,
        body: nudgeBody.message_waiting(m, now),
        rank: 2,
        at,
      });
    }
    for (const q of input.quotes) {
      const at = Date.parse(q.acceptedAt);
      const key = itemKey.accepted(q.id);
      if (!Number.isFinite(at) || state.opened.has(key) || sentFor(key).size > 0) continue;
      if (now - at < ACCEPTED_AFTER_MS || now - at > BACKLOG_AFTER_MS) continue;
      out.push({
        itemKey: key,
        rule: "accepted_unbooked",
        dedupeKey: `accepted_unbooked:${key}`,
        about: q.name,
        body: nudgeBody.accepted_unbooked(q, now),
        rank: 3,
        at,
      });
    }
  }
  return out.sort((a, b) => a.rank - b.rank || a.at - b.at);
}
