// Works out which texts the owner is owed and sends each once. Called only by
// the scheduled run. With owner texts switched off it returns before reading a
// single appointment, message, quote or database row.
import { goLiveLineMs } from "@/lib/owner/go-live";
import { itemKey } from "@/lib/owner/attention";
import { unansweredSince, type Conversation } from "@/lib/owner/inbox";
import { listConversations } from "@/server/owner/inbox.server";
import {
  MAX_NUDGES_PER_RUN,
  STARTED_WINDOW_MS,
  nudgesDue,
  type NudgeQuote,
  type NudgeState,
} from "@/lib/owner/nudges";
import { quoteHas, quoteState, type SentQuote } from "@/lib/owner/quotes";
import { isShopOpen } from "@/lib/owner/shop-hours";
import { createCrm, type Crm, type CrmEvent } from "@/server/owner/crm.server";
import { enrich, isUnconfirmed } from "@/server/owner/requests.server";
import { customersOnly, notCustomer, plainlyNotCustomer } from "@/lib/owner/not-customers";
import { ownerNudgesEnabled } from "./nudge-switch.server";
import { sendOwnerNudge, type NudgeConfig, type NudgeRecords } from "./owner-nudge-send.server";

const DAY = 86_400_000;
const BOOKED = new Set(["confirmed", "showed"]);

export type NudgeStore = NudgeRecords & { state(now: number): Promise<NudgeState> };

export type NudgeRun =
  | { ran: false; reason: "switched off" | "not configured" }
  | {
      ran: true;
      due: number;
      sent: number;
      failed: number;
      /** Owed, but the test list held the text back. Not a failure; each is in send_refusals. */
      refused: number;
      /** Owed but held back by the per-run limit; they go on the next run. */
      held: number;
      /** Sources that could not be read this time, so nothing was decided from them. */
      unread: string[];
      waveRead: boolean;
    };

/** Accepted quotes with a real acceptance time and no job that looks like theirs. */
export function acceptedToChase(
  quotes: SentQuote[],
  events: CrmEvent[],
  now: number,
  /** When the shop started using this app. Acceptances before it are history. */
  startedAt: number | null,
): NudgeQuote[] {
  if (startedAt === null) return [];
  const booked = events
    .filter((e) => !e.deleted && BOOKED.has(e.appointmentStatus ?? ""))
    .map((e) => ({ title: (e.title ?? "").toLowerCase(), start: Date.parse(e.startTime) }));
  const out: NudgeQuote[] = [];
  for (const q of quotes) {
    if (quoteState(q, now) !== "accepted" || quoteHas(q, "invoiced")) continue;
    // An acceptance Wave reports without a time can't be aged, so it is never chased.
    const acceptedAt = q.events.find((e) => e.type === "accepted")?.at;
    if (!acceptedAt || Date.parse(acceptedAt) < startedAt) continue;
    const name = q.customer.trim().toLowerCase();
    const hasJob =
      name.length > 2 &&
      booked.some((b) => b.title.includes(name) && b.start >= Date.parse(acceptedAt));
    if (hasJob) continue;
    out.push({
      id: q.id,
      name: q.customer,
      service: q.service,
      phone: q.phone ?? null,
      totalCents: q.totalCents,
      acceptedAt,
    });
  }
  return out;
}

async function defaultStore(): Promise<NudgeStore> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const cap = () => AbortSignal.timeout(4000);
  return {
    async state(now) {
      const since = new Date(now - 45 * DAY).toISOString();
      const [opens, app, sent, start] = await Promise.all([
        supabaseAdmin
          .from("owner_item_opens")
          .select("item_key")
          .eq("support", false)
          .gte("first_opened_at", since)
          .limit(5000)
          .abortSignal(cap()),
        supabaseAdmin
          .from("owner_app_opens")
          .select("last_opened_at")
          .eq("support", false)
          .order("last_opened_at", { ascending: false })
          .limit(1)
          .abortSignal(cap()),
        supabaseAdmin
          .from("owner_nudges")
          .select("item_key,rule")
          .gte("created_at", since)
          .limit(5000)
          .abortSignal(cap()),
        supabaseAdmin.rpc("owner_app_started_at").abortSignal(cap()),
      ]);
      // If what he has opened can't be read, nothing is sent: a text about
      // something he already dealt with is the mistake to avoid.
      if (opens.error || app.error || sent.error)
        throw new Error("could not read what has been opened or sent");
      const last = app.data[0]?.last_opened_at;
      return {
        opened: new Set(opens.data.map((r) => r.item_key)),
        appOpenedAt: last ? Date.parse(last) : null,
        sent: sent.data.map((r) => ({ itemKey: r.item_key, rule: r.rule })),
        // Unreadable counts as not started: old accepted quotes are never chased.
        startedAt: start.error ? null : goLiveLineMs(start.data),
      };
    },
    async claim(row) {
      const { error } = await supabaseAdmin
        .from("owner_nudges")
        .insert(row as never)
        .abortSignal(cap());
      if (!error) return "claimed";
      if (error.code === "23505") return "taken";
      console.error("[owner-nudge][record-failed]", error.message);
      return "error";
    },
    async finish(key, patch) {
      const { error } = await supabaseAdmin
        .from("owner_nudges")
        .update(patch as never)
        .eq("dedupe_key", key)
        .abortSignal(cap());
      if (error) console.error("[owner-nudge][record-update-failed]", key, error.message);
    },
  };
}

export async function runNudges(
  cfg: NudgeConfig,
  now = Date.now(),
  deps: {
    crm?: Crm;
    store?: NudgeStore;
    /** Reads the accepted quotes. Left out, Wave is not read on this run. */
    quotes?: () => Promise<SentQuote[]>;
  } = {},
): Promise<NudgeRun> {
  // Checked first, before any database or network call.
  if (!ownerNudgesEnabled(cfg.flag, cfg.host)) return { ran: false, reason: "switched off" };
  if (!cfg.token || !cfg.contactId) return { ran: false, reason: "not configured" };
  const store = deps.store ?? (await defaultStore());
  const crm = deps.crm ?? createCrm(cfg.token);
  const state = await store.state(now);
  const unread: string[] = [];

  const events = await crm.listEvents(now - DAY, now + 120 * DAY);
  // Only what could be owed a text: still waiting, not long past, never opened.
  const waiting = events.filter(
    (e) =>
      isUnconfirmed(e) &&
      !notCustomer({ contactId: e.contactId, title: e.title }) &&
      Date.parse(e.startTime) > now - STARTED_WINDOW_MS &&
      !state.opened.has(itemKey.request(e.id)),
  );
  // Asked again once the name and number are known: a test record that the
  // contact id and title did not give away is still never texted about.
  const requests = waiting.length ? customersOnly(await enrich(crm, waiting)) : [];

  let messages: Conversation[] = [];
  let quotes: NudgeQuote[] = [];
  let waveRead = false;
  // Messages and quotes are only chased in shop hours, so they are only read then.
  if (isShopOpen(now)) {
    try {
      // The same reading as Today: someone who wrote and has had no reply
      // from a person, however many automatic notices went out since. The
      // shop's own contact and test records are already left out.
      messages = (await listConversations(crm, now))
        .map((c) => ({ c, since: unansweredSince(c) }))
        .filter((x): x is { c: Conversation; since: string } => x.since !== null)
        // The preview is only quoted when it is the customer's own words.
        .map(({ c, since }) => ({
          ...c,
          lastAt: since,
          preview: c.lastDirection === "inbound" ? c.preview : "",
        }));
    } catch {
      unread.push("messages");
    }
    if (deps.quotes) {
      try {
        // Wave's records go through the same list: a quote written for a test
        // record is never something he is texted about.
        quotes = acceptedToChase(
          (await deps.quotes()).filter(
            (q) => !plainlyNotCustomer({ name: q.customer, phone: q.phone }),
          ),
          events,
          now,
          state.startedAt ?? null,
        );
        waveRead = true;
      } catch {
        unread.push("quotes");
      }
    }
  }

  const due = nudgesDue({ now, requests, messages, quotes, state });
  let sent = 0;
  let failed = 0;
  let refused = 0;
  for (const n of due.slice(0, MAX_NUDGES_PER_RUN)) {
    const out = await sendOwnerNudge(n, cfg, store);
    if (out.sent) sent += 1;
    // Held back on purpose is never counted as a failed text.
    else if (out.reason === "held_back") refused += 1;
    else if (out.reason !== "already_recorded") failed += 1;
  }
  return {
    ran: true,
    due: due.length,
    sent,
    failed,
    refused,
    held: Math.max(0, due.length - MAX_NUDGES_PER_RUN),
    unread,
    waveRead,
  };
}
