// Owner-app appointments client. Written fresh for the owner app; it must never
// import or call the public booking endpoint or its helpers.
const BASE = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";
export const LOCATION_ID = "JSUxqKsmjxVTSBVYfxDc";
export const CALENDAR_ID = "kvdrEOu2P9nDoZIiMR7j";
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
    async updateAppointment(
      id: string,
      patch: { startTime?: string; endTime?: string; appointmentStatus?: string },
    ): Promise<void> {
      await call("PUT", `/calendars/events/appointments/${encodeURIComponent(id)}`, {
        ...patch,
        toNotify: false,
      });
    },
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
      await call("DELETE", `/calendars/events/${encodeURIComponent(id)}`, {});
    },
  };
}

export type Crm = ReturnType<typeof createCrm>;
