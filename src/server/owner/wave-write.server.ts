// THE ONLY code that may ever change anything in the owner's Wave books.
// One importer is allowed and nothing else (ESLint + tests/owner-jobs.test.tsx):
// src/lib/owner/jobs.functions.ts, which runs only on the signed-in owner's tap.
// No webhook, scheduled run or reconciliation pass may reach this file.
//
// It is off unless WAVE_WRITES_ENABLED is exactly "true" AND the request is on
// topeliteauto.com, checked before any database or network call.
//
// Wave offers no retry key, so the safety is built here. Every write:
//   1. is claimed in our own records first (wave_writes, one row per key);
//   2. reads Wave for that key;
//   3. writes only if Wave does not have it;
//   4. stores the id Wave returned;
//   5. reads Wave again to confirm.
// When the answer to a write is unclear (timeout, dropped connection), the
// state is "unsure" and nothing is ever sent again until Wave has been read.
// A write Wave said succeeded is never sent a second time, whatever happens.
import type { PayMethod } from "@/lib/owner/jobs";
import { nyWall } from "@/lib/owner/time";
import { WAVE_BUSINESS_ID, WAVE_TIMEOUT_MS, waveRead } from "./wave.server";
import { waveWritesEnabled } from "./wave-write-switch.server";

const GATEWAY = "https://connector-gateway.lovable.dev/waveapps/graphql/public";
/** Another attempt on the same key within this time is refused, not raced. */
export const WRITE_LOCK_MS = 60_000;

export type WriteOutcome =
  | { state: "off" }
  | { state: "saved"; waveId: string }
  | { state: "not_saved"; reason: string }
  | { state: "unsure"; reason: string };

export type WriteRow = { state: string; wave_id: string | null };
export type WriteStore = {
  /** Inserts the claim. "exists" hands back the row already there. */
  claim(row: {
    key: string;
    kind: string;
    job_id: string;
    created_by: string;
  }): Promise<{ claimed: true } | { claimed: false; row: WriteRow } | "error">;
  /** Takes the right to attempt this key now. False: another attempt is under way. */
  lock(key: string, now: number): Promise<boolean>;
  finish(
    key: string,
    patch: { state: string; wave_id?: string; failure?: string | null },
  ): Promise<void>;
};

/** Talks to Wave. `read` can only ask; `mutate` is the one place a change leaves the app. */
export type WaveLink = {
  read<T>(document: string, variables: Record<string, unknown>): Promise<T>;
  mutate<T>(document: string, variables: Record<string, unknown>): Promise<Mutated<T>>;
};
/** refused: Wave definitely did not do it. unclear: no way to tell. */
export type Mutated<T> =
  | { kind: "ok"; data: T }
  | { kind: "refused"; reason: string }
  | { kind: "unclear"; reason: string };

export function defaultWaveLink(): WaveLink {
  return {
    read: (document, variables) => waveRead(document, variables),
    async mutate<T>(document: string, variables: Record<string, unknown>): Promise<Mutated<T>> {
      const lovableKey = process.env["LOVABLE_API_KEY"];
      const connectionKey = process.env["WAVEAPPS_API_KEY"];
      if (!lovableKey || !connectionKey) return { kind: "refused", reason: "Wave isn't linked" };
      let res: Response;
      try {
        res = await fetch(GATEWAY, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${lovableKey}`,
            "X-Connection-Api-Key": connectionKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ query: document, variables }),
          signal: AbortSignal.timeout(WAVE_TIMEOUT_MS),
        });
      } catch {
        return { kind: "unclear", reason: "No answer from Wave" };
      }
      const text = await res.text().catch(() => "");
      if (res.status === 401 || res.status === 403)
        return { kind: "refused", reason: "Wave says this app may not change your books" };
      if (res.status >= 400 && res.status < 500) {
        console.error(`[wave-write] refused [${res.status}]: ${text.slice(0, 500)}`);
        return { kind: "refused", reason: `Wave turned it down (${res.status})` };
      }
      if (!res.ok) {
        console.error(`[wave-write] unclear [${res.status}]: ${text.slice(0, 500)}`);
        return { kind: "unclear", reason: `Wave had a problem (${res.status})` };
      }
      let body: {
        data?: T;
        errors?: { message?: string; extensions?: { code?: string } }[];
      } | null;
      try {
        body = JSON.parse(text);
      } catch {
        return { kind: "unclear", reason: "Wave's answer couldn't be read" };
      }
      if (body?.errors?.length) {
        console.error(`[wave-write] errors: ${JSON.stringify(body.errors).slice(0, 500)}`);
        const definite = body.errors.every((e) =>
          /VALIDATION|BAD_USER_INPUT|UNAUTH|FORBIDDEN/i.test(e.extensions?.code ?? ""),
        );
        return definite
          ? { kind: "refused", reason: body.errors[0]?.message ?? "Wave turned it down" }
          : { kind: "unclear", reason: "Wave reported a problem part-way" };
      }
      if (!body?.data) return { kind: "unclear", reason: "Wave's answer was empty" };
      return { kind: "ok", data: body.data };
    },
  };
}

async function defaultStore(): Promise<WriteStore> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const cap = () => AbortSignal.timeout(4000);
  return {
    async claim(row) {
      const { error } = await supabaseAdmin
        .from("wave_writes")
        .insert({ ...row, state: "saving" })
        .abortSignal(cap());
      if (!error) return { claimed: true };
      if (error.code !== "23505") {
        console.error("[wave-write][claim-failed]", error.message);
        return "error";
      }
      const { data } = await supabaseAdmin
        .from("wave_writes")
        .select("state,wave_id")
        .eq("key", row.key)
        .abortSignal(cap())
        .maybeSingle();
      return data ? { claimed: false, row: data } : "error";
    },
    async lock(key, now) {
      const { data, error } = await supabaseAdmin
        .from("wave_writes")
        .update({
          attempt_at: new Date(now).toISOString(),
          updated_at: new Date(now).toISOString(),
        })
        .eq("key", key)
        .neq("state", "saved")
        .or(`attempt_at.is.null,attempt_at.lt.${new Date(now - WRITE_LOCK_MS).toISOString()}`)
        .select("key")
        .abortSignal(cap());
      return !error && (data?.length ?? 0) === 1;
    },
    async finish(key, patch) {
      const { error } = await supabaseAdmin
        .from("wave_writes")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("key", key)
        .abortSignal(cap());
      if (error) console.error("[wave-write][record-update-failed]", key, error.message);
    },
  };
}

type Steps = {
  /** Reads Wave for this write's own key. Returns the Wave id if it is already there. */
  find(): Promise<string | null>;
  /** The one write. */
  write(): Promise<{ id: string } | { refused: string } | { unclear: string }>;
  /** Reads Wave for an id it gave us. */
  confirm(id: string): Promise<boolean>;
};

/**
 * The claim-read-write-store-confirm sequence every change to Wave goes
 * through. Exported for its tests; nothing else may call it.
 */
export async function runWrite(
  claim: { key: string; kind: string; jobId: string; ownerId: string },
  steps: Steps,
  store: WriteStore,
  now = Date.now(),
): Promise<Exclude<WriteOutcome, { state: "off" }>> {
  const { key } = claim;
  const claimed = await store.claim({
    key,
    kind: claim.kind,
    job_id: claim.jobId,
    created_by: claim.ownerId,
  });
  if (claimed === "error")
    return { state: "not_saved", reason: "Couldn't note the attempt, so nothing was sent to Wave" };
  const before = claimed.claimed ? null : claimed.row;
  if (before?.state === "saved" && before.wave_id)
    return { state: "saved", waveId: before.wave_id };
  if (!(await store.lock(key, now)))
    return { state: "unsure", reason: "Already being saved. Give it a minute" };

  const unsure = async (reason: string, waveId?: string) => {
    await store.finish(key, {
      state: "unsure",
      failure: reason,
      ...(waveId ? { wave_id: waveId } : {}),
    });
    return { state: "unsure" as const, reason };
  };
  const saved = async (waveId: string) => {
    await store.finish(key, { state: "saved", wave_id: waveId, failure: null });
    return { state: "saved" as const, waveId };
  };

  // Wave already told us it did this once. Never send it again: only look.
  if (before?.wave_id) {
    try {
      return (await steps.confirm(before.wave_id))
        ? await saved(before.wave_id)
        : await unsure("Wave accepted it but isn't showing it yet", before.wave_id);
    } catch {
      return unsure("Couldn't read Wave to check", before.wave_id);
    }
  }

  // Read first, always: write only if Wave does not have it.
  let found: string | null;
  try {
    found = await steps.find();
  } catch {
    return unsure("Couldn't read Wave to check, so nothing was sent");
  }
  if (found) return saved(found);

  let wrote: Awaited<ReturnType<Steps["write"]>>;
  try {
    wrote = await steps.write();
  } catch {
    return unsure("No answer from Wave");
  }
  if ("refused" in wrote) {
    await store.finish(key, { state: "not_saved", failure: wrote.refused });
    return { state: "not_saved", reason: wrote.refused };
  }
  if ("unclear" in wrote) return unsure(wrote.unclear);

  // Store the id before anything else can go wrong, then read it back.
  await store.finish(key, { state: "unsure", wave_id: wrote.id, failure: "Checking it landed" });
  try {
    return (await steps.confirm(wrote.id))
      ? await saved(wrote.id)
      : await unsure("Wave accepted it but isn't showing it yet", wrote.id);
  } catch {
    return unsure("Saved, but couldn't read Wave to confirm", wrote.id);
  }
}

type InputErrors = { message?: string | null }[] | null | undefined;
const why = (errors: InputErrors) =>
  errors
    ?.map((e) => e.message)
    .filter(Boolean)
    .join("; ") || "Wave turned it down";

const WAVE_METHOD: Record<PayMethod, string> = {
  cash: "CASH",
  card: "CREDIT_CARD",
  transfer: "BANK_TRANSFER",
  other: "OTHER",
};
/** The note stamped on a payment in Wave: how a retry finds it again. */
export const paymentMemo = (eventId: string) => `Shop app ${eventId}`;
export const dollars = (cents: number) => (cents / 100).toFixed(2);

export type WriteEnv = { flag: string | undefined; host: string | null | undefined };
export type WriteDeps = { store?: WriteStore; wave?: WaveLink; now?: number };

/** Turns the job's Wave quote into its invoice, once. Money only ever lands on the invoice. */
export async function ensureJobInvoice(
  env: WriteEnv,
  input: { ownerId: string; jobId: string; estimateId: string },
  deps: WriteDeps = {},
): Promise<WriteOutcome> {
  if (!waveWritesEnabled(env.flag, env.host)) return { state: "off" };
  const wave = deps.wave ?? defaultWaveLink();
  const store = deps.store ?? (await defaultStore());
  return runWrite(
    {
      key: `invoice:job:${input.jobId}`,
      kind: "invoice_from_estimate",
      jobId: input.jobId,
      ownerId: input.ownerId,
    },
    {
      async find() {
        const d = await wave.read<{
          business: { invoices: { edges: { node: { id: string } }[] } } | null;
        }>(
          `query($b:ID!,$src:ID!){ business(id:$b){ invoices(page:1,pageSize:5,sourceId:$src){ edges{ node{ id } } } } }`,
          { b: WAVE_BUSINESS_ID, src: input.estimateId },
        );
        return d.business?.invoices.edges[0]?.node.id ?? null;
      },
      async write() {
        const r = await wave.mutate<{
          convertEstimateToInvoice: {
            didSucceed: boolean;
            invoiceId: string | null;
            inputErrors: InputErrors;
          } | null;
        }>(
          `mutation($input:ConvertEstimateToInvoiceInput!){ convertEstimateToInvoice(input:$input){ didSucceed invoiceId inputErrors{ message } } }`,
          { input: { estimateId: input.estimateId } },
        );
        if (r.kind === "refused") return { refused: r.reason };
        if (r.kind === "unclear") return { unclear: r.reason };
        const out = r.data.convertEstimateToInvoice;
        if (!out?.didSucceed || !out.invoiceId) return { refused: why(out?.inputErrors) };
        return { id: out.invoiceId };
      },
      async confirm(id) {
        const d = await wave.read<{ business: { invoice: { id: string } | null } | null }>(
          `query($b:ID!,$id:ID!){ business(id:$b){ invoice(id:$id){ id } } }`,
          { b: WAVE_BUSINESS_ID, id },
        );
        return !!d.business?.invoice;
      },
    },
    store,
    deps.now,
  );
}

/** Records one payment he took against the job's invoice. */
export async function saveJobPayment(
  env: WriteEnv,
  input: {
    ownerId: string;
    jobId: string;
    eventId: string;
    invoiceId: string;
    amountCents: number;
    method: PayMethod;
    takenAt: string;
    /** The Wave account this method lands in, from settings. */
    accountId: string | null;
  },
  deps: WriteDeps = {},
): Promise<WriteOutcome> {
  if (!waveWritesEnabled(env.flag, env.host)) return { state: "off" };
  if (!input.accountId)
    return {
      state: "not_saved",
      reason: "No Wave account has been chosen for this kind of payment yet",
    };
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
    return { state: "not_saved", reason: "The amount isn't valid" };
  const wave = deps.wave ?? defaultWaveLink();
  const store = deps.store ?? (await defaultStore());
  const memo = paymentMemo(input.eventId);
  return runWrite(
    {
      key: `payment:${input.eventId}`,
      kind: "invoice_payment",
      jobId: input.jobId,
      ownerId: input.ownerId,
    },
    {
      async find() {
        const d = await wave.read<{
          business: {
            invoice: { payments: { id: string; memo: string | null }[] | null } | null;
          } | null;
        }>(`query($b:ID!,$id:ID!){ business(id:$b){ invoice(id:$id){ payments{ id memo } } } }`, {
          b: WAVE_BUSINESS_ID,
          id: input.invoiceId,
        });
        if (!d.business?.invoice) throw new Error("invoice not readable");
        return d.business.invoice.payments?.find((p) => (p.memo ?? "").includes(memo))?.id ?? null;
      },
      async write() {
        const r = await wave.mutate<{
          invoicePaymentCreateManual: {
            didSucceed: boolean;
            invoicePayment: { id: string } | null;
            inputErrors: InputErrors;
          } | null;
        }>(
          `mutation($input:InvoicePaymentCreateManualInput!){ invoicePaymentCreateManual(input:$input){ didSucceed invoicePayment{ id } inputErrors{ message } } }`,
          {
            input: {
              invoiceId: input.invoiceId,
              paymentAccountId: input.accountId,
              amount: dollars(input.amountCents),
              paymentDate: nyWall(Date.parse(input.takenAt)).date,
              paymentMethod: WAVE_METHOD[input.method],
              exchangeRate: "1",
              memo,
            },
          },
        );
        if (r.kind === "refused") return { refused: r.reason };
        if (r.kind === "unclear") return { unclear: r.reason };
        const out = r.data.invoicePaymentCreateManual;
        if (!out?.didSucceed) return { refused: why(out?.inputErrors) };
        // Wave said yes but gave no id: we cannot prove it, and must not resend.
        if (!out.invoicePayment?.id)
          return { unclear: "Wave accepted it without saying which payment" };
        return { id: out.invoicePayment.id };
      },
      async confirm(id) {
        const d = await wave.read<{ business: { invoicePayment: { id: string } | null } | null }>(
          `query($b:ID!,$id:ID!){ business(id:$b){ invoicePayment(id:$id){ id } } }`,
          { b: WAVE_BUSINESS_ID, id },
        );
        return !!d.business?.invoicePayment;
      },
    },
    store,
    deps.now,
  );
}

/** Takes a wrongly entered payment back out of Wave. The ledger keeps both rows. */
export async function removeJobPayment(
  env: WriteEnv,
  input: { ownerId: string; jobId: string; reversalId: string; wavePaymentId: string },
  deps: WriteDeps = {},
): Promise<WriteOutcome> {
  if (!waveWritesEnabled(env.flag, env.host)) return { state: "off" };
  const wave = deps.wave ?? defaultWaveLink();
  const store = deps.store ?? (await defaultStore());
  const gone = async () => {
    const d = await wave.read<{ business: { invoicePayment: { id: string } | null } | null }>(
      `query($b:ID!,$id:ID!){ business(id:$b){ invoicePayment(id:$id){ id } } }`,
      { b: WAVE_BUSINESS_ID, id: input.wavePaymentId },
    );
    if (!d.business) throw new Error("business not readable");
    return !d.business.invoicePayment;
  };
  return runWrite(
    {
      key: `reversal:${input.reversalId}`,
      kind: "invoice_payment_delete",
      jobId: input.jobId,
      ownerId: input.ownerId,
    },
    {
      find: async () => ((await gone()) ? input.wavePaymentId : null),
      async write() {
        const r = await wave.mutate<{
          invoicePaymentDelete: { didSucceed: boolean; inputErrors: InputErrors } | null;
        }>(
          `mutation($input:InvoicePaymentDeleteInput!){ invoicePaymentDelete(input:$input){ didSucceed inputErrors{ message } } }`,
          { input: { id: input.wavePaymentId } },
        );
        if (r.kind === "refused") return { refused: r.reason };
        if (r.kind === "unclear") return { unclear: r.reason };
        const out = r.data.invoicePaymentDelete;
        return out?.didSucceed ? { id: input.wavePaymentId } : { refused: why(out?.inputErrors) };
      },
      confirm: () => gone(),
    },
    store,
    deps.now,
  );
}
