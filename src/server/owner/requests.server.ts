// Requests screen logic. Pure orchestration over the appointments client so it
// can be tested offline with a mocked fetch.
import type { ClashParty, OwnerRequest } from "@/lib/owner/types";
import { findClashes } from "@/lib/owner/clashes";
import { endTimeFor, type DurationChoice } from "@/lib/owner/durations";
import { nyInstant, nyWall } from "@/lib/owner/time";
import { customersOnly, notCustomer } from "@/lib/owner/not-customers";
import type { Crm, CrmEvent } from "./crm.server";
import { checkWritten, written } from "./appointment-check.server";

const DAY = 86_400_000;

/** "Website request — Full Detail (approx. 3 hrs) — Jane Smith" -> parts. */
export function parseTitle(title: string | undefined): {
  service: string | null;
  name: string | null;
} {
  if (!title) return { service: null, name: null };
  const parts = title.split(" — ");
  if (parts.length >= 3 && parts[0] === "Website request") {
    const service = (parts[1] ?? "").replace(/\s*\((approx\.[^)]*|duration TBD)\)\s*$/, "");
    return { service: service || null, name: parts.slice(2).join(" — ") || null };
  }
  return { service: title, name: null };
}

/**
 * Appointments that belong to customers. Left out here: the shop's own contact
 * and titles or names that can only be a test. The number and address are only
 * known once the contact is read, so every list asks customersOnly again after enrich.
 */
export function customerEvents(events: CrmEvent[]): CrmEvent[] {
  return events.filter(
    (e) => !notCustomer({ contactId: e.contactId, title: e.title, name: parseTitle(e.title).name }),
  );
}

export function isUnconfirmed(e: CrmEvent): boolean {
  return !e.deleted && e.appointmentStatus === "new";
}

export async function enrich(crm: Crm, events: CrmEvent[]): Promise<OwnerRequest[]> {
  const vehicleId = events.length ? await crm.vehicleFieldId().catch(() => null) : null;
  const contacts = await Promise.all(
    events.map((e) => (e.contactId ? crm.getContact(e.contactId).catch(() => null) : null)),
  );
  return events
    .map((e, i) => {
      const c = contacts[i] ?? null;
      const t = parseTitle(e.title);
      const contactName =
        c?.contactName || [c?.firstName, c?.lastName].filter(Boolean).join(" ") || null;
      const v = vehicleId ? c?.customFields?.find((f) => f.id === vehicleId)?.value : undefined;
      return {
        id: e.id,
        name: t.name ?? contactName ?? "Unknown customer",
        service: t.service ?? "Service not given",
        vehicle: typeof v === "string" && v ? v : null,
        phone: c?.phone ?? null,
        email: typeof c?.email === "string" && c.email.includes("@") ? c.email : null,
        startTime: new Date(e.startTime).toISOString(),
        endTime: new Date(e.endTime).toISOString(),
        createdAt: e.dateAdded ? new Date(e.dateAdded).toISOString() : null,
      };
    })
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
}

/**
 * Marks each request whose time is already taken, with the other appointment's
 * details so both can be seen. Reads only; contacts are fetched just for the
 * confirmed jobs involved in a clash.
 */
export async function withClashes(
  crm: Crm,
  events: CrmEvent[],
  requests: OwnerRequest[],
): Promise<OwnerRequest[]> {
  const clashes = findClashes(events);
  if (clashes.size === 0) return requests;
  const known = new Map(requests.map((r) => [r.id, r]));
  const missingIds = new Set([...clashes.values()].flat().filter((id) => !known.has(id)));
  const missing = events.filter((e) => missingIds.has(e.id));
  const extra = missing.length ? await enrich(crm, missing).catch(() => []) : [];
  for (const r of extra) known.set(r.id, r);
  const status = new Map(events.map((e) => [e.id, e.appointmentStatus]));
  return requests.map((r) => {
    const parties = (clashes.get(r.id) ?? [])
      .map((id): ClashParty | null => {
        const o = known.get(id);
        const ev = events.find((e) => e.id === id);
        if (!o && !ev) return null;
        return {
          id,
          name: o?.name ?? "Unknown customer",
          service: o?.service ?? "Service not given",
          vehicle: o?.vehicle ?? null,
          startTime: o?.startTime ?? new Date(ev!.startTime).toISOString(),
          endTime: o?.endTime ?? new Date(ev!.endTime).toISOString(),
          confirmed: status.get(id) !== "new",
        };
      })
      .filter((p): p is ClashParty => p !== null);
    return parties.length ? { ...r, clashesWith: parties } : r;
  });
}

/**
 * How far back Requests, Today and opening one request all look. Nobody still waiting may be on no
 * screen, and real requests have sat unanswered for over six weeks, so this
 * matches how far back the Inbox checks a request (inbox.server.ts).
 */
export const REQUESTS_BACK_DAYS = 90;
export async function listRequests(crm: Crm, now = Date.now()): Promise<OwnerRequest[]> {
  const events = await crm.listEvents(now - REQUESTS_BACK_DAYS * DAY, now + 120 * DAY);
  const needs = customersOnly(await enrich(crm, customerEvents(events).filter(isUnconfirmed)));
  return withClashes(crm, events, needs);
}

const BOOKED = new Set(["confirmed", "showed"]);

/** Today screen: everything unconfirmed, plus today's confirmed jobs (New York day). */
export async function listToday(
  crm: Crm,
  now = Date.now(),
): Promise<{ needs: OwnerRequest[]; today: OwnerRequest[]; fetchedAt: number }> {
  // The same reach as the Waiting screen's read, so both see the same
  // requests. The rule that keeps long-gone ones out of the count is
  // waiting.ts (isMissed), not this window.
  const events = await crm.listEvents(now - REQUESTS_BACK_DAYS * DAY, now + 120 * DAY);
  const today = nyWall(now).date;
  const needsEv = customerEvents(events).filter(isUnconfirmed);
  const todayEv = customerEvents(events).filter(
    (e) =>
      !e.deleted &&
      BOOKED.has(e.appointmentStatus ?? "") &&
      nyWall(Date.parse(e.startTime)).date === today,
  );
  const [needs, jobs] = (await Promise.all([enrich(crm, needsEv), enrich(crm, todayEv)])).map(
    customersOnly,
  ) as [OwnerRequest[], OwnerRequest[]];
  return { needs: await withClashes(crm, events, needs), today: jobs, fetchedAt: now };
}

/**
 * Confirmed jobs that started between two moments, for Money's job count.
 * Ids and start times only: no customer is read for a number.
 */
export async function listBookedStarts(
  crm: Crm,
  fromMs: number,
  toMs: number,
): Promise<{ id: string; startTime: string }[]> {
  const events = customerEvents(await crm.listEvents(fromMs, toMs));
  return events
    .filter((e) => !e.deleted && BOOKED.has(e.appointmentStatus ?? ""))
    .map((e) => ({ id: e.id, startTime: new Date(e.startTime).toISOString() }));
}

export async function confirmRequest(
  crm: Crm,
  input: { id: string; startTime: string; choice: DurationChoice },
): Promise<{ endTime: string }> {
  const start = Date.parse(input.startTime);
  const endTime = new Date(endTimeFor(start, input.choice)).toISOString();
  const want = {
    appointmentStatus: "confirmed",
    startTime: new Date(start).toISOString(),
    endTime,
  };
  await written(() =>
    crm.updateAppointment(input.id, {
      appointmentStatus: "confirmed",
      startTime: want.startTime,
      endTime: want.endTime,
    }),
  );
  // Confirmed only once the calendar shows exactly this.
  await checkWritten(crm, input.id, want);
  return { endTime };
}

/**
 * Moves the appointment and confirms it, with the real job length. The status
 * is always sent: a write without one is refused by the appointment write
 * module, because the appointments system would pick "confirmed" by itself.
 * This write sets off its automatic message to the customer.
 */
export async function rescheduleRequest(
  crm: Crm,
  input: { id: string; date: string; minutes: number; choice: DurationChoice },
): Promise<{ startTime: string; endTime: string }> {
  const start = nyInstant(input.date, input.minutes);
  const startTime = new Date(start).toISOString();
  const endTime = new Date(endTimeFor(start, input.choice)).toISOString();
  const want = { appointmentStatus: "confirmed", startTime, endTime };
  await written(() =>
    crm.updateAppointment(input.id, {
      appointmentStatus: "confirmed",
      startTime: want.startTime,
      endTime: want.endTime,
    }),
  );
  // Moved only once the calendar shows exactly this.
  await checkWritten(crm, input.id, want);
  return { startTime, endTime };
}

/** One appointment with its customer, re-read from the CRM (never from the browser). */
export async function findAppointment(
  crm: Crm,
  id: string,
  now = Date.now(),
): Promise<{ request: OwnerRequest; contactId: string | null } | null> {
  // As far back as the Requests list, so anything he can see there can be opened.
  const events = await crm.listEvents(now - REQUESTS_BACK_DAYS * DAY, now + 120 * DAY);
  const event = events.find((e) => e.id === id && !e.deleted);
  if (!event) return null;
  const [request] = await enrich(crm, [event]);
  return request ? { request, contactId: event.contactId ?? null } : null;
}

/** Decline deletes outright: a cancelled appointment would keep holding its slot. */
export async function declineRequest(crm: Crm, id: string): Promise<void> {
  await crm.deleteEvent(id);
}
