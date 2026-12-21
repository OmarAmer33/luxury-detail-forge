// Everything a tool is allowed to look at, as one small port. Every function
// here is a read that already exists in the app, or a select
// (tests/assistant-fence.test.ts). Nothing on this port can change anything:
// the appointments client it uses has every changing call taken out.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { OwnerRequest } from "@/lib/owner/types";
import type { CatalogProduct, MapRow, Inquiry } from "@/lib/owner/quotes";
import { toHolds, type ServiceHold } from "@/lib/owner/holds";
import { normalizeMessage, type Conversation, type Message } from "@/lib/owner/inbox";
import type { WaveBooks } from "@/lib/owner/wave-map";
import { quoteInquiries } from "@/server/owner/quote-inquiries.server";
import { listCalendar } from "@/server/owner/calendar.server";
import { listConversations } from "@/server/owner/inbox.server";
import { customerEvents, enrich, listRequests } from "@/server/owner/requests.server";
import { customersOnly } from "@/lib/owner/not-customers";
import {
  readWaveBooksUnnoted,
  readWaveCatalogUnnoted,
  readWaveCustomersUnnoted,
  readWaveInvoicesUnnoted,
  type WaveCustomer,
  type WaveOwed,
} from "@/server/owner/wave.server";
import type { Crm } from "@/server/owner/crm.server";
import { emailAllowed, phoneAllowed } from "@/lib/messaging/send-allowlist";
import { sendListForPreview } from "@/server/outbound/send-refusals.server";
import type { ConsentRow } from "@/lib/messaging/consent";
import { loadConsentRows } from "@/server/messaging/consent.server";
import { quoteSendingEnabled } from "@/server/owner/quote-switch.server";
import { repliesSendingEnabled } from "@/server/owner/reply-switch.server";

/** One appointment with the two things a change needs: its id is already there, plus status and contact. */
export type Appointment = OwnerRequest & { status: "new" | "confirmed" | "showed" };
export type PersonOnFile = {
  contactId: string;
  name: string;
  phone: string | null;
  email: string | null;
};
export type JobLine = {
  id: string;
  name: string;
  vehicle: string | null;
  service: string | null;
  status: string;
  scheduledStart: string | null;
  doneAt: string | null;
  invoiced: boolean;
};
export type BlockedTime = { id: string; title: string; startTime: string; endTime: string };

/**
 * Whether a send would go, looked at before he is asked. It answers yes or no
 * about one number or address and never hands the test list itself to a tool.
 */
export type SendCheck = {
  textsOn: boolean;
  quotesOn: boolean;
  /** False only when a test list is set and this number is not on it. */
  phoneClear(phone: string): boolean;
  emailClear(email: string): boolean;
};
/** What the adapter knows about where this request is running. */
export type SendSettings = {
  repliesFlag: string | undefined;
  quotesFlag: string | undefined;
  host: string | null;
};

export type AssistantReads = {
  /** The same open website jobs to price that Waiting reads. */
  inquiries(now: number): Promise<Inquiry[]>;
  /** The website tick-boxes that give permission to text. */
  consent(): Promise<ConsentRow[]>;
  /** Whether texts and quotes can go from here, and whether one destination is clear of the test list. */
  sendCheck(): Promise<SendCheck>;
  /** His customers in Wave. Throws when Wave can't be read. */
  waveCustomers(): Promise<WaveCustomer[]>;
  /** The Monday-to-Sunday week holding this date: jobs in the calendar and requests not yet confirmed. */
  week(date: string, now: number): Promise<{ jobs: OwnerRequest[]; requests: OwnerRequest[] }>;
  /** Every appointment still waiting to be confirmed, as the Requests screen lists them. */
  unconfirmed(now: number): Promise<OwnerRequest[]>;
  /** Which service and size points at which line of his price list. */
  priceMap(): Promise<MapRow[]>;
  /** Services he has put on hold. */
  holds(): Promise<ServiceHold[]>;
  /** His price list as it is in Wave right now. Throws when it can't be read: never a stand-in. */
  priceList(): Promise<Record<string, CatalogProduct>>;
  /** Customers' conversations with where each really stands, as the Inbox lists them. */
  conversations(now: number): Promise<Conversation[]>;
  /** The text messages in one conversation, oldest first. */
  thread(conversationId: string): Promise<Message[]>;
  /** Customers' appointments that start in this window, with their status. */
  appointments(fromMs: number, toMs: number): Promise<Appointment[]>;
  /** People on file whose name, number or email address matches. */
  people(name: string): Promise<PersonOnFile[]>;
  /** His estimates and recorded payments in Wave. Throws when Wave can't be read. */
  books(): Promise<WaveBooks>;
  /** His invoices in Wave, with what Wave says is still due on each. */
  invoices(): Promise<WaveOwed[]>;
  /** Jobs in this app's own records. */
  jobs(): Promise<JobLine[]>;
  /** Time blocked out in the calendar with no customer attached. */
  blocks(fromMs: number, toMs: number): Promise<BlockedTime[]>;
};

const refuse = (what: string) => async (): Promise<never> => {
  throw new Error(`A look-up cannot ${what}.`);
};

/**
 * The appointments client with every changing call taken out. The readers
 * never use them; this makes sure nothing reached through a look-up ever could.
 */
export function lookOnly(crm: Crm): Crm {
  return {
    ...crm,
    updateAppointment: refuse("change an appointment"),
    deleteEvent: refuse("delete an appointment"),
    createAppointment: refuse("book an appointment"),
    createBlock: refuse("block out time"),
  };
}

const LIVE = new Set(["new", "confirmed", "showed"]);
const iso = (v: string) => new Date(v).toISOString();

/** The live reads. `crm` is a function so a missing connection fails the one lookup, not the turn. */
export function liveReads(
  db: SupabaseClient<Database>,
  crm: () => Crm,
  settings: SendSettings,
): AssistantReads {
  return {
    inquiries: (now) => quoteInquiries(db, now),
    consent: () => loadConsentRows(),
    async sendCheck() {
      // The read-only side of the send list: it can look, and cannot send or clear anything.
      const list = sendListForPreview();
      return {
        textsOn: repliesSendingEnabled(settings.repliesFlag, settings.host),
        quotesOn: quoteSendingEnabled(settings.quotesFlag, settings.host),
        phoneClear: (phone) => !list || phoneAllowed(list, phone),
        emailClear: (email) => !list || emailAllowed(list, email),
      };
    },
    waveCustomers: () => readWaveCustomersUnnoted(),
    week: (date, now) => listCalendar(lookOnly(crm()), date, now),
    unconfirmed: (now) => listRequests(lookOnly(crm()), now),
    async priceMap() {
      const { data, error } = await db
        .from("quote_service_map")
        .select("service,size,pricing_mode,wave_product_id,label");
      if (error) throw new Error("The price map could not be read.");
      return data ?? [];
    },
    async holds() {
      const { data, error } = await db
        .from("service_holds")
        .select("name, match_words, reason, on_hold, changed_at");
      if (error) throw new Error("The list of services on hold could not be read.");
      return toHolds(data ?? []);
    },
    priceList: () => readWaveCatalogUnnoted(),
    conversations: (now) => listConversations(lookOnly(crm()), now),
    async thread(conversationId) {
      const raw = await lookOnly(crm()).listMessages(conversationId);
      return raw
        .map(normalizeMessage)
        .filter((m): m is Message => m !== null)
        .sort((a, b) => a.at.localeCompare(b.at));
    },
    async appointments(fromMs, toMs) {
      const client = lookOnly(crm());
      const events = customerEvents(await client.listEvents(fromMs, toMs)).filter(
        (e) => !e.deleted && LIVE.has(e.appointmentStatus ?? ""),
      );
      const status = new Map(
        events.map((e) => [e.id, e.appointmentStatus as Appointment["status"]]),
      );
      // Asked again once the number and address are known, as every list does.
      return customersOnly(await enrich(client, events)).map((r) => ({
        ...r,
        status: status.get(r.id) ?? "new",
      }));
    },
    async people(name) {
      const found = await lookOnly(crm()).searchContacts(name);
      return found.map((c) => ({
        contactId: c.id,
        name: c.contactName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "No name",
        phone: c.phone ?? null,
        email: c.email?.trim() || null,
      }));
    },
    books: () => readWaveBooksUnnoted(),
    invoices: () => readWaveInvoicesUnnoted(),
    async jobs() {
      const { data, error } = await db
        .from("jobs")
        .select(
          "id, customer_name, vehicle, service, status, scheduled_start, done_at, wave_invoice_id",
        )
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw new Error("The jobs could not be read.");
      return (data ?? []).map((j) => ({
        id: j.id,
        name: j.customer_name,
        vehicle: j.vehicle,
        service: j.service,
        status: j.status,
        scheduledStart: j.scheduled_start,
        doneAt: j.done_at,
        invoiced: !!j.wave_invoice_id,
      }));
    },
    async blocks(fromMs, toMs) {
      const found = await lookOnly(crm()).listBlocks(fromMs, toMs);
      return found.map((b) => ({
        id: b.id,
        title: b.title ?? "Blocked",
        startTime: iso(b.startTime),
        endTime: iso(b.endTime),
      }));
    },
  };
}
