// The one place the owner app writes a customer's appointment: create, update
// (which is also how one is moved) and remove. Nothing else may name the
// appointment write address; tests/appointment-write-fence.test.ts scans for it.
//
// Two things were established on this account on 15 December, from a test
// contact's own message history, and the rules here follow from them:
//
// 1. A write that leaves appointmentStatus out is treated as "confirmed". The
//    customer is then emailed that their appointment is confirmed when nobody
//    confirmed anything. So no body leaves this file without a status the
//    caller chose; a missing or unknown one is refused before any request.
// 2. toNotify false does NOT stop the automatic messages. It was sent as false
//    on writes that each produced a customer email three to eight seconds
//    later. It is still sent because it does no harm, and it must never be
//    read as protection. Every create and update here reaches the customer.
//
// Whether removing an appointment also sets off a message has not been
// established either way. A removal has no body, so there is no status to set.

export const APPOINTMENT_STATUSES = [
  "new",
  "confirmed",
  "cancelled",
  "showed",
  "noshow",
  "invalid",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Thrown before any request is made: the write was never issued. */
export class AppointmentWriteRefused extends Error {
  constructor(why: string) {
    super(`Appointment write refused: ${why}`);
    this.name = "AppointmentWriteRefused";
  }
}

export type AppointmentSend = (
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body: Record<string, unknown>,
) => Promise<unknown>;

function chosenStatus(value: unknown): AppointmentStatus {
  if (value === undefined || value === null || value === "")
    throw new AppointmentWriteRefused(
      "no appointmentStatus was given, and the appointments system would treat that as confirmed and tell the customer so",
    );
  const known = APPOINTMENT_STATUSES.find((s) => s === value);
  if (!known) throw new AppointmentWriteRefused("the appointmentStatus given is not a known one");
  return known;
}

/** The only place an appointment body is put together. Refuses one with no chosen status. */
export function appointmentBody(fields: Record<string, unknown>): Record<string, unknown> {
  const appointmentStatus = chosenStatus(fields["appointmentStatus"]);
  const body: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) body[k] = v;
  // toNotify: harmless, and proven on this account not to stop customer messages.
  return { ...body, appointmentStatus, toNotify: false };
}

/**
 * Sent on every create and update. Proven on this account on 1 Jan 2027 with
 * test appointments: the calendar lists one length (30 minutes), and without
 * this it refuses any other with "Selected slot duration is not a valid
 * duration option for this calendar". With it, 3.5 hours, to closing, to the
 * next day's closing, a move and 72 hours were all kept exactly as sent. A
 * create with it also needs the team member named, or the calendar answers
 * 422 "assignedUserId is required on a team calendar". An update needs the
 * team member too; the appointment's existing assignee is kept, with the
 * calendar's team member as the fallback. The times go as chosen: nothing
 * here shortens, rounds or pads a job to fit.
 */
const AS_CHOSEN = { ignoreFreeSlotValidation: true, ignoreDateRange: true } as const;

export type AppointmentSeen = {
  startTime: string;
  endTime: string;
  appointmentStatus: string;
  /** Who the calendar has doing the job, so an update does not reassign it. */
  assignedUserId: string | null;
  deleted: boolean;
};

export function appointmentWrites(
  send: AppointmentSend,
  ids: { locationId: string; calendarId: string; assignedUserId: string },
) {
  /** One appointment as the calendar holds it now. A read: it changes nothing and messages nobody. */
  async function read(id: string): Promise<AppointmentSeen | null> {
    const r = (await send(
      "GET",
      `/calendars/events/appointments/${encodeURIComponent(id)}`,
      {},
    )) as {
      appointment?: Record<string, unknown>;
    } & Record<string, unknown>;
    const a = r.appointment ?? r;
    if (typeof a["startTime"] !== "string" || typeof a["endTime"] !== "string") return null;
    return {
      startTime: a["startTime"],
      endTime: a["endTime"],
      appointmentStatus: typeof a["appointmentStatus"] === "string" ? a["appointmentStatus"] : "",
      assignedUserId: typeof a["assignedUserId"] === "string" ? a["assignedUserId"] : null,
      deleted: a["deleted"] === true,
    };
  }

  return {
    read,
    /** A new appointment. The customer is messaged automatically. */
    create(input: {
      contactId: string;
      startTime: string;
      endTime: string;
      title: string;
      appointmentStatus: string;
    }): Promise<unknown> {
      const body = appointmentBody({
        locationId: ids.locationId,
        calendarId: ids.calendarId,
        assignedUserId: ids.assignedUserId,
        ...input,
        ...AS_CHOSEN,
      });
      return send("POST", "/calendars/events/appointments", body);
    },
    /** Changes an appointment, a move included. The customer is messaged automatically. */
    async update(
      id: string,
      patch: { startTime?: string; endTime?: string; appointmentStatus: string },
    ): Promise<unknown> {
      // Build first so a missing status is refused before even the read. The
      // assignee is then replaced with the one already on the appointment.
      const body = appointmentBody({
        ...patch,
        assignedUserId: ids.assignedUserId,
        ...AS_CHOSEN,
      });
      const current = await read(id);
      body["assignedUserId"] = current?.assignedUserId || ids.assignedUserId;
      return send("PUT", `/calendars/events/appointments/${encodeURIComponent(id)}`, body);
    },
    /** Removes a calendar entry outright. No body, so no status to set. */
    remove(id: string): Promise<unknown> {
      return send("DELETE", `/calendars/events/${encodeURIComponent(id)}`, {});
    },
  };
}
