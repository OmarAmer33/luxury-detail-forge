// Receives Wave's payment notices. It only ever reads Wave and writes to this
// app's own records: it cannot change Wave and cannot message anyone, and it
// must never import the Wave write module or any send module.
//
// A notice is checked (signature over the raw body, no older than five
// minutes), kept exactly once by its event id, then filed. A duplicate does
// nothing. An unknown type is kept and ignored, never an error. Once a notice
// is kept the answer to Wave is always 200, even if filing it fails: a failed
// filing shows on Today instead of making Wave retry and, after ten, give up.
import { lastTen } from "@/lib/messaging/consent";
import {
  WAVE_BUSINESS_UUID,
  placePayment,
  readNotice,
  signatureProblem,
  type LedgerRowLite,
  type WaveNotice,
} from "@/lib/owner/wave-events";

export type Filed = {
  outcome: "filed" | "noted" | "ignored" | "unread" | "failed";
  detail?: string;
  jobId?: string | null;
};

export type NoticeStore = {
  refuse(reason: string): Promise<void>;
  keep(row: {
    event_id: string;
    event_type: string;
    payload: unknown;
    wave_object_id: string | null;
  }): Promise<"kept" | "duplicate" | "error">;
  finish(eventId: string, filed: Filed): Promise<void>;
  /** The job holding this invoice or estimate, if any. */
  jobFor(n: WaveNotice): Promise<string | null>;
  /** The job's money events, plus any event already holding this Wave payment id. */
  ledger(jobId: string | null, wavePaymentId: string): Promise<LedgerRowLite[]>;
  /** The notice is the app's own payment landing: note Wave's id on it. */
  attach(eventId: string, wavePaymentId: string): Promise<void>;
  /** New money Wave recorded itself. "exists" when that payment is already there. */
  insert(row: {
    job_id: string | null;
    amount_cents: number;
    taken_at: string;
    wave_id: string;
    wave_object_id: string | null;
  }): Promise<"inserted" | "exists">;
  /** An accepted quote becomes a job, or joins the customer's open one. Null: before go-live. */
  acceptedQuote(estimateId: string, now: number): Promise<string | null>;
};

export type NoticeResult = { status: number; body: Record<string, unknown> };

async function file(n: WaveNotice, store: NoticeStore, now: number): Promise<Filed> {
  if (!n.known) return { outcome: "ignored", detail: "a kind of notice this app doesn't use" };
  if (n.type === "estimate.accepted") {
    if (!n.estimateId)
      return { outcome: "unread", detail: "it didn't say which quote was accepted" };
    const jobId = await store.acceptedQuote(n.estimateId, now);
    return jobId
      ? { outcome: "filed", jobId }
      : { outcome: "noted", detail: "accepted before the shop started using the app" };
  }
  if (!n.money) return { outcome: "noted" };
  const jobId = n.invoiceId || n.estimateId ? await store.jobFor(n) : null;
  // A number is only taken from a notice that names the payment and its amount.
  if (!n.payment) return { outcome: "unread", detail: "the amount couldn't be read", jobId };
  const where = placePayment(await store.ledger(jobId, n.payment.id), n.payment, now);
  if (where.action === "skip") return { outcome: "filed", detail: "already on the job", jobId };
  if (where.action === "attach") {
    await store.attach(where.eventId, n.payment.id);
    return { outcome: "filed", detail: "matched a payment taken in the app", jobId };
  }
  const at = n.payment.at && Number.isFinite(Date.parse(n.payment.at)) ? n.payment.at : null;
  await store.insert({
    job_id: jobId,
    amount_cents: n.payment.amountCents,
    taken_at: new Date(at ? Date.parse(at) : now).toISOString(),
    wave_id: n.payment.id,
    wave_object_id: n.invoiceId ?? n.estimateId,
  });
  return { outcome: "filed", jobId, ...(jobId ? {} : { detail: "money with no job behind it" }) };
}

export async function receiveNotice(
  input: { rawBody: string; signature: string | null; secret: string | undefined },
  store?: NoticeStore,
  now = Date.now(),
): Promise<NoticeResult> {
  // Not set up: refuse everything, keep nothing.
  if (!input.secret || input.secret.length < 16)
    return { status: 503, body: { error: "Not set up" } };
  const db = store ?? (await defaultStore());
  const problem = await signatureProblem(input.secret, input.signature, input.rawBody, now);
  if (problem) {
    await db.refuse(problem).catch(() => undefined);
    return { status: 401, body: { error: "Not accepted" } };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    parsed = null;
  }
  const n = readNotice(parsed);
  if (!n) {
    await db.refuse("unreadable").catch(() => undefined);
    return { status: 400, body: { error: "Not a notice" } };
  }
  // Another business's notice is none of ours: answered, never kept.
  if (n.businessId.toLowerCase() !== WAVE_BUSINESS_UUID)
    return { status: 200, body: { ok: true, kept: false } };
  const kept = await db.keep({
    event_id: n.eventId,
    event_type: n.type,
    payload: parsed,
    wave_object_id: n.invoiceId ?? n.estimateId,
  });
  if (kept === "error") return { status: 500, body: { error: "Could not keep it" } };
  if (kept === "duplicate") return { status: 200, body: { ok: true, duplicate: true } };
  let filed: Filed;
  try {
    filed = await file(n, db, now);
  } catch (err) {
    console.error("[wave-notice][filing-failed]", n.eventId, err);
    filed = { outcome: "failed", detail: "it couldn't be filed" };
  }
  await db
    .finish(n.eventId, filed)
    .catch((err) => console.error("[wave-notice][finish-failed]", err));
  return { status: 200, body: { ok: true, outcome: filed.outcome } };
}

async function defaultStore(): Promise<NoticeStore> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const cap = () => AbortSignal.timeout(5000);
  return {
    async refuse(reason) {
      await db.from("wave_notice_refusals").insert({ reason }).abortSignal(cap());
    },
    async keep(row) {
      const { error } = await db
        .from("wave_notices")
        .insert({ ...row, payload: row.payload as never, outcome: "received" })
        .abortSignal(cap());
      if (!error) return "kept";
      if (error.code === "23505") return "duplicate";
      console.error("[wave-notice][keep-failed]", error.message);
      return "error";
    },
    async finish(eventId, filed) {
      await db
        .from("wave_notices")
        .update({
          outcome: filed.outcome,
          detail: filed.detail ?? null,
          job_id: filed.jobId ?? null,
        })
        .eq("event_id", eventId)
        .abortSignal(cap());
    },
    async jobFor(n) {
      for (const [column, id] of [
        ["wave_invoice_id", n.invoiceId],
        ["wave_estimate_id", n.estimateId],
      ] as const) {
        if (!id) continue;
        const { data, error } = await db
          .from("jobs")
          .select("id")
          .eq(column, id)
          .abortSignal(cap())
          .maybeSingle();
        if (error) throw error;
        if (data) return data.id;
      }
      return null;
    },
    async ledger(jobId, wavePaymentId) {
      const q = db
        .from("job_money_events")
        .select("id,amount_cents,source,write_state,wave_id,taken_at");
      const { data, error } = await (
        jobId
          ? q.or(`job_id.eq.${jobId},wave_id.eq.${wavePaymentId}`)
          : q.eq("wave_id", wavePaymentId)
      ).abortSignal(cap());
      if (error) throw error;
      return data.map((r) => ({
        id: r.id,
        amountCents: r.amount_cents,
        source: r.source as LedgerRowLite["source"],
        writeState: r.write_state,
        waveId: r.wave_id,
        takenAt: r.taken_at,
      }));
    },
    async attach(eventId, wavePaymentId) {
      const { error } = await db
        .from("job_money_events")
        .update({ wave_id: wavePaymentId, write_state: "saved", failure: null })
        .eq("id", eventId)
        .abortSignal(cap());
      if (error) throw error;
    },
    async insert(row) {
      const { error } = await db
        .from("job_money_events")
        .insert({
          ...row,
          method: "online",
          source: "wave_notice",
          write_state: "received",
          event_key: `wave:${row.wave_id}`,
        })
        .abortSignal(cap());
      if (!error) return "inserted";
      if (error.code === "23505") return "exists";
      throw error;
    },
    async acceptedQuote(estimateId, now) {
      const { waveRead, WAVE_BUSINESS_ID } = await import("@/server/owner/wave.server");
      const { ensureJob } = await import("@/server/owner/jobs.server");
      // Who the quote is for. This reads the customer and the work, never the
      // quote's own deposit fields: those go stale and are not to be trusted.
      const d = await waveRead<{
        business: {
          estimate: {
            customer: {
              name: string;
              email: string | null;
              phone: string | null;
              mobile: string | null;
            };
            items: { product: { name: string } | null }[] | null;
          } | null;
        } | null;
      }>(
        `query($b:ID!,$id:ID!){ business(id:$b){ estimate(id:$id){ customer{ name email phone mobile } items{ product{ name } } } } }`,
        { b: WAVE_BUSINESS_ID, id: estimateId },
      );
      const e = d.business?.estimate;
      if (!e) throw new Error("estimate not readable");
      const phone =
        [e.customer.mobile, e.customer.phone].find((p) => lastTen(p).length === 10) ?? null;
      const service =
        (e.items ?? [])
          .map((i) => i.product?.name)
          .filter(Boolean)
          .join(", ") || null;
      const job = await ensureJob({
        link: { by: "estimate", estimateId },
        who: { name: e.customer.name, phone, email: e.customer.email },
        vehicle: null,
        service,
        origin: "accepted_quote",
        ownerId: null,
        at: now,
      });
      return job?.id ?? null;
    },
  };
}
