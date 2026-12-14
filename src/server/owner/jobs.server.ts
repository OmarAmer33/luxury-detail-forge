// Jobs and their money ledger in our own records. Nothing in this file talks
// to Wave or to a customer: it reads and writes only this app's tables, after
// the caller has already been checked.
import { goLiveLineMs } from "@/lib/owner/go-live";
import {
  joinPatch,
  jobToAttach,
  mayCreateJob,
  unsavedFrom,
  type CollectionSettings,
  type Job,
  type JobStatus,
  type MoneyEvent,
  type UnsavedPayment,
} from "@/lib/owner/jobs";
import type { NoticeHealth } from "@/lib/owner/wave-events";
import type { Database } from "@/integrations/supabase/types";

type JobRow = Database["public"]["Tables"]["jobs"]["Row"];
type EventRow = Database["public"]["Tables"]["job_money_events"]["Row"];
const admin = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin;
const cap = () => AbortSignal.timeout(5000);

export const toJob = (r: JobRow): Job => ({
  id: r.id,
  createdAt: r.created_at,
  origin: r.origin as Job["origin"],
  name: r.customer_name,
  phone: r.customer_phone,
  email: r.customer_email,
  vehicle: r.vehicle,
  service: r.service,
  scheduledStart: r.scheduled_start,
  appointmentId: r.crm_appointment_id,
  estimateId: r.wave_estimate_id,
  invoiceId: r.wave_invoice_id,
  status: r.status as JobStatus,
  readyAt: r.ready_at,
  doneAt: r.done_at,
  joined:
    r.joined_at && (r.joined_link === "appointment" || r.joined_link === "estimate")
      ? { at: r.joined_at, link: r.joined_link, car: r.joined_car === "same" ? "same" : "unknown" }
      : null,
});

export const toEvent = (r: EventRow): MoneyEvent => ({
  id: r.id,
  jobId: r.job_id,
  amountCents: r.amount_cents,
  method: r.method as MoneyEvent["method"],
  takenAt: r.taken_at,
  source: r.source as MoneyEvent["source"],
  writeState: r.write_state as MoneyEvent["writeState"],
  failure: r.failure,
  waveId: r.wave_id,
  reverses: r.reverses,
});

export async function loadSettings(): Promise<CollectionSettings> {
  const db = await admin();
  const { data, error } = await db
    .from("collection_settings")
    .select("*")
    .abortSignal(cap())
    .maybeSingle();
  if (error) throw error;
  return {
    depositSmallCents: data?.deposit_small_cents ?? null,
    depositLargeCents: data?.deposit_large_cents ?? null,
    depositThresholdCents: data?.deposit_threshold_cents ?? null,
    fullAmountOverShare: data?.full_amount_over_share ?? null,
    depositPromptStatus: (data?.deposit_prompt_status as JobStatus | null) ?? null,
    balancePromptStatus: (data?.balance_prompt_status as JobStatus | null) ?? null,
    reviewUrl: data?.review_url ?? null,
    accounts: {
      cash: data?.account_cash ?? null,
      card: data?.account_card ?? null,
      transfer: data?.account_transfer ?? null,
      other: data?.account_other ?? null,
    },
    noticesExpectedSince: data?.notices_expected_since ?? null,
  };
}

/**
 * The go-live line: the start of the day (shop time) the shop started using the
 * app, or null. Unreadable counts as not started.
 */
export async function startedAtMs(): Promise<number | null> {
  const db = await admin();
  const { data, error } = await db.rpc("owner_app_started_at").abortSignal(cap());
  return error ? null : goLiveLineMs(data);
}

export async function jobRow(id: string): Promise<JobRow | null> {
  const db = await admin();
  const { data, error } = await db
    .from("jobs")
    .select("*")
    .eq("id", id)
    .abortSignal(cap())
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function jobEvents(jobId: string): Promise<MoneyEvent[]> {
  const db = await admin();
  const { data, error } = await db
    .from("job_money_events")
    .select("*")
    .eq("job_id", jobId)
    .order("taken_at", { ascending: true })
    .abortSignal(cap());
  if (error) throw error;
  return data.map(toEvent);
}

type Who = { name: string; phone: string | null; email: string | null };
type Link =
  | {
      by: "appointment";
      appointmentId: string;
      contactId: string | null;
      scheduledStart: string | null;
    }
  | { by: "estimate"; estimateId: string };

/**
 * The job for a confirmed appointment or an accepted quote: the one already
 * holding that link, else the same customer's open job that is missing it
 * (only when exactly one fits, and the join is written on the job so he can
 * check it), else a new job. Returns null when the shop has
 * not started using the app, or `at` is before it did: jobs are never
 * back-filled from history.
 */
export async function ensureJob(input: {
  link: Link;
  who: Who;
  vehicle: string | null;
  service: string | null;
  origin: Job["origin"];
  ownerId: string | null;
  at: number;
}): Promise<JobRow | null> {
  const db = await admin();
  const column = input.link.by === "appointment" ? "crm_appointment_id" : "wave_estimate_id";
  const value = input.link.by === "appointment" ? input.link.appointmentId : input.link.estimateId;
  const existing = async () => {
    const { data, error } = await db
      .from("jobs")
      .select("*")
      .eq(column, value)
      .abortSignal(cap())
      .maybeSingle();
    if (error) throw error;
    return data;
  };
  const had = await existing();
  if (had) return had;
  if (!mayCreateJob(await startedAtMs(), input.at)) return null;

  const link =
    input.link.by === "appointment"
      ? {
          crm_appointment_id: input.link.appointmentId,
          crm_contact_id: input.link.contactId,
          scheduled_start: input.link.scheduledStart,
        }
      : { wave_estimate_id: input.link.estimateId };

  const { data: open, error: openError } = await db
    .from("jobs")
    .select("*")
    .neq("status", "done")
    .is(column, null)
    .order("created_at", { ascending: false })
    .limit(200)
    .abortSignal(cap());
  if (openError) throw openError;
  const match = jobToAttach(
    open.map(toJob),
    input.who,
    input.link.by === "appointment" ? "appointmentId" : "estimateId",
    input.vehicle,
  );
  let job: JobRow | null = null;
  if (match) {
    // Joined on the customer alone: the job says so, and takes the car if it had none.
    const { data, error } = await db
      .from("jobs")
      .update({ ...link, ...joinPatch(match, input.link.by, input.vehicle, Date.now()) })
      .eq("id", match.id)
      .is(column, null)
      .select("*")
      .abortSignal(cap())
      .maybeSingle();
    if (error && error.code !== "23505") throw error;
    job = data ?? (await existing());
  }
  if (!job) {
    const { data, error } = await db
      .from("jobs")
      .insert({
        ...link,
        origin: input.origin,
        created_by: input.ownerId,
        customer_name: input.who.name,
        customer_phone: input.who.phone,
        customer_email: input.who.email,
        vehicle: input.vehicle,
        service: input.service,
      })
      .select("*")
      .abortSignal(cap())
      .maybeSingle();
    // Two taps at once: the other one made it.
    if (error && error.code !== "23505") throw error;
    job = data ?? (await existing());
  }
  if (job && input.link.by === "estimate") {
    // Money Wave reported on this quote before the job existed now belongs to it.
    await db
      .from("job_money_events")
      .update({ job_id: job.id })
      .is("job_id", null)
      .eq("wave_object_id", input.link.estimateId)
      .abortSignal(cap());
  }
  return job;
}

/**
 * Payments he took that Wave does not hold, or may not, and ones left "saving"
 * long after any save could still be running (stuckSaving): an interrupted save
 * is real money and must not be invisible. Rows still in flight are left out.
 * Reversed ones are left out.
 */
export async function listUnsaved(now = Date.now()): Promise<UnsavedPayment[]> {
  const db = await admin();
  const { data, error } = await db
    .from("job_money_events")
    .select("id,job_id,amount_cents,write_state,reverses,taken_at,jobs(customer_name)")
    .in("write_state", ["not_saved", "unsure", "saving"])
    .order("taken_at", { ascending: true })
    .limit(100)
    .abortSignal(cap());
  if (error) throw error;
  const ids = data.map((r) => r.id);
  const { data: undone } = ids.length
    ? await db.from("job_money_events").select("reverses").in("reverses", ids).abortSignal(cap())
    : { data: [] };
  const reversed = new Set((undone ?? []).map((r) => r.reverses));
  return unsavedFrom(
    data.map((r) => ({
      id: r.id,
      jobId: r.job_id,
      name: (r.jobs as { customer_name: string } | null)?.customer_name ?? "A customer",
      amountCents: r.amount_cents,
      writeState: r.write_state,
      takenAt: r.taken_at,
      reverses: r.reverses,
    })),
    reversed,
    now,
  );
}

/** What is known about Wave's payment notices. Reads nothing while they are not switched on. */
export async function noticeHealth(now = Date.now()): Promise<NoticeHealth> {
  const settings = await loadSettings();
  const off: NoticeHealth = {
    expectedSince: null,
    lastNoticeAt: null,
    refusedInARow: 0,
    lastRefusedAt: null,
    unfiled: [],
    latestWavePaymentAt: null,
  };
  if (!settings.noticesExpectedSince) return off;
  const db = await admin();
  const dayAgo = new Date(now - 86_400_000).toISOString();
  const [last, unfiled, run] = await Promise.all([
    db
      .from("wave_notices")
      .select("received_at")
      .order("received_at", { ascending: false })
      .limit(1)
      .abortSignal(cap()),
    db
      .from("wave_notices")
      .select("received_at,detail,outcome")
      .in("outcome", ["failed", "unread"])
      .gte("received_at", dayAgo)
      .order("received_at", { ascending: false })
      .limit(5)
      .abortSignal(cap()),
    db
      .from("scheduled_runs")
      .select("summary")
      .not("summary->notices->>latestWavePaymentAt", "is", null)
      .order("started_at", { ascending: false })
      .limit(1)
      .abortSignal(cap()),
  ]);
  const lastNoticeAt = last.data?.[0]?.received_at ?? null;
  const since = lastNoticeAt ?? settings.noticesExpectedSince;
  const refused = await db
    .from("wave_notice_refusals")
    .select("at")
    .gt("at", since)
    .order("at", { ascending: false })
    .limit(50)
    .abortSignal(cap());
  const summary = run.data?.[0]?.summary as { notices?: { latestWavePaymentAt?: string } } | null;
  return {
    expectedSince: settings.noticesExpectedSince,
    lastNoticeAt,
    refusedInARow: refused.data?.length ?? 0,
    lastRefusedAt: refused.data?.[0]?.at ?? null,
    unfiled: (unfiled.data ?? []).map((u) => ({
      at: u.received_at,
      what:
        u.detail ??
        (u.outcome === "unread" ? "the amount couldn't be read" : "it couldn't be filed"),
    })),
    latestWavePaymentAt: summary?.notices?.latestWavePaymentAt ?? null,
  };
}
