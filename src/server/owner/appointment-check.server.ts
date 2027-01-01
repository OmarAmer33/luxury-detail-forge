// After every confirm, move and new booking the appointment is read back. It
// counts as done only when the calendar shows the start, end and status that
// were chosen. Nothing here writes, and nothing is adjusted to fit: a length
// the calendar did not keep is a failure he is told about.
import { CrmError, type Crm } from "./crm.server";
import { refusalFrom, type CalendarFailure } from "@/lib/owner/appointment-failure";

export class AppointmentNotDone extends Error {
  constructor(public failure: CalendarFailure) {
    super(`Appointment not done: ${failure.kind}`);
    this.name = "AppointmentNotDone";
  }
}

/** What went wrong with a write, from whatever was thrown. */
export function failureOf(e: unknown): CalendarFailure {
  if (e instanceof AppointmentNotDone) return e.failure;
  if (e instanceof CrmError) return refusalFrom(e.status, e.body);
  const name = e instanceof Error ? e.name : "";
  // A timeout or a dropped connection: the write may or may not have landed.
  if (name === "TimeoutError" || name === "AbortError" || e instanceof TypeError)
    return { kind: "no_answer" };
  return { kind: "unknown" };
}

/** Runs one write and turns a refusal into the failure he is told. */
export async function written<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    throw new AppointmentNotDone(failureOf(e));
  }
}

/** Reads the appointment back and refuses to call it done unless it is exactly what was chosen. */
export async function checkWritten(
  crm: Pick<Crm, "readAppointment">,
  id: string,
  want: { startTime: string; endTime: string; appointmentStatus: string },
): Promise<void> {
  let seen: Awaited<ReturnType<Crm["readAppointment"]>>;
  try {
    seen = await crm.readAppointment(id);
  } catch {
    throw new AppointmentNotDone({ kind: "unchecked" });
  }
  const same =
    seen !== null &&
    !seen.deleted &&
    Date.parse(seen.startTime) === Date.parse(want.startTime) &&
    Date.parse(seen.endTime) === Date.parse(want.endTime) &&
    seen.appointmentStatus === want.appointmentStatus;
  if (!same) {
    console.error(
      `[owner][crm] appointment ${id} read back differs: wanted ${want.startTime} to ${want.endTime} ${want.appointmentStatus}, calendar shows ${seen ? `${seen.startTime} to ${seen.endTime} ${seen.appointmentStatus}${seen.deleted ? " deleted" : ""}` : "nothing"}`,
    );
    throw new AppointmentNotDone({ kind: "differs" });
  }
}
