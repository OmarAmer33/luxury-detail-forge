// What the owner can do to a job. Every function here runs only for a
// signed-in owner, on his tap. This is the ONE file allowed to import the Wave
// write module, and it reaches it only from Take payment, Retry and Undo.
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner, crmFromEnv } from "@/server/owner/guard.server";
import { dashboardToken } from "@/server/owner/crm-token.server";
import { findAppointment } from "@/server/owner/requests.server";
import {
  ensureJob,
  jobEvents,
  jobRow,
  listUnsaved,
  loadSettings,
  noticeHealth,
  startedAtMs,
  toEvent,
  toJob,
} from "@/server/owner/jobs.server";
import { waveWritesEnabled } from "@/server/owner/wave-write-switch.server";
import { lastTen, textStateFor, type ConsentRow, type TextState } from "@/lib/messaging/consent";
import { readyMessage, reviewMessage } from "@/lib/messaging/customer-messages";
import {
  JOB_STATUSES,
  PAY_METHODS,
  REVIEW_REPEAT_DAYS,
  WRITES_OFF,
  jobTextKey,
  mayMoveTo,
  mayTextAboutJob,
  reversalOf,
  wasUndone,
  type Job,
  type JobTextKind,
  type MoneyEvent,
  type PayMethod,
} from "./jobs";
import { waveCents } from "./wave-map";

const hostName = () => new URL(getRequest().url).hostname;
const admin = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin;

export type JobTextResult = { sent: true; body: string } | { sent: false; reason: string };
export type JobTotal = { cents: number | null; note: string | null };

/** The job's total, read from its Wave invoice, else its Wave quote. Never guessed. */
async function readTotal(job: Job): Promise<JobTotal> {
  const id = job.invoiceId ?? job.estimateId;
  if (!id) return { cents: null, note: "This job has no Wave quote, so the total isn't known." };
  try {
    const { waveRead, WAVE_BUSINESS_ID } = await import("@/server/owner/wave.server");
    const field = job.invoiceId ? "invoice" : "estimate";
    const d = await waveRead<{
      business: Record<string, { total: { value: string } } | null> | null;
    }>(`query($b:ID!,$id:ID!){ business(id:$b){ ${field}(id:$id){ total{ value } } } }`, {
      b: WAVE_BUSINESS_ID,
      id,
    });
    const cents = waveCents(d.business?.[field]?.total.value);
    return cents === null
      ? { cents: null, note: "Wave didn't give a total for this job." }
      : { cents, note: null };
  } catch {
    return { cents: null, note: "Couldn't read the total from Wave just now." };
  }
}

async function textState(phone: string | null): Promise<{ on: boolean; state: TextState }> {
  const { customerTextsEnabled } = await import("@/server/messaging/texts-switch.server");
  const on = customerTextsEnabled(process.env["CUSTOMER_TEXTS_ENABLED"], hostName());
  let rows: ConsentRow[] = [];
  if (on) {
    const { loadConsentRows } = await import("@/server/messaging/consent.server");
    rows = await loadConsentRows().catch(() => []);
  }
  return { on, state: textStateFor(phone, on, rows) };
}

export const ownerJob = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const row = await jobRow(data.id);
    if (!row) return null;
    const job = toJob(row);
    const db = await admin();
    const [events, settings, total, texts, photos, notices] = await Promise.all([
      jobEvents(job.id),
      loadSettings(),
      readTotal(job),
      textState(job.phone),
      db
        .from("job_photos")
        .select("id,kind,path,created_at")
        .eq("job_id", job.id)
        .order("created_at"),
      db
        .from("wave_notices")
        .select("event_id,received_at")
        .eq("job_id", job.id)
        .eq("outcome", "unread")
        .order("received_at", { ascending: false })
        .limit(5),
    ]);
    return {
      job,
      events,
      settings,
      total,
      writesOn: waveWritesEnabled(process.env["WAVE_WRITES_ENABLED"], hostName()),
      texts: { ...texts, reviewLink: !!settings.reviewUrl },
      photos: (photos.data ?? []).map((p) => ({
        id: p.id,
        kind: p.kind as "before" | "after",
        path: p.path,
        at: p.created_at,
      })),
      /** Payment notices from Wave on this job whose amount couldn't be read. */
      unreadNotices: (notices.data ?? []).map((n) => n.received_at),
      fetchedAt: Date.now(),
    };
  });

/** Opens the job for one of today's appointments, making it on first open. */
export const ownerJobForAppointment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ appointmentId: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const db = await admin();
    const { data: had } = await db
      .from("jobs")
      .select("id")
      .eq("crm_appointment_id", data.appointmentId)
      .maybeSingle();
    if (had) return { jobId: had.id };
    const found = await findAppointment(crmFromEnv(), data.appointmentId);
    if (!found) return { jobId: null, reason: "That appointment is no longer in the CRM." };
    const r = found.request;
    const job = await ensureJob({
      link: {
        by: "appointment",
        appointmentId: r.id,
        contactId: found.contactId,
        scheduledStart: r.startTime,
      },
      who: { name: r.name, phone: r.phone, email: r.email ?? null },
      vehicle: r.vehicle,
      service: r.service,
      origin: "opened_job",
      ownerId: context.userId,
      // An appointment from before he started using the app is history, not a job.
      at: Date.parse(r.startTime),
    });
    return job
      ? { jobId: job.id }
      : { jobId: null, reason: "This appointment is from before you started using this app." };
  });

/** For Today: payments not saved to Wave, and whether Wave's notices are arriving. */
export const ownerJobsAttention = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    const [unsaved, notices] = await Promise.all([listUnsaved(), noticeHealth()]);
    return { unsaved, notices };
  });

type Saved = { event: MoneyEvent };

/** Sends one recorded payment to Wave and writes down exactly what happened. */
async function pushPayment(ownerId: string, eventId: string): Promise<Saved> {
  const db = await admin();
  const { data: row, error } = await db
    .from("job_money_events")
    .select("*")
    .eq("id", eventId)
    .maybeSingle();
  if (error || !row || !row.job_id) throw new Error("Payment not found");
  const setState = async (patch: {
    write_state: string;
    failure: string | null;
    wave_id?: string;
  }) => {
    let res = await db
      .from("job_money_events")
      .update(patch)
      .eq("id", eventId)
      .select("*")
      .maybeSingle();
    // Wave's notice may already have put the id on this row; keep the state.
    if (res.error && patch.wave_id) {
      const { wave_id: _dropped, ...rest } = patch;
      res = await db
        .from("job_money_events")
        .update(rest)
        .eq("id", eventId)
        .select("*")
        .maybeSingle();
    }
    if (res.error || !res.data) throw new Error("Couldn't record what happened to the payment");
    return { event: toEvent(res.data) };
  };
  if (row.write_state === "saved" || row.source !== "app" || row.reverses)
    return { event: toEvent(row) };
  // A payment he took back must never be sent on. If that can't be read,
  // nothing is sent: an unreadable answer is not "it wasn't undone".
  const undoneRead = await db
    .from("job_money_events")
    .select("id")
    .eq("reverses", eventId)
    .maybeSingle();
  if (wasUndone(undoneRead)) return { event: toEvent(row) };

  const env = { flag: process.env["WAVE_WRITES_ENABLED"], host: hostName() };
  if (!waveWritesEnabled(env.flag, env.host))
    return setState({ write_state: "not_saved", failure: WRITES_OFF });
  const job = await jobRow(row.job_id);
  if (!job) throw new Error("Job not found");
  const { ensureJobInvoice, saveJobPayment } = await import("@/server/owner/wave-write.server");

  let invoiceId = job.wave_invoice_id;
  if (!invoiceId) {
    if (!job.wave_estimate_id)
      return setState({
        write_state: "not_saved",
        failure: "This job has no Wave quote or invoice to put the payment on.",
      });
    const made = await ensureJobInvoice(env, {
      ownerId,
      jobId: job.id,
      estimateId: job.wave_estimate_id,
    });
    if (made.state === "off") return setState({ write_state: "not_saved", failure: WRITES_OFF });
    if (made.state !== "saved")
      return setState({ write_state: made.state, failure: `Making the invoice: ${made.reason}` });
    invoiceId = made.waveId;
    await db
      .from("jobs")
      .update({ wave_invoice_id: invoiceId })
      .eq("id", job.id)
      .is("wave_invoice_id", null);
  }
  const settings = await loadSettings();
  const out = await saveJobPayment(env, {
    ownerId,
    jobId: job.id,
    eventId,
    invoiceId,
    amountCents: row.amount_cents,
    method: row.method as PayMethod,
    takenAt: row.taken_at,
    accountId: settings.accounts[row.method as PayMethod] ?? null,
  });
  if (out.state === "off") return setState({ write_state: "not_saved", failure: WRITES_OFF });
  if (out.state === "saved")
    return setState({ write_state: "saved", failure: null, wave_id: out.waveId });
  return setState({ write_state: out.state, failure: out.reason });
}

export const ownerTakePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        jobId: z.string().uuid(),
        /** Made on the phone, so a double tap or a resend is the same payment. */
        eventId: z.string().uuid(),
        amountCents: z.number().int().positive().max(10_000_000),
        method: z.enum(PAY_METHODS),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const db = await admin();
    if (!(await jobRow(data.jobId))) throw new Error("Job not found");
    // The record comes first. Whatever happens to Wave, the payment is not lost.
    const { error } = await db.from("job_money_events").insert({
      id: data.eventId,
      job_id: data.jobId,
      amount_cents: data.amountCents,
      method: data.method,
      taken_at: new Date().toISOString(),
      recorded_by: context.userId,
      source: "app",
      event_key: `app:${data.eventId}`,
      write_state: "saving",
    });
    if (error && error.code !== "23505") throw new Error("Couldn't record the payment");
    return pushPayment(context.userId, data.eventId);
  });

export const ownerRetryPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ eventId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    return pushPayment(context.userId, data.eventId);
  });

/** Entered wrong: a second, reversing event. The first row is never touched. */
export const ownerReversePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ eventId: z.string().uuid(), reversalId: z.string().uuid() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const db = await admin();
    const { data: row } = await db
      .from("job_money_events")
      .select("*")
      .eq("id", data.eventId)
      .maybeSingle();
    if (!row?.job_id) throw new Error("Payment not found");
    const events = await jobEvents(row.job_id);
    const original = toEvent(row);
    const reversal = reversalOf(original, events);
    const already = events.find((e) => e.reverses === original.id);
    if (!reversal && !already)
      return { ok: false as const, reason: "This payment can't be undone here." };
    if (original.writeState === "unsure" || original.writeState === "saving")
      return {
        ok: false as const,
        reason: "The app doesn't yet know whether this one saved to Wave. Check again first.",
      };
    const id = already?.id ?? data.reversalId;
    if (!already && reversal) {
      const inWave = original.writeState === "saved" && !!original.waveId;
      const { error } = await db.from("job_money_events").insert({
        id,
        job_id: row.job_id,
        amount_cents: reversal.amountCents,
        method: reversal.method,
        taken_at: new Date().toISOString(),
        recorded_by: context.userId,
        source: "app",
        event_key: `reversal:${original.id}`,
        reverses: original.id,
        // Nothing reached Wave, so there is nothing to take back out of it.
        write_state: inWave ? "saving" : "saved",
      });
      if (error && error.code !== "23505") throw new Error("Couldn't record the correction");
    }
    if (original.writeState === "saved" && original.waveId) {
      const env = { flag: process.env["WAVE_WRITES_ENABLED"], host: hostName() };
      const { removeJobPayment } = await import("@/server/owner/wave-write.server");
      const out = await removeJobPayment(env, {
        ownerId: context.userId,
        jobId: row.job_id,
        reversalId: id,
        wavePaymentId: original.waveId,
      });
      const patch =
        out.state === "saved"
          ? { write_state: "saved", failure: null }
          : out.state === "off"
            ? { write_state: "not_saved", failure: WRITES_OFF }
            : { write_state: out.state, failure: out.reason };
      await db.from("job_money_events").update(patch).eq("id", id);
    }
    return { ok: true as const };
  });

/** One text about a job, through the single customer-text path. Never throws. */
async function textAboutJob(
  ownerId: string,
  kind: JobTextKind,
  job: Job,
  contactId: string | null,
): Promise<JobTextResult> {
  try {
    const flag = process.env["CUSTOMER_TEXTS_ENABLED"];
    const host = hostName();
    const { customerTextsEnabled } = await import("@/server/messaging/texts-switch.server");
    if (!customerTextsEnabled(flag, host)) return { sent: false, reason: "disabled" };
    // Nothing is ever sent about a job finished before he started using the app.
    if (!mayTextAboutJob(kind, job, await startedAtMs()))
      return { sent: false, reason: "before_start" };
    let body: string;
    if (kind === "ready") body = readyMessage({ name: job.name, vehicle: job.vehicle });
    else {
      const { reviewUrl } = await loadSettings();
      if (!reviewUrl) return { sent: false, reason: "no_review_link" };
      const digits = lastTen(job.phone);
      const db = await admin();
      const since = new Date(Date.now() - REVIEW_REPEAT_DAYS * 86_400_000).toISOString();
      const { data: asked, error } = await db
        .from("customer_messages")
        .select("recipient_phone")
        .eq("kind", "review")
        .gte("created_at", since)
        .limit(1000);
      // If earlier requests can't be read, don't risk asking the same person twice.
      if (error) return { sent: false, reason: "failed" };
      if (asked.some((m) => lastTen(m.recipient_phone) === digits))
        return { sent: false, reason: "asked_recently" };
      body = reviewMessage({ name: job.name, vehicle: job.vehicle, url: reviewUrl });
    }
    const { sendCustomerText } = await import("@/server/messaging/customer-sms.server");
    return await sendCustomerText({
      kind,
      dedupeKey: jobTextKey(kind, job.id),
      contactId,
      recipientName: job.name,
      recipientPhone: job.phone,
      appointmentId: job.appointmentId,
      body,
      consent: "lookup",
      sentBy: ownerId,
      flag,
      host,
      token: dashboardToken(),
    });
  } catch (err) {
    console.error("[owner][job-text] failed:", err);
    return { sent: false, reason: "failed" };
  }
}

export const ownerSetJobStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ jobId: z.string().uuid(), status: z.enum(JOB_STATUSES) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const row = await jobRow(data.jobId);
    if (!row) throw new Error("Job not found");
    const from = toJob(row).status;
    if (data.status === "booked" || !mayMoveTo(from, data.status))
      return { ok: false as const, status: from, text: null };
    const db = await admin();
    const at = new Date().toISOString();
    // The move happens once: a second tap finds the status already changed.
    const { data: moved, error } = await db
      .from("jobs")
      .update({
        status: data.status,
        ...(data.status === "in_bay" ? { in_bay_at: at } : {}),
        ...(data.status === "drying" ? { drying_at: at } : {}),
        ...(data.status === "ready" ? { ready_at: at } : {}),
        ...(data.status === "done" ? { done_at: at } : {}),
      })
      .eq("id", data.jobId)
      .eq("status", from)
      .select("*")
      .maybeSingle();
    if (error) throw new Error("Couldn't save the job's status");
    if (!moved) return { ok: false as const, status: from, text: null };
    const job = toJob(moved);
    const kind: JobTextKind | null =
      data.status === "ready" ? "ready" : data.status === "done" ? "review" : null;
    const text = kind ? await textAboutJob(context.userId, kind, job, moved.crm_contact_id) : null;
    return { ok: true as const, status: job.status, text };
  });

export const ownerAddJobPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        jobId: z.string().uuid(),
        kind: z.enum(["before", "after"]),
        path: z
          .string()
          .min(40)
          .max(200)
          .regex(/^[0-9a-f-]{36}\/(before|after)-[0-9a-f-]{36}\.(jpg|jpeg|png|webp|heic)$/i),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    if (!data.path.startsWith(`${data.jobId}/${data.kind}-`))
      throw new Error("Photo doesn't belong to this job");
    if (!(await jobRow(data.jobId))) throw new Error("Job not found");
    const db = await admin();
    const { error } = await db
      .from("job_photos")
      .insert({ job_id: data.jobId, kind: data.kind, path: data.path, created_by: context.userId });
    if (error && error.code !== "23505") throw new Error("Couldn't save the photo");
    return { ok: true as const };
  });
