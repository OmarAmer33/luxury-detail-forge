// The only file in the assistant that changes anything outside its own
// records, split in two so the split can be checked:
//
// - ActWrites: reversible, reaches no customer, moves no money. A job's
//   status in this app's own records, and time blocked out with nobody
//   attached. Every call here has its opposite here.
// - CalendarWrites: a customer's appointment. Booking or moving one sets off
//   the appointments system's own automatic message to the customer (proven on
//   this account; the toNotify switch does not stop it), so the registry hands
//   this port only to a tool he has said yes to.
//
// This file sends nothing itself. tests/assistant-fence.test.ts reads this file.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { Crm } from "@/server/owner/crm.server";

export type ActWrites = {
  /** Marks a job finished. Returns the status it had, which is how it is put back. */
  finishJob(jobId: string): Promise<string>;
  reopenJob(jobId: string, toStatus: string): Promise<void>;
  /** Blocks out time with no customer attached. Returns the block's id. */
  blockTime(startIso: string, endIso: string, title: string): Promise<string>;
  /** Removes a block. Refuses anything that is not blocked time in that window. */
  unblock(id: string, startIso: string, endIso: string): Promise<void>;
};

export type CalendarWrites = {
  book(input: {
    contactId: string;
    startIso: string;
    endIso: string;
    title: string;
  }): Promise<string>;
  /** Moves an appointment and keeps the status it has. */
  move(id: string, startIso: string, endIso: string, status: string): Promise<void>;
  /** Removes the appointment outright: a cancelled one would keep holding its time. */
  cancel(id: string): Promise<void>;
};

export function liveActs(db: SupabaseClient<Database>, crm: () => Crm): ActWrites {
  return {
    async finishJob(jobId) {
      const { data, error } = await db.rpc("assistant_finish_job", { p_job: jobId });
      if (error || typeof data !== "string")
        throw new Error("The job could not be marked finished.");
      return data;
    },
    async reopenJob(jobId, toStatus) {
      const { error } = await db.rpc("assistant_reopen_job", { p_job: jobId, p_status: toStatus });
      if (error) throw new Error("The job could not be reopened.");
    },
    blockTime: (startIso, endIso, title) =>
      crm().createBlock({ startTime: startIso, endTime: endIso, title }),
    async unblock(id, startIso, endIso) {
      const client = crm();
      const blocks = await client.listBlocks(Date.parse(startIso) - 1, Date.parse(endIso) + 1);
      // Only ever blocked time: an id that is a customer's appointment is not in this list.
      if (!blocks.some((b) => b.id === id))
        throw new Error("That blocked time is no longer there.");
      await client.deleteEvent(id);
    },
  };
}

export function liveCalendar(crm: () => Crm): CalendarWrites {
  return {
    book: ({ contactId, startIso, endIso, title }) =>
      // He asked for it and said yes, so it is confirmed, chosen here on purpose.
      // The customer is then told automatically that it is confirmed.
      crm().createAppointment({
        contactId,
        startTime: startIso,
        endTime: endIso,
        title,
        appointmentStatus: "confirmed",
      }),
    move: (id, startIso, endIso, status) =>
      crm().updateAppointment(id, {
        startTime: startIso,
        endTime: endIso,
        appointmentStatus: status,
      }),
    cancel: (id) => crm().deleteEvent(id),
  };
}
