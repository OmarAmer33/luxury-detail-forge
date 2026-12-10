// Inbox reads. Read-only: nothing here can send. Replies go through
// inbox-send.server.ts alone.
import {
  normalizeConversation,
  sortConversations,
  standingFromThread,
  type Conversation,
  type RequestFate,
} from "@/lib/owner/inbox";
import { notCustomer } from "@/lib/owner/not-customers";
import { isUnconfirmed } from "./requests.server";
import type { Crm, CrmEvent } from "./crm.server";

const DAY = 86_400_000;
/** Threads read per load to say what really happened; the rest say only what the list knows. */
export const THREAD_READS = 25;
const BOOKED = new Set(["confirmed", "showed"]);

function fateFrom(events: CrmEvent[] | null): (id: string | null) => RequestFate {
  if (!events) return () => "unknown";
  const byId = new Map(events.map((e) => [e.id, e]));
  return (id) => {
    const e = id ? byId.get(id) : undefined;
    if (!e) return "gone";
    if (isUnconfirmed(e)) return "open";
    return !e.deleted && BOOKED.has(e.appointmentStatus ?? "") ? "booked" : "gone";
  };
}

/**
 * Customers' conversations with where each really stands. Where the shop's
 * side sent the last message the thread is read, because the list alone
 * cannot say whether it was automatic, whether it arrived, or whether the
 * customer is still waiting on a person.
 */
export async function listConversations(crm: Crm, now = Date.now()): Promise<Conversation[]> {
  const raw = await crm.searchConversations();
  const all = raw
    .map((r) => {
      const c = normalizeConversation(r);
      return c && !notCustomer(c) ? c : null;
    })
    .filter((c): c is Conversation => c !== null);
  // The list says who sent the last message, not whether it arrived or what
  // the customer did before it. Automatic ones are read first.
  const sentLast = all.filter((c) => c.lastDirection === "outbound");
  const unclear = [
    ...sentLast.filter((c) => c.lastAutomatic),
    ...sentLast.filter((c) => !c.lastAutomatic),
  ].slice(0, THREAD_READS);
  if (unclear.length === 0) return sortConversations(all);
  const [events, threads] = await Promise.all([
    crm.listEvents(now - 90 * DAY, now + 180 * DAY).catch(() => null),
    Promise.all(unclear.map((c) => crm.listMessages(c.id).catch(() => null))),
  ]);
  const fate = fateFrom(events);
  const read = new Map(
    unclear.map((c, i) => {
      const thread = threads[i];
      // An empty read says nothing: what the list knew stands.
      return [c.id, thread?.length ? standingFromThread(thread, fate) : null] as const;
    }),
  );
  return sortConversations(
    all.map((c) => {
      const standing = read.get(c.id);
      return standing ? { ...c, standing } : c;
    }),
  );
}
