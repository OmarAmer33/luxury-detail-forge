// Owner-app appointments client. Written fresh for the owner app; it must never
// import or call the public booking endpoint or its helpers.
import { appointmentWrites } from "./appointment-writes.server";

const BASE = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";
export const LOCATION_ID = "JSUxqKsmjxVTSBVYfxDc";
export const CALENDAR_ID = "kvdrEOu2P9nDoZIiMR7j";
/** The one team member on that calendar. A new appointment must name them. */
export const ASSIGNED_USER_ID = "G6ttznE3iWPWGtSzIDID";
const CALL_TIMEOUT_MS = 8000;
export const CONVERSATIONS_VERSION = "2021-04-15";

export class CrmError extends Error {
  constructor(
    public status: number,
    public body: string,
  ) {
    super(`Appointments service error ${status}`);
  }
}

export type CrmEvent = {
  id: string;
  title?: string;
  appointmentStatus?: string;
  contactId?: string;
  startTime: string;
  endTime: string;
  dateAdded?: string;
  deleted?: boolean;
};

export type CrmBlock = {
  id: string;
  title?: string;
  startTime: string;
  endTime: string;
  contactId?: string;
};

export type CrmContact = {
  firstName?: string;
  lastName?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  customFields?: { id: string; value?: unknown }[];
};

export function createCrm(token: string) {
  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    version: string = VERSION,
  ): Promise<T> {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Version: version,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`[owner][crm] ${method} ${path} -> ${res.status}: ${text}`);
      throw new CrmError(res.status, text);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  // Every appointment write goes out through appointment-writes.server.ts.
  const writes = appointmentWrites(
    (method, path, body) => call(method, path, method === "GET" ? undefined : body),
    { locationId: LOCATION_ID, calendarId: CALENDAR_ID, assignedUserId: ASSIGNED_USER_ID },
  );

  return {
    async listEvents(fromMs: number, toMs: number): Promise<CrmEvent[]> {
      const q = new URLSearchParams({
        locationId: LOCATION_ID,
        calendarId: CALENDAR_ID,
        startTime: String(fromMs),
        endTime: String(toMs),
      });
      const r = await call<{ events?: CrmEvent[] }>("GET", `/calendars/events?${q}`);
      return r.events ?? [];
    },
    async getContact(id: string): Promise<CrmContact | null> {
      const r = await call<{ contact?: CrmContact }>("GET", `/contacts/${encodeURIComponent(id)}`);
      return r.contact ?? null;
    },
    async vehicleFieldId(): Promise<string | null> {
      const r = await call<{ customFields?: { id: string; fieldKey?: string }[] }>(
        "GET",
        `/locations/${LOCATION_ID}/customFields`,
      );
      return r.customFields?.find((f) => f.fieldKey === "contact.vehicle")?.id ?? null;
    },
    /**
     * Changes an appointment. The status is required: left out, the
     * appointments system picks "confirmed" and tells the customer so. Any
     * change here sets off its automatic message to the customer.
     */
    async updateAppointment(
      id: string,
      patch: { startTime?: string; endTime?: string; appointmentStatus: string },
    ): Promise<void> {
      await writes.update(id, patch);
    },
    /** The appointment as the calendar holds it now, to check a write against. Reads only. */
    readAppointment: (id: string) => writes.read(id),
    // Conversations: reads only. Replies go through inbox-send.server.ts alone.
    async searchConversations(limit = 40): Promise<unknown[]> {
      const q = new URLSearchParams({
        locationId: LOCATION_ID,
        limit: String(limit),
        sort: "desc",
        sortBy: "last_message_date",
      });
      const r = await call<{ conversations?: unknown[] }>(
        "GET",
        `/conversations/search?${q}`,
        undefined,
        CONVERSATIONS_VERSION,
      );
      return r.conversations ?? [];
    },
    async listMessages(conversationId: string): Promise<unknown[]> {
      const r = await call<{ messages?: { messages?: unknown[] } }>(
        "GET",
        `/conversations/${encodeURIComponent(conversationId)}/messages?limit=50`,
        undefined,
        CONVERSATIONS_VERSION,
      );
      return r.messages?.messages ?? [];
    },
    async deleteEvent(id: string): Promise<void> {
      await writes.remove(id);
    },
    /** People on file whose name, phone or email matches. Reads only. */
    async searchContacts(query: string): Promise<(CrmContact & { id: string })[]> {
      const q = new URLSearchParams({ locationId: LOCATION_ID, query, limit: "10" });
      const r = await call<{ contacts?: (CrmContact & { id: string })[] }>(
        "GET",
        `/contacts/?${q}`,
      );
      return r.contacts ?? [];
    },
    /** Time blocked out with no customer attached. Reads only. */
    async listBlocks(fromMs: number, toMs: number): Promise<CrmBlock[]> {
      const q = new URLSearchParams({
        locationId: LOCATION_ID,
        calendarId: CALENDAR_ID,
        startTime: String(fromMs),
        endTime: String(toMs),
      });
      const r = await call<{ events?: CrmBlock[] }>("GET", `/calendars/blocked-slots?${q}`);
      return (r.events ?? []).filter((b) => !b.contactId);
    },
    /**
     * Blocks out time. This is the blocked-time address, not the appointment
     * one: no appointment is made and no customer is attached to it.
     */
    async createBlock(input: {
      startTime: string;
      endTime: string;
      title: string;
    }): Promise<string> {
      const r = await call<{ id?: string }>("POST", "/calendars/events/block-slots", {
        locationId: LOCATION_ID,
        calendarId: CALENDAR_ID,
        ...input,
      });
      if (!r.id) throw new CrmError(502, "no id returned for the blocked time");
      return r.id;
    },
    /**
     * A new appointment for someone already on file, straight into the
     * calendar. The caller chooses the status. The customer is messaged
     * automatically when it is made. The website's own booking path is
     * separate and is not this.
     */
    async createAppointment(input: {
      contactId: string;
      startTime: string;
      endTime: string;
      title: string;
      appointmentStatus: string;
    }): Promise<string> {
      const r = (await writes.create(input)) as { id?: string };
      if (!r.id) throw new CrmError(502, "no id returned for the appointment");
      return r.id;
    },
  };
}

export type Crm = ReturnType<typeof createCrm>;
