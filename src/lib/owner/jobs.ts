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
  /** Set when a booking or quote was joined to this job by matching the customer. */
  joined?: JobJoin | null;
};

/**
 * A join the app made on the customer alone. `link` is what was added to the
 * job; `car` says whether the two cars could be compared when it happened.
 */
export type JobJoin = { at: string; link: "appointment" | "estimate"; car: "unknown" | "same" };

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

/** Words that say nothing about which car it is. */
const VEHICLE_NOISE = new Set(
  (
    "on file the a an my our and with car vehicle auto suv truck sedan coupe van " +
    "black white silver gray grey red blue green gold tan brown beige orange yellow purple " +
    "maroon burgundy navy pearl metallic matte dark light color colour"
  ).split(" "),
);
const NO_VEHICLE = /^(unknown|not (given|sure|known)|none|n ?a|tbd|vehicle not given|no vehicle)?$/;

/** Customers type cars freely: lower case, no punctuation, no colours or filler, year kept apart. */
function vehicleParts(text: string | null | undefined): { year: string | null; words: string[] } {
  const tokens = (text ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (NO_VEHICLE.test(tokens.join(" "))) return { year: null, words: [] };
  const year = tokens.find((t) => /^(19|20)\d{2}$/.test(t)) ?? null;
  return { year, words: tokens.filter((t) => t !== year && !VEHICLE_NOISE.has(t)) };
}

/** One slip of the finger in a longer word ("Hona" is too short to trust; "Camery" is not). */
function oneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || /\d/.test(a + b) || Math.abs(a.length - b.length) > 1)
    return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i += 1;
  return short.length === long.length
    ? short.slice(i + 1) === long.slice(i + 1)
    : short.slice(i) === long.slice(i + 1);
}

/**
 * Are these the same car? "unknown" when either side names none. "same" only
 * when the years (if both give one) agree and one description sits inside the
 * other, read as words in any order or run together ("CX-5" and "cx5").
 * Anything else is "different": when in doubt it is not the same car.
 */
export function sameVehicle(
  a: string | null | undefined,
  b: string | null | undefined,
): "same" | "different" | "unknown" {
  const x = vehicleParts(a);
  const y = vehicleParts(b);
  if (!x.words.length || !y.words.length) return "unknown";
  if (x.year && y.year && x.year !== y.year) return "different";
  const [few, many] = x.words.length <= y.words.length ? [x.words, y.words] : [y.words, x.words];
  if (few.every((w) => many.some((m) => oneEditApart(w, m)))) return "same";
  const xs = x.words.join("");
  const ys = y.words.join("");
  return xs.includes(ys) || ys.includes(xs) ? "same" : "different";
}

/**
 * The open job a new booking or accepted quote belongs to: the same customer
 * (last ten digits of the phone, then email), not finished, and still missing
 * the link being added. When the job and the incoming request both name a car
 * and the cars differ, it is not that job: money must never land on the wrong
 * car, and a spare job is visible where that is silent. A side with no car
 * named matches as before. Only when exactly one fits; two candidates means a
 * new job rather than a guess.
 */
export function jobToAttach(
  jobs: Job[],
  who: Who,
  missing: "appointmentId" | "estimateId",
  vehicle: string | null,
): Job | null {
  const fits = jobs.filter(
    (j) =>
      j.status !== "done" &&
      !j[missing] &&
      samePerson(j, who) &&
      sameVehicle(j.vehicle, vehicle) !== "different",
  );
  return fits.length === 1 ? (fits[0] ?? null) : null;
}

/**
 * What to write on a job when a booking or quote is joined to it: the fact of
 * the join, whether the cars could be compared, and the incoming car when the
 * job had none. A car already on the job is never overwritten.
 */
export function joinPatch(
  job: Pick<Job, "vehicle">,
  link: JobJoin["link"],
  vehicle: string | null | undefined,
  now: number,
): {
  joined_at: string;
  joined_link: JobJoin["link"];
  joined_car: JobJoin["car"];
  vehicle?: string;
} {
  const incoming = (vehicle ?? "").trim();
  return {
    joined_at: new Date(now).toISOString(),
    joined_link: link,
    joined_car: sameVehicle(job.vehicle, vehicle) === "same" ? "same" : "unknown",
    ...(!(job.vehicle ?? "").trim() && incoming ? { vehicle: incoming } : {}),
  };
}

/** The line on a job that was joined, or null when nothing was joined. */
export function joinLine(job: Pick<Job, "joined">): string | null {
  const j = job.joined;
  if (!j) return null;
  const what =
    j.link === "appointment"
      ? "Joined to an open quote for this customer."
      : "Joined to this customer's open booking.";
  return j.car === "same" ? `${what} Both named the same car.` : `${what} Check it's the same car.`;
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

/**
 * A row is written as "saving" before Wave is asked, and moved on when Wave
 * answers. If the app is cut off in between, it stays "saving" for ever. One
 * save can take at most about two minutes (six Wave calls capped at 15 seconds
 * each, plus the app's own records), and a second attempt is refused for the
 * first minute. Five minutes is more than twice the longest real save, so a
 * row still "saving" after it is not in flight: it was interrupted.
 */
export const SAVING_STUCK_MS = 5 * 60_000;
export function stuckSaving(e: { writeState: string; takenAt: string }, now: number): boolean {
  const at = Date.parse(e.takenAt);
  return e.writeState === "saving" && Number.isFinite(at) && now - at > SAVING_STUCK_MS;
}
/** Shown on a row that never finished saving. */
export const STUCK_NOTE =
  "This didn't finish saving. It's recorded on this job, but the app doesn't know whether it reached Wave. Tap Check again. Don't enter it again.";

export type UnsavedPayment = {
  eventId: string;
  jobId: string;
  name: string;
  amountCents: number;
  /** stuck: left "saving" long after any save could still be running. */
  state: "not_saved" | "unsure" | "stuck";
  /** A payment he took back that Wave has not let go of. */
  removal?: boolean;
};

export function unsavedLine(items: UnsavedPayment[]): string | null {
  if (!items.length) return null;
  const n = items.length;
  if (items.every((i) => i.removal))
    return items.every((i) => i.state === "not_saved")
      ? `${n} ${n === 1 ? "payment you took back is" : "payments you took back are"} still in Wave.`
      : `${n} ${n === 1 ? "payment you took back" : "payments you took back"} may still be in Wave. Open ${n === 1 ? "it" : "them"} and tap Check again.`;
  const unsure = items.filter((i) => i.state === "unsure").length;
  if (unsure === n)
    return `${n} ${n === 1 ? "payment" : "payments"} may not have saved to Wave. The app is checking.`;
  if (items.every((i) => i.state !== "not_saved"))
    return `${n} ${n === 1 ? "payment" : "payments"} may not have saved to Wave. Open ${n === 1 ? "it" : "them"} and tap Check again.`;
  return `${n} ${n === 1 ? "payment you took isn't" : "payments you took aren't"} saved in Wave.`;
}

/** Which rows Today lists: not saved, not sure, or stuck. In-flight and reversed ones never. */
export function unsavedFrom(
  rows: {
    id: string;
    jobId: string | null;
    name: string;
    amountCents: number;
    writeState: string;
    takenAt: string;
    reverses: string | null;
  }[],
  reversed: Set<string | null>,
  now: number,
): UnsavedPayment[] {
  const out: UnsavedPayment[] = [];
  for (const r of rows) {
    if (!r.jobId || reversed.has(r.id)) continue;
    const state =
      r.writeState === "not_saved" || r.writeState === "unsure"
        ? r.writeState
        : stuckSaving(r, now)
          ? "stuck"
          : null;
    if (!state) continue;
    out.push({
      eventId: r.id,
      jobId: r.jobId,
      name: r.name,
      amountCents: r.amountCents,
      state,
      ...(r.reverses ? { removal: true } : {}),
    });
  }
  return out;
}

// ---- Taking a payment back out of Wave ------------------------------------------

/**
 * What became of removing a taken-back payment from Wave. none: it never
 * reached Wave, so there was nothing to remove. removed: Wave no longer has it.
 * Anything else: the correction is recorded here, and Wave still has, or may
 * still have, the payment.
 */
export type WaveRemoval =
  | { state: "none" }
  | { state: "removed" }
  | { state: "off" }
  | { state: "not_saved" | "unsure"; reason: string };

/** What the one Wave removal answered. */
export type RemovalOutcome =
  | { state: "off" }
  | { state: "saved" }
  | { state: "not_saved" | "unsure"; reason: string };

/** Said when the app holds no Wave id for a payment Wave has: it cannot remove what it cannot name. */
export const NO_WAVE_ID =
  "The app doesn't have Wave's id for this payment, so it can't take it out. Delete it in Wave yourself";

/**
 * Takes a taken-back payment out of Wave, or says truthfully that it did not.
 * It only ever asks Wave to REMOVE the original payment, never to record one,
 * and only when Wave is known to hold it. A reversal already settled is never
 * sent again. `patch` is what to write on the reversal row, or null to leave it.
 * Safe to run again on a reversal that failed: that is how it is retried.
 */
export async function settleReversal(
  reversal: { writeState: WriteState },
  original: { writeState: WriteState; waveId: string | null },
  remove: (wavePaymentId: string) => Promise<RemovalOutcome>,
): Promise<{
  wave: WaveRemoval;
  patch: { write_state: WriteState; failure: string | null } | null;
}> {
  // Nothing reached Wave, so there is nothing to take back out of it.
  if (original.writeState !== "saved")
    return {
      wave: { state: "none" },
      patch: reversal.writeState === "saved" ? null : { write_state: "saved", failure: null },
    };
  if (reversal.writeState === "saved") return { wave: { state: "removed" }, patch: null };
  if (!original.waveId)
    return {
      wave: { state: "not_saved", reason: NO_WAVE_ID },
      patch: { write_state: "not_saved", failure: NO_WAVE_ID },
    };
  const out = await remove(original.waveId);
  if (out.state === "saved")
    return { wave: { state: "removed" }, patch: { write_state: "saved", failure: null } };
  if (out.state === "off")
    return { wave: { state: "off" }, patch: { write_state: "not_saved", failure: WRITES_OFF } };
  return { wave: out, patch: { write_state: out.state, failure: out.reason } };
}

/** Said after "Take back" when Wave did not let go of the payment. Null when there is nothing to say. */
export function removalNote(wave: WaveRemoval): string | null {
  if (wave.state === "none" || wave.state === "removed") return null;
  if (wave.state === "off")
    return "It's taken back on this job, but Wave still has the payment: saving to Wave isn't switched on yet. Retry from the taken-back line once it is.";
  if (wave.state === "not_saved")
    return `It's taken back on this job, but Wave still has the payment: ${wave.reason}. Tap Retry on the taken-back line.`;
  return `It's taken back on this job, but the app can't tell whether Wave let go of the payment: ${wave.reason}. Tap Check again on the taken-back line.`;
}

/** The state line on a taken-back row: only "saved" means Wave has let go. */
export function reversalLine(writeState: WriteState, stuck = false): string {
  if (writeState === "saved" || writeState === "received") return "Entered wrong, taken back";
  if (writeState === "not_saved") return "Taken back here, but Wave still has this payment";
  if (writeState === "unsure" || stuck) return "Taken back here · not sure Wave let go of it";
  return "Taken back here · taking it out of Wave…";
}

/** The note under a taken-back row that Wave has not let go of. */
export function reversalFailureLine(failure: string | null): string | null {
  return failure === WRITES_OFF
    ? "Saving to Wave isn't switched on yet, so Wave still has this payment."
    : failure;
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
