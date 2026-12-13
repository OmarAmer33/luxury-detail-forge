// The job: one car, one visit. Its money is a ledger of events, never a status.
// Pure and browser-safe. Nothing here knows "deposit" or "balance" as types of
// payment: there are only events, in whatever order they happen.
import { lastTen } from "@/lib/messaging/consent";
import { formatCents } from "./quotes";

export const JOB_STATUSES = ["booked", "in_bay", "drying", "ready", "done"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  booked: "Booked",
  in_bay: "In the bay",
  drying: "Drying",
  ready: "Ready for pickup",
  done: "Done",
};
/** What the one status button says: the step it moves the job to. */
export const NEXT_STEP_LABEL: Record<Exclude<JobStatus, "booked">, string> = {
  in_bay: "Car's in the bay",
  drying: "It's drying",
  ready: "Ready for pickup",
  done: "Job done",
};
export const isJobStatus = (v: unknown): v is JobStatus =>
  (JOB_STATUSES as readonly unknown[]).includes(v);
const rank = (s: JobStatus) => JOB_STATUSES.indexOf(s);
export function nextStatus(s: JobStatus): Exclude<JobStatus, "booked"> | null {
  const n = JOB_STATUSES[rank(s) + 1];
  return n && n !== "booked" ? n : null;
}
/** A job only moves forward, one or more steps; never back, never to itself. */
export const mayMoveTo = (from: JobStatus, to: JobStatus) => rank(to) > rank(from);

export type Job = {
  id: string;
  createdAt: string;
  origin: "confirmed_request" | "accepted_quote" | "opened_job";
  name: string;
  phone: string | null;
  email: string | null;
  vehicle: string | null;
  service: string | null;
  scheduledStart: string | null;
  appointmentId: string | null;
  estimateId: string | null;
  invoiceId: string | null;
  status: JobStatus;
  readyAt: string | null;
  doneAt: string | null;
};

export const PAY_METHODS = ["cash", "card", "transfer", "other"] as const;
export type PayMethod = (typeof PAY_METHODS)[number];
export const METHOD_LABEL: Record<PayMethod | "online", string> = {
  cash: "Cash",
  card: "Card",
  transfer: "Transfer",
  other: "Other",
  online: "Recorded in Wave",
};

/**
 * Where a money event stands with Wave.
 * saving: being sent now. saved: Wave has it (we read it back).
 * not_saved: Wave does not have it, and we know why. unsure: we can't tell
 * whether Wave has it, so nothing more is sent until Wave has been read.
 * received: Wave told us about it; the app never wrote it.
 */
export type WriteState = "saving" | "saved" | "not_saved" | "unsure" | "received";
export const WRITE_STATE_LABEL: Record<WriteState, string> = {
  saving: "Saving…",
  saved: "Saved in Wave",
  not_saved: "Not saved in Wave",
  unsure: "Not sure it saved — checking Wave",
  received: "Recorded by Wave",
};

export type MoneyEvent = {
  id: string;
  jobId: string | null;
  amountCents: number;
  method: PayMethod | "online";
  takenAt: string;
  source: "app" | "wave_notice";
  writeState: WriteState;
  failure: string | null;
  waveId: string | null;
  /** Set on a reversing event: the id of the event it cancels. */
  reverses: string | null;
};

export type Ledger = {
  /** Everything recorded on the job, reversals included. What he has in hand. */
  takenCents: number;
  /** Of that, what Wave is known to hold. */
  inWaveCents: number;
  /** Total minus taken. Null when the job has no total: never guessed. */
  owedCents: number | null;
  /** Taken more than the total. */
  overCents: number;
  count: number;
  /** Events whose save needs him: not saved, or not sure. */
  unsaved: MoneyEvent[];
};

/** Owed is always worked out here from the total and the events, in any order. */
export function ledgerOf(events: MoneyEvent[], totalCents: number | null): Ledger {
  const sum = (xs: MoneyEvent[]) => xs.reduce((a, e) => a + e.amountCents, 0);
  const takenCents = sum(events);
  const settled = (e: MoneyEvent) => e.writeState === "saved" || e.writeState === "received";
  const reversed = new Set(events.map((e) => e.reverses).filter((x): x is string => !!x));
  return {
    takenCents,
    inWaveCents: sum(events.filter(settled)),
    owedCents: totalCents === null ? null : Math.max(0, totalCents - takenCents),
    overCents: totalCents === null ? 0 : Math.max(0, takenCents - totalCents),
    count: events.filter((e) => !e.reverses && !reversed.has(e.id)).length,
    unsaved: events.filter((e) => e.writeState === "not_saved" || e.writeState === "unsure"),
  };
}

/** A reversing event for one that was entered wrong. Both rows stay. */
export function reversalOf(
  e: MoneyEvent,
  events: MoneyEvent[],
): { amountCents: number; method: MoneyEvent["method"]; reverses: string } | null {
  if (e.reverses || e.source !== "app" || events.some((x) => x.reverses === e.id)) return null;
  return { amountCents: -e.amountCents, method: e.method, reverses: e.id };
}

// ---- Collection settings: his numbers, never constants -----------------------

/**
 * Said when a way of paying has no Wave account chosen. Nothing is guessed:
 * the payment is still recorded here, and waits to be saved to Wave.
 */
export function accountUnsetNote(
  method: PayMethod,
  accounts: Record<PayMethod, string | null>,
): string | null {
  if (accounts[method]) return null;
  return `No Wave account has been chosen for ${METHOD_LABEL[method].toLowerCase()} payments yet. This will be recorded here, but it can't be saved to Wave until one is chosen.`;
}

export type CollectionSettings = {
  depositSmallCents: number | null;
  depositLargeCents: number | null;
  /** Jobs at or under this take the small deposit; above it, the large one. */
  depositThresholdCents: number | null;
  /** When the deposit would be more than this share of the job, ask for it all. */
  fullAmountOverShare: number | null;
  depositPromptStatus: JobStatus | null;
  balancePromptStatus: JobStatus | null;
  reviewUrl: string | null;
  /** Which Wave account each method lands in. Unset means that method can't be saved. */
  accounts: Record<PayMethod, string | null>;
  noticesExpectedSince: string | null;
};

/** The deposit for a job of this size, or null when a setting or the total is missing. */
export function depositFor(totalCents: number | null, s: CollectionSettings): number | null {
  if (totalCents === null || totalCents <= 0) return null;
  if (s.depositSmallCents === null || s.depositLargeCents === null) return null;
  if (s.depositThresholdCents === null) return null;
  const tier = totalCents <= s.depositThresholdCents ? s.depositSmallCents : s.depositLargeCents;
  if (tier >= totalCents) return totalCents;
  if (s.fullAmountOverShare !== null && tier / totalCents > s.fullAmountOverShare)
    return totalCents;
  return tier;
}

export type Ask = { cents: number; why: "deposit" | "full" | "balance" } | null;

/**
 * What the job asks him to collect right now, or null when it asks nothing.
 * Driven only by the settings: with a prompt point unset, nothing is asked at
 * that point. He can still record money on a job at any time.
 */
export function askFor(
  status: JobStatus,
  totalCents: number | null,
  events: MoneyEvent[],
  s: CollectionSettings,
): Ask {
  const { takenCents, owedCents } = ledgerOf(events, totalCents);
  if (owedCents === null || owedCents === 0 || totalCents === null) return null;
  if (s.balancePromptStatus && rank(status) >= rank(s.balancePromptStatus))
    return { cents: owedCents, why: "balance" };
  if (s.depositPromptStatus && rank(status) >= rank(s.depositPromptStatus)) {
    const deposit = depositFor(totalCents, s);
    if (deposit === null || takenCents >= deposit) return null;
    return {
      cents: Math.min(owedCents, deposit - takenCents),
      why: deposit === totalCents ? "full" : "deposit",
    };
  }
  return null;
}

export function askLine(ask: Ask): string | null {
  if (!ask) return null;
  const amount = formatCents(ask.cents);
  if (ask.why === "deposit") return `Deposit to take before work: ${amount}`;
  if (ask.why === "full") return `Small job: take the full ${amount} up front instead of a deposit`;
  return `Balance to collect: ${amount}`;
}

/** "53.00" or "53" to cents; null for anything that isn't a positive amount. */
export function parseAmount(text: string): number | null {
  const t = text.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 && cents <= 10_000_000 ? cents : null;
}

// ---- The go-live line and attaching --------------------------------------------

/** Jobs exist only from the day the shop started using the app. Nothing before it. */
export function mayCreateJob(startedAt: number | null, at: number): boolean {
  return startedAt !== null && Number.isFinite(at) && at >= startedAt;
}

type Who = { phone: string | null; email: string | null };
const samePerson = (a: Who, b: Who) => {
  const pa = lastTen(a.phone);
  const pb = lastTen(b.phone);
  if (pa.length === 10 && pa === pb) return true;
  const ea = (a.email ?? "").trim().toLowerCase();
  return ea !== "" && ea === (b.email ?? "").trim().toLowerCase();
};

/**
 * The open job a new booking or accepted quote belongs to: the same customer
 * (last ten digits of the phone, then email), not finished, and still missing
 * the link being added. Only when exactly one fits; two candidates means a new
 * job rather than a guess.
 */
export function jobToAttach(
  jobs: Job[],
  who: Who,
  missing: "appointmentId" | "estimateId",
): Job | null {
  const fits = jobs.filter((j) => j.status !== "done" && !j[missing] && samePerson(j, who));
  return fits.length === 1 ? (fits[0] ?? null) : null;
}

// ---- Texts tied to a job ---------------------------------------------------------

/** How long before the same phone may be asked for a review again. */
export const REVIEW_REPEAT_DAYS = 90;
export type JobTextKind = "ready" | "review";
/** One text of each kind per job, ever. */
export const jobTextKey = (kind: JobTextKind, jobId: string) => `${kind}:job:${jobId}`;

/** A text about a job may only go for a step reached on or after the go-live line. */
export function mayTextAboutJob(
  kind: JobTextKind,
  job: Pick<Job, "status" | "readyAt" | "doneAt">,
  startedAt: number | null,
): boolean {
  const at = kind === "ready" ? job.readyAt : job.doneAt;
  if (startedAt === null || !at) return false;
  if (kind === "review" && job.status !== "done") return false;
  return Date.parse(at) >= startedAt;
}

// ---- What Today says ---------------------------------------------------------------

export type UnsavedPayment = {
  eventId: string;
  jobId: string;
  name: string;
  amountCents: number;
  state: "not_saved" | "unsure";
};

export function unsavedLine(items: UnsavedPayment[]): string | null {
  if (!items.length) return null;
  const n = items.length;
  const unsure = items.filter((i) => i.state === "unsure").length;
  if (unsure === n)
    return `${n} ${n === 1 ? "payment" : "payments"} may not have saved to Wave. The app is checking.`;
  return `${n} ${n === 1 ? "payment you took isn't" : "payments you took aren't"} saved in Wave.`;
}

/** Stored on a payment recorded while saving to Wave was off. */
export const WRITES_OFF =
  "Saving to Wave isn't switched on yet. The payment is kept here until it is.";

/**
 * The note under a payment that isn't in Wave. The stored note was true when it
 * was written; once saving is switched on it no longer is, so it is replaced
 * with what is true now rather than shown as it was.
 */
export function failureLine(failure: string | null, writesOn: boolean): string | null {
  if (failure === WRITES_OFF && writesOn)
    return "Saving to Wave is switched on now. Tap Retry to save this payment.";
  return failure;
}

/**
 * Whether a payment has been taken back, from the read that looks for its
 * reversal. A read that failed throws rather than answering "no": retrying
 * would otherwise send a payment to Wave that he may already have undone.
 */
export function wasUndone(read: { data: unknown; error: unknown }): boolean {
  if (read.error) throw new Error("Couldn't check whether this payment was undone. Try again.");
  return read.data != null;
}
