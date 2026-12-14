// Works out which reminders are due and sends each once. Called only by the
// reminders endpoint. With customer texts switched off it returns before
// reading a single appointment.
import { createCrm } from "@/server/owner/crm.server";
import { parseTitle } from "@/server/owner/requests.server";
import { customerMessage, whenFromInstant } from "@/lib/messaging/customer-messages";
import { reminderKey, remindersDue } from "@/lib/messaging/reminders";
import {
  customerTextsEnabled,
  sendCustomerText,
  type TextOutcome,
  type TextStore,
} from "./customer-sms.server";

const DAY = 86_400_000;

/** Why a reminder that was due did not go. Never a phone number or a name. */
export type ReminderMiss = {
  appointmentId: string;
  kind: string;
  reason:
    | Extract<TextOutcome, { sent: false }>["reason"]
    /** The appointment has no customer record to text. */
    | "no_contact_record"
    /** The customer record could not be read, so there was no number to use. */
    | "contact_unreadable";
};
/** At most this many are written per run; `due - sent` still gives the true count. */
export const MAX_MISSES_KEPT = 25;

export type ReminderRun =
  | { ran: false; reason: "switched off" | "not configured" }
  | {
      ran: true;
      due: number;
      sent: number;
      /**
       * Every due reminder that did not go this run, with its reason, so none
       * passes without a trace. "already_sent" is the normal one: it went on an
       * earlier run.
       */
      notSent: ReminderMiss[];
    };

export async function runReminders(
  cfg: { flag: string | undefined; host: string | null; token: string | undefined },
  now = Date.now(),
  store?: TextStore,
): Promise<ReminderRun> {
  if (!customerTextsEnabled(cfg.flag, cfg.host)) return { ran: false, reason: "switched off" };
  if (!cfg.token) return { ran: false, reason: "not configured" };
  const crm = createCrm(cfg.token);
  const events = await crm.listEvents(now - DAY, now + 2 * DAY);
  const byId = new Map(events.map((e) => [e.id, e]));
  const due = remindersDue(events, now);
  let sent = 0;
  const notSent: ReminderMiss[] = [];
  const miss = (d: { id: string; kind: string }, reason: ReminderMiss["reason"]) => {
    if (notSent.length < MAX_MISSES_KEPT)
      notSent.push({ appointmentId: d.id, kind: d.kind, reason });
  };
  for (const d of due) {
    const e = byId.get(d.id);
    if (!e?.contactId) {
      miss(d, "no_contact_record");
      continue;
    }
    let unreadable = false;
    const contact = await crm.getContact(e.contactId).catch(() => {
      unreadable = true;
      return null;
    });
    const t = parseTitle(e.title);
    const name =
      t.name ||
      contact?.contactName ||
      [contact?.firstName, contact?.lastName].filter(Boolean).join(" ") ||
      "there";
    const out = await sendCustomerText(
      {
        kind: d.kind,
        dedupeKey: reminderKey(d),
        contactId: e.contactId,
        recipientName: name,
        recipientPhone: contact?.phone ?? null,
        // Read from the contact record a moment ago, so the gate need not read it again.
        knownNumber: contact?.phone ?? null,
        appointmentId: e.id,
        body: customerMessage(d.kind, {
          name,
          service: t.service,
          when: whenFromInstant(d.startMs),
        }),
        consent: "lookup",
        sentBy: null,
        ...cfg,
      },
      store,
    );
    if (out.sent) sent += 1;
    else miss(d, unreadable && out.reason === "no_contact" ? "contact_unreadable" : out.reason);
  }
  return { ran: true, due: due.length, sent, notSent };
}
