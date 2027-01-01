import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner, crmFromEnv } from "@/server/owner/guard.server";
import {
  confirmRequest,
  declineRequest,
  findAppointment,
  listBookedStarts,
  listRequests,
  listToday,
  rescheduleRequest,
} from "@/server/owner/requests.server";
import { clearDraftIfAllowed } from "@/server/owner/drafts.server";
import { failureOf } from "@/server/owner/appointment-check.server";
import {
  liveBookingRows,
  recordBookingStatus,
  type BookingRowStatus,
} from "@/server/owner/booking-status.server";
import { failureLine } from "./appointment-failure";
import { listCalendar } from "@/server/owner/calendar.server";
import { validCalendarDate } from "./calendar";
import { BOOKED_NOT_READ, bookedInWindow, moneyWindow } from "./money";
import { CrmError } from "@/server/owner/crm.server";
import { CrmNotConnected, dashboardToken } from "@/server/owner/crm-token.server";
import { CRM_NOT_CONNECTED_JOBS } from "./crm-link";
import type { OwnerRequest } from "./types";
import { textStateFor, type ConsentRow } from "@/lib/messaging/consent";
import {
  customerMessage,
  whenFromInstant,
  type JobLength,
  type MessageKind,
} from "@/lib/messaging/customer-messages";

const hostName = () => new URL(getRequest().url).hostname;

/** What happened to the customer's text, in terms the screen can explain. */
export type CustomerTextResult = { sent: true; body: string } | { sent: false; reason: string };

/**
 * Marks each request with whether its customer would get a text. With texting
 * switched off (every preview, and the live site until it is turned on) no
 * consent is read at all and every request says "off".
 */
async function withTextState<T extends OwnerRequest>(requests: T[]): Promise<T[]> {
  const { customerTextsEnabled } = await import("@/server/messaging/customer-sms.server");
  const enabled = customerTextsEnabled(process.env["CUSTOMER_TEXTS_ENABLED"], hostName());
  let rows: ConsentRow[] = [];
  if (enabled && requests.length) {
    const { loadConsentRows } = await import("@/server/messaging/consent.server");
    // If consent can't be read, nobody is treated as having agreed.
    rows = await loadConsentRows().catch(() => []);
  }
  // Per customer: a number the test list would hold back is never promised a text.
  const { sendListForPreview } = await import("@/server/outbound/send-refusals.server");
  const list = enabled ? sendListForPreview() : null;
  return requests.map((r) => ({ ...r, textState: textStateFor(r.phone, enabled, rows, list) }));
}

/**
 * Texts the customer about what the owner just did. Everything in the text is
 * re-read from the CRM here; nothing comes from the browser. Never throws: the
 * appointment change has already happened (or, for a decline, must not happen
 * unless this succeeds).
 */
async function textCustomer(
  ownerId: string,
  kind: Extract<MessageKind, "confirmed" | "rescheduled" | "declined">,
  id: string,
  opts: { length?: JobLength; startTime?: string } = {},
): Promise<CustomerTextResult> {
  try {
    const flag = process.env["CUSTOMER_TEXTS_ENABLED"];
    const host = hostName();
    const { customerTextsEnabled, sendCustomerText } =
      await import("@/server/messaging/customer-sms.server");
    if (!customerTextsEnabled(flag, host)) return { sent: false, reason: "disabled" };
    const found = await findAppointment(crmFromEnv(), id);
    if (!found) return { sent: false, reason: "no_contact" };
    const { request: r, contactId } = found;
    // The time just written wins over a re-read that may lag behind it.
    const startTime = opts.startTime ?? r.startTime;
    const startMs = Date.parse(startTime);
    return await sendCustomerText({
      kind,
      dedupeKey:
        kind === "declined" ? `declined:${id}` : `${kind}:${id}:${new Date(startMs).toISOString()}`,
      contactId,
      recipientName: r.name,
      recipientPhone: r.phone,
      appointmentId: id,
      body: customerMessage(kind, {
        name: r.name,
        service: r.service,
        when: whenFromInstant(startMs),
        ...(opts.length ? { length: opts.length } : {}),
      }),
      consent: "lookup",
      sentBy: ownerId,
      flag,
      host,
      token: dashboardToken(),
    });
  } catch (err) {
    console.error("[owner][customer-text] failed:", err);
    return { sent: false, reason: "failed" };
  }
}

/** The job for a request he just confirmed. False means it wasn't made; the confirm stands. */
async function jobForConfirmed(ownerId: string, id: string, startTime: string): Promise<boolean> {
  try {
    const found = await findAppointment(crmFromEnv(), id);
    if (!found) return false;
    const { ensureJob } = await import("@/server/owner/jobs.server");
    const r = found.request;
    const job = await ensureJob({
      link: {
        by: "appointment",
        appointmentId: id,
        contactId: found.contactId,
        scheduledStart: startTime,
      },
      who: { name: r.name, phone: r.phone, email: r.email ?? null },
      vehicle: r.vehicle,
      service: r.service,
      origin: "confirmed_request",
      ownerId,
      at: Date.now(),
    });
    return job !== null;
  } catch (err) {
    console.error("[owner][job] not created for confirmed request:", err);
    return false;
  }
}

/** The appointment as it stands before he changes it: who it is and the day they asked for. */
async function asItStands(id: string) {
  try {
    return (await findAppointment(crmFromEnv(), id))?.request ?? null;
  } catch {
    return null;
  }
}

/** Writes what he did onto the website booking row. Never fails what he did. */
async function noteBookingRow(
  before: OwnerRequest | null,
  status: BookingRowStatus,
  ownerId: string,
): Promise<void> {
  try {
    await recordBookingStatus(await liveBookingRows(), before, status, ownerId);
  } catch (e) {
    console.error("[owner][booking-row] status not recorded:", e);
  }
}

const choice = z.union([
  z.object({ kind: z.literal("hours"), hours: z.number().positive().max(72) }),
  z.object({ kind: z.literal("fullDay") }),
  z.object({ kind: z.literal("twoDays") }),
]);

export const ownerListRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    return withTextState(await listRequests(crmFromEnv()));
  });

export const ownerToday = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    const day = await listToday(crmFromEnv());
    return { ...day, needs: await withTextState(day.needs), today: await withTextState(day.today) };
  });

export const ownerCalendar = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ date: z.string().refine(validCalendarDate) }).parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const week = await listCalendar(crmFromEnv(), data.date);
    return {
      ...week,
      requests: await withTextState(week.requests),
      jobs: await withTextState(week.jobs),
    };
  });

/**
 * Money's job count: jobs in the diary that started inside Money's own window
 * (the last seven days, or since he started). The window is worked out here
 * from the stored start day, never taken from the browser.
 */
export const ownerBookedCount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({ context }): Promise<{ ok: true; count: number } | { ok: false; reason: string }> => {
      await assertOwner(context.supabase);
      const { startedAtMs } = await import("@/server/owner/jobs.server");
      const started = await startedAtMs();
      const now = Date.now();
      const { fromMs } = moneyWindow(started ? new Date(started).toISOString() : null, now);
      // Not started: Money says so itself and counts nothing.
      if (fromMs === null) return { ok: true, count: 0 };
      try {
        return {
          ok: true,
          count: bookedInWindow(await listBookedStarts(crmFromEnv(), fromMs, now), fromMs, now),
        };
      } catch (e) {
        const refused = e instanceof CrmError && (e.status === 401 || e.status === 403);
        console.error("[owner][money] job count not read:", e);
        return {
          ok: false,
          reason:
            e instanceof CrmNotConnected
              ? CRM_NOT_CONNECTED_JOBS
              : refused
                ? "The connection doesn't have access to your jobs in the CRM"
                : BOOKED_NOT_READ,
        };
      }
    },
  );

export const ownerConfirmRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({ id: z.string().min(1), startTime: z.string().datetime({ offset: true }), choice })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const before = await asItStands(data.id);
    let done: Awaited<ReturnType<typeof confirmRequest>>;
    try {
      done = await confirmRequest(crmFromEnv(), data);
    } catch (e) {
      // Not confirmed: no job, no text, and he is told what the calendar answered.
      console.error("[owner][confirm] not confirmed:", e);
      return { ok: false as const, failure: failureLine("confirm", failureOf(e)) };
    }
    await noteBookingRow(before, "booked", context.userId);
    // A confirmed request is a job from here on. Never allowed to fail the confirm.
    const job = await jobForConfirmed(context.userId, data.id, data.startTime);
    // The appointment is confirmed whatever happens to the text.
    const text = await textCustomer(context.userId, "confirmed", data.id, {
      length: data.choice,
      startTime: data.startTime,
    });
    return { ok: true as const, ...done, text, job };
  });

export const ownerRescheduleRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        minutes: z.number().int().min(0).max(1439),
        choice,
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const before = await asItStands(data.id);
    let done: Awaited<ReturnType<typeof rescheduleRequest>>;
    try {
      done = await rescheduleRequest(crmFromEnv(), data);
    } catch (e) {
      // Not moved: no text about a new time goes to anyone.
      console.error("[owner][move] not moved:", e);
      return { ok: false as const, failure: failureLine("move", failureOf(e)) };
    }
    await noteBookingRow(before, "booked", context.userId);
    const text = await textCustomer(context.userId, "rescheduled", data.id, {
      startTime: done.startTime,
    });
    return { ok: true as const, ...done, text };
  });

/**
 * Declining never leaves the customer in silence: he either called them
 * ("called") or sends them the decline text ("text"). With "text", the request
 * is only removed once the text has gone; if it doesn't go, nothing is deleted
 * and the request is still waiting.
 */
export const ownerDeclineRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ id: z.string().min(1), how: z.enum(["called", "text"]) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const before = await asItStands(data.id);
    let text: CustomerTextResult | null = null;
    if (data.how === "text") {
      text = await textCustomer(context.userId, "declined", data.id);
      // "already_sent": an earlier try texted them but the delete failed.
      if (!text.sent && text.reason !== "already_sent") return { ok: false as const, text };
    }
    await declineRequest(crmFromEnv(), data.id);
    await noteBookingRow(before, "closed", context.userId);
    // A started quote for this request goes too, unless it holds a price he typed.
    await clearDraftIfAllowed(context.supabase, context.userId, data.id, "declined");
    return { ok: true as const, text };
  });
