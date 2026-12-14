import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, ChevronLeft, Hourglass } from "lucide-react";
import { BottomSheet } from "./OwnerShell";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";
import { formatCents } from "@/lib/owner/quotes";
import { timeOfDay } from "@/lib/owner/time";
import { readyMessage, reviewMessage } from "@/lib/messaging/customer-messages";
import type { TextState } from "@/lib/messaging/consent";
import {
  JOB_STATUS_LABEL,
  METHOD_LABEL,
  NEXT_STEP_LABEL,
  PAY_METHODS,
  WRITE_STATE_LABEL,
  askFor,
  askLine,
  failureLine,
  ledgerOf,
  nextStatus,
  parseAmount,
  removalNote,
  reversalFailureLine,
  reversalLine,
  reversalOf,
  stuckSaving,
  STUCK_NOTE,
  joinLine,
  type CollectionSettings,
  type WaveRemoval,
  type Job,
  type JobStatus,
  type MoneyEvent,
  accountUnsetNote,
  type PayMethod,
} from "@/lib/owner/jobs";

export type JobPhoto = { id: string; kind: "before" | "after"; url: string | null };
export type JobTexts = { on: boolean; state: TextState; reviewLink: boolean };
export type JobActions = {
  /** Records the payment and tries to save it to Wave. Resolves with the event as it now stands. */
  takePayment(input: {
    eventId: string;
    amountCents: number;
    method: PayMethod;
  }): Promise<MoneyEvent>;
  retry(eventId: string): Promise<MoneyEvent>;
  /** ok: the correction is recorded. `wave` says whether Wave let go of the payment. */
  undo(eventId: string): Promise<{ ok: true; wave: WaveRemoval } | { ok: false; reason: string }>;
  setStatus(
    status: JobStatus,
  ): Promise<{ ok: boolean; text: { sent: boolean; reason?: string } | null }>;
  addPhoto(kind: "before" | "after", file: File): Promise<void>;
};

const big =
  "min-h-14 w-full rounded-xl px-4 text-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed";
const day = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(iso));

/** What the customer gets when he taps the next step, said before he taps. */
function stepNote(next: JobStatus, job: Job, texts: JobTexts, reviewUrl: string | null): string {
  if (next !== "ready" && next !== "done") return "Nothing is sent to the customer.";
  const what = next === "ready" ? "that the car is ready" : "asking for a review";
  if (!texts.on) return `No text goes to the customer: texts aren't switched on.`;
  if (next === "done" && !texts.reviewLink)
    return "No review request goes out: no review link has been set yet.";
  if (texts.state === "no_phone") return `No text goes out ${what}: there's no mobile number.`;
  if (texts.state === "no_consent")
    return `No text goes out ${what}: this customer didn't ask for texts.`;
  if (texts.state === "held")
    return `No text goes out ${what}: this customer's number isn't on the test list.`;
  const body =
    next === "ready"
      ? readyMessage({ name: job.name, vehicle: job.vehicle })
      : reviewMessage({ name: job.name, vehicle: job.vehicle, url: reviewUrl ?? "" });
  return `Texts the customer: “${body}”`;
}

/** A text was due with this step and did not go: held back is said as held back, never as a failure. */
export function stepTextMissed(reason: string | undefined): string {
  return reason === "held_back"
    ? "No text went to the customer: the test list held it back. Call them instead."
    : "The text to the customer didn't go. Call them instead.";
}

function StateLine({ e, stuck = false }: { e: MoneyEvent; stuck?: boolean }) {
  if (e.reverses) {
    const settled = e.writeState === "saved";
    return (
      <span
        className={`text-base ${settled ? "text-section-dark-fg/70" : "font-bold text-red"}`}
        data-reversal-state={e.writeState}
      >
        {reversalLine(e.writeState, stuck)}
      </span>
    );
  }
  const tone =
    e.writeState === "not_saved"
      ? "text-red"
      : e.writeState === "saved" || e.writeState === "received"
        ? "text-success"
        : "text-star-gold";
  const Icon =
    e.writeState === "not_saved"
      ? AlertTriangle
      : e.writeState === "saved" || e.writeState === "received"
        ? CheckCircle2
        : Hourglass;
  return (
    <span
      className={`flex items-center gap-1.5 text-base font-bold ${tone}`}
      data-write-state={e.writeState}
    >
      <Icon className="h-5 w-5 shrink-0" aria-hidden />{" "}
      {stuck ? "Didn't finish saving" : WRITE_STATE_LABEL[e.writeState]}
    </span>
  );
}

export function JobView({
  job,
  events,
  totalCents,
  totalNote,
  settings,
  texts,
  writesOn,
  photos,
  unreadNotices = [],
  offline,
  actions,
  onBack,
  onOpenCustomer,
  now: nowProp,
}: {
  job: Job;
  events: MoneyEvent[];
  /** From the job's Wave invoice or quote. Null: not known, and nothing is guessed. */
  totalCents: number | null;
  totalNote: string | null;
  settings: CollectionSettings;
  texts: JobTexts;
  /** False on every preview and until saving to Wave is switched on. */
  writesOn: boolean;
  photos: JobPhoto[];
  /** Times Wave reported a payment on this job whose amount couldn't be read. */
  unreadNotices?: string[];
  offline: boolean;
  actions: JobActions;
  onBack: () => void;
  onOpenCustomer?: (c: CustomerRef) => void;
  /** The clock a stuck save is measured against. Left out, it is now. */
  now?: number;
}) {
  const now = nowProp ?? Date.now();
  const [paying, setPaying] = useState(false);
  const [status, setStatus] = useState(job.status);
  useEffect(() => setStatus(job.status), [job.status]);
  const [stepBusy, setStepBusy] = useState(false);
  const [stepNoteAfter, setStepNoteAfter] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [rowNote, setRowNote] = useState<{ id: string; text: string } | null>(null);
  const [undoing, setUndoing] = useState<MoneyEvent | null>(null);
  const ledger = ledgerOf(events, totalCents);
  const ask = askFor(status, totalCents, events, settings);
  const next = nextStatus(status);
  const reversedIds = new Set(events.map((e) => e.reverses).filter(Boolean));

  const step = async () => {
    if (!next) return;
    setStepBusy(true);
    setStepNoteAfter(null);
    try {
      const out = await actions.setStatus(next);
      if (!out.ok) {
        setStepNoteAfter("That didn't save. Check your signal and try again.");
        return;
      }
      setStatus(next);
      if (out.text?.sent) setStepNoteAfter("The customer was texted.");
      else if (out.text && texts.on && texts.state === "ready")
        setStepNoteAfter(stepTextMissed(out.text.reason));
      // Finishing the job is the moment the balance is due.
      if (next === settings.balancePromptStatus && askFor(next, totalCents, events, settings))
        setPaying(true);
    } catch {
      setStepNoteAfter("That didn't save. Check your signal and try again.");
    } finally {
      setStepBusy(false);
    }
  };

  const retry = async (e: MoneyEvent) => {
    setRowBusy(e.id);
    setRowNote(null);
    try {
      await actions.retry(e.id);
    } catch {
      setRowNote({ id: e.id, text: "Couldn't reach the app. Check your signal and try again." });
    } finally {
      setRowBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-xl" data-job-page={job.id}>
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 inline-flex min-h-12 items-center gap-1 px-2 text-base font-semibold"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden /> Back
      </button>

      <div className="mt-1 flex items-start justify-between gap-3">
        <h1 className="min-w-0 text-3xl font-bold break-words">
          <CustomerName
            customer={customerRef({ name: job.name, phone: job.phone, email: job.email })}
            {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
            disabled={offline}
          />
        </h1>
        <CallButton name={job.name} phone={job.phone} />
      </div>
      <p className="mt-1 text-xl break-words">{job.vehicle ?? "Vehicle not given"}</p>
      {joinLine(job) && (
        <p
          role="note"
          data-job-joined={job.joined?.car}
          className={`mt-1 text-base break-words ${job.joined?.car === "same" ? "text-section-dark-fg/70" : "font-semibold text-star-gold"}`}
        >
          {joinLine(job)}
        </p>
      )}
      <p className="text-lg break-words text-section-dark-fg/80">
        {job.service ?? "Work not given"}
      </p>
      {job.scheduledStart && (
        <p className="text-base text-section-dark-fg/70">
          Booked for {day(job.scheduledStart)} at {timeOfDay(Date.parse(job.scheduledStart))}
        </p>
      )}

      <section
        className="mt-5 rounded-2xl border-2 border-border-dark p-4"
        aria-label="Where the car is"
      >
        <p className="text-sm font-bold tracking-wide text-section-dark-fg/70 uppercase">Now</p>
        <p className="text-2xl font-bold" data-job-status={status}>
          {JOB_STATUS_LABEL[status]}
        </p>
        {next && (
          <>
            <button
              type="button"
              onClick={step}
              disabled={offline || stepBusy}
              className={`${big} mt-3 border-2 border-section-dark-fg`}
            >
              {stepBusy ? "Saving…" : NEXT_STEP_LABEL[next]}
            </button>
            <p className="mt-2 text-sm break-words text-section-dark-fg/70" data-step-note>
              {stepNote(next, job, texts, settings.reviewUrl)}
            </p>
          </>
        )}
        {stepNoteAfter && (
          <p role="status" className="mt-2 text-base font-semibold">
            {stepNoteAfter}
          </p>
        )}
      </section>

      <section
        className="mt-4 rounded-2xl border-2 border-border-dark p-4"
        aria-label="Money on this job"
      >
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-lg">
          <dt>Total</dt>
          <dd className="text-right font-bold tabular-nums" data-total>
            {totalCents === null ? "Not known" : formatCents(totalCents)}
          </dd>
          <dt>Taken so far</dt>
          <dd className="text-right font-bold tabular-nums" data-taken>
            {formatCents(ledger.takenCents)}
          </dd>
          <dt className="text-xl font-bold">Still owed</dt>
          <dd className="text-right text-2xl font-bold tabular-nums" data-owed>
            {ledger.owedCents === null ? "Not known" : formatCents(ledger.owedCents)}
          </dd>
        </dl>
        {totalNote && <p className="mt-2 text-base text-section-dark-fg/70">{totalNote}</p>}
        {ledger.overCents > 0 && (
          <p className="mt-2 text-base font-semibold">
            {formatCents(ledger.overCents)} more than the total has been taken.
          </p>
        )}
        {ledger.takenCents !== ledger.inWaveCents && (
          <p className="mt-2 text-base font-semibold text-red" data-not-in-wave>
            {formatCents(ledger.takenCents - ledger.inWaveCents)} of that isn't in Wave yet.
          </p>
        )}
        {askLine(ask) && (
          <p className="mt-3 rounded-xl bg-star-gold/10 p-3 text-lg font-bold" data-ask={ask?.why}>
            {askLine(ask)}
          </p>
        )}
        <button
          type="button"
          onClick={() => setPaying(true)}
          disabled={offline}
          className={`${big} mt-3 bg-star-gold text-black`}
        >
          Take payment
        </button>
        {!writesOn && (
          <p className="mt-2 text-sm text-section-dark-fg/70">
            Saving to Wave isn't switched on yet. A payment you record is kept here and marked not
            saved until it is.
          </p>
        )}
        {offline && (
          <p className="mt-2 text-sm text-section-dark-fg/70">
            Offline: payments can't be recorded.
          </p>
        )}
      </section>

      {unreadNotices.length > 0 && (
        <p className="mt-4 flex items-start gap-2 rounded-2xl border-2 border-red p-4 text-base font-semibold">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red" aria-hidden />
          <span className="min-w-0">
            Wave says money came in on this job, but the amount couldn't be read, so it isn't
            counted above. Check this job in Wave.
          </span>
        </p>
      )}

      {events.length > 0 && (
        <section className="mt-6" aria-labelledby="job-money">
          <h2 id="job-money" className="text-xl font-bold">
            Money taken
          </h2>
          <ul className="mt-2 space-y-3">
            {events.map((e) => {
              const undone = reversedIds.has(e.id);
              // Interrupted mid-save: not in flight any more, and nothing will move it on.
              const stuck = !undone && stuckSaving(e, now);
              // A taken-back row counts too: Wave may still hold the payment.
              const needsHim =
                !undone && (e.writeState === "not_saved" || e.writeState === "unsure" || stuck);
              return (
                <li
                  key={e.id}
                  data-money-event={e.id}
                  className={`rounded-2xl border-2 p-4 ${needsHim && e.writeState === "not_saved" ? "border-red" : "border-border-dark"} ${undone ? "opacity-60" : ""}`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-xl font-bold tabular-nums">
                      {e.amountCents < 0 ? "−" : ""}
                      {formatCents(Math.abs(e.amountCents))}
                    </p>
                    <p className="text-base text-section-dark-fg/70">
                      {METHOD_LABEL[e.method]} · {day(e.takenAt)},{" "}
                      {timeOfDay(Date.parse(e.takenAt))}
                    </p>
                  </div>
                  <div className="mt-1">
                    {undone ? (
                      <span className="text-base text-section-dark-fg/70">
                        Entered wrong, taken back
                      </span>
                    ) : (
                      <StateLine e={e} stuck={stuck} />
                    )}
                  </div>
                  {stuck ? (
                    <p className="mt-1 text-base break-words" data-stuck-saving>
                      {e.reverses
                        ? "This didn't finish. It's taken back on this job, but the app doesn't know whether Wave let go of the payment. Tap Check again."
                        : STUCK_NOTE}
                    </p>
                  ) : (
                    needsHim &&
                    e.failure && (
                      <p className="mt-1 text-base break-words">
                        {e.reverses
                          ? reversalFailureLine(e.failure)
                          : failureLine(e.failure, writesOn)}
                      </p>
                    )
                  )}
                  {needsHim && (
                    <button
                      type="button"
                      onClick={() => retry(e)}
                      disabled={offline || rowBusy === e.id}
                      className={`${big} mt-3 border-2 border-section-dark-fg`}
                    >
                      {rowBusy === e.id
                        ? "Checking…"
                        : e.writeState === "unsure" || stuck
                          ? "Check again"
                          : e.reverses
                            ? "Retry taking it out of Wave"
                            : "Retry saving to Wave"}
                    </button>
                  )}
                  {rowNote?.id === e.id && (
                    <p className="mt-2 text-base font-semibold">{rowNote.text}</p>
                  )}
                  {reversalOf(e, events) && e.writeState !== "saving" && (
                    <button
                      type="button"
                      onClick={() => setUndoing(e)}
                      disabled={offline}
                      className="mt-2 min-h-12 text-sm text-section-dark-fg/60 underline"
                    >
                      Entered wrong?
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <Photos photos={photos} offline={offline} add={actions.addPhoto} />

      {paying && (
        <TakePaymentSheet
          job={job}
          suggestedCents={ask?.cents ?? ledger.owedCents ?? null}
          why={ask?.why ?? null}
          accounts={settings.accounts}
          take={actions.takePayment}
          retry={actions.retry}
          onClose={() => setPaying(false)}
        />
      )}
      {undoing && <UndoSheet e={undoing} undo={actions.undo} onClose={() => setUndoing(null)} />}
    </div>
  );
}

function TakePaymentSheet({
  job,
  suggestedCents,
  why,
  accounts,
  take,
  retry,
  onClose,
}: {
  /** Which Wave account each way of paying lands in; null is not chosen yet. */
  accounts: CollectionSettings["accounts"];
  job: Job;
  suggestedCents: number | null;
  why: "deposit" | "full" | "balance" | null;
  take: JobActions["takePayment"];
  retry: JobActions["retry"];
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(suggestedCents ? (suggestedCents / 100).toFixed(2) : "");
  const [method, setMethod] = useState<PayMethod | null>(null);
  // One id for this sheet: a double tap or a resend is the same payment, never a second one.
  const eventId = useRef(crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MoneyEvent | null>(null);
  const [lost, setLost] = useState(false);
  const cents = parseAmount(amount);
  const label =
    why === "deposit"
      ? "Deposit"
      : why === "balance"
        ? "Balance"
        : why === "full"
          ? "Full amount"
          : "Amount";

  const save = async () => {
    if (cents === null || !method) return;
    setBusy(true);
    setLost(false);
    try {
      setResult(await take({ eventId: eventId.current, amountCents: cents, method }));
    } catch {
      // No answer: we can't say whether it was recorded. Same id, so trying again is safe.
      setLost(true);
    } finally {
      setBusy(false);
    }
  };
  const again = async () => {
    if (!result) return;
    setBusy(true);
    try {
      setResult(await retry(result.id));
    } catch {
      setLost(true);
    } finally {
      setBusy(false);
    }
  };

  if (result)
    return (
      <BottomSheet open title="Payment" onClose={onClose}>
        <div data-payment-result={result.writeState}>
          <p className="text-3xl font-bold tabular-nums">{formatCents(result.amountCents)}</p>
          <p className="text-lg">
            {METHOD_LABEL[result.method]} from {job.name}
          </p>
          <div className="mt-3">
            <StateLine e={result} />
          </div>
          {result.writeState === "saved" && (
            <p className="mt-2 text-base text-section-dark-fg/80">
              It's on this job and in your books.
            </p>
          )}
          {(result.writeState === "not_saved" || result.writeState === "unsure") && (
            <>
              <p className="mt-2 text-base break-words">{result.failure}</p>
              <p className="mt-2 text-base text-section-dark-fg/80">
                The payment is recorded on this job and stays on Today until it's in Wave. Don't
                enter it again.
              </p>
              <button
                type="button"
                onClick={again}
                disabled={busy}
                className={`${big} mt-3 border-2 border-section-dark-fg`}
              >
                {busy
                  ? "Checking…"
                  : result.writeState === "unsure"
                    ? "Check again"
                    : "Retry saving to Wave"}
              </button>
            </>
          )}
          {lost && (
            <p className="mt-2 text-base font-semibold">
              Couldn't reach the app. Check your signal.
            </p>
          )}
          <button type="button" onClick={onClose} className={`${big} mt-3 bg-star-gold text-black`}>
            Done
          </button>
        </div>
      </BottomSheet>
    );

  return (
    <BottomSheet open title={`Take payment from ${job.name}`} onClose={onClose}>
      <label className="block text-base font-semibold" htmlFor="pay-amount">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <span className="text-2xl font-bold" aria-hidden>
          $
        </span>
        <input
          id="pay-amount"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          disabled={busy}
          className="min-h-14 w-full min-w-0 rounded-xl border-2 border-border-dark bg-owner-field px-3 text-2xl font-bold text-section-dark-fg tabular-nums"
        />
      </div>
      {suggestedCents === null && (
        <p className="mt-1 text-sm text-section-dark-fg/70">
          This job's total isn't known, so no amount is filled in.
        </p>
      )}
      <div role="group" aria-label="How they paid" className="mt-4 grid grid-cols-2 gap-3">
        {PAY_METHODS.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={method === m}
            onClick={() => setMethod(m)}
            disabled={busy}
            className={`min-h-16 rounded-xl border-2 text-xl font-bold ${method === m ? "border-star-gold bg-star-gold text-black" : "border-border-dark"}`}
          >
            {METHOD_LABEL[m]}
            {!accounts[m] && (
              <span className="block text-sm font-semibold">No Wave account yet</span>
            )}
          </button>
        ))}
      </div>
      {method && accountUnsetNote(method, accounts) && (
        <p role="status" data-account-unset className="mt-3 text-base font-semibold text-star-gold">
          {accountUnsetNote(method, accounts)}
        </p>
      )}
      {lost && (
        <p role="alert" className="mt-3 text-base font-semibold">
          No answer, so it's not clear this was recorded. Tap Save again: it can't be counted twice.
        </p>
      )}
      <button
        type="button"
        onClick={save}
        disabled={busy || cents === null || !method}
        className={`${big} mt-4 bg-star-gold text-black`}
      >
        {busy
          ? "Saving…"
          : cents !== null && method
            ? `Save ${formatCents(cents)} ${METHOD_LABEL[method].toLowerCase()}`
            : "Save"}
      </button>
    </BottomSheet>
  );
}

function UndoSheet({
  e,
  undo,
  onClose,
}: {
  e: MoneyEvent;
  undo: JobActions["undo"];
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  /** Recorded here, but Wave did not let go: said plainly, never passed off as done. */
  const [stillInWave, setStillInWave] = useState<string | null>(null);
  if (stillInWave)
    return (
      <BottomSheet open title="Still in Wave" onClose={onClose}>
        <p role="alert" className="text-lg font-semibold" data-removal-note>
          {stillInWave}
        </p>
        <button
          type="button"
          onClick={onClose}
          className={`${big} mt-4 border-2 border-border-dark`}
        >
          OK
        </button>
      </BottomSheet>
    );
  return (
    <BottomSheet open title="Entered wrong?" onClose={onClose}>
      <p className="text-lg">
        This takes back the {formatCents(e.amountCents)} {METHOD_LABEL[e.method].toLowerCase()}{" "}
        payment
        {e.writeState === "saved" ? ", here and in Wave" : ""}. Both lines stay on the job so the
        record shows what happened.
      </p>
      {note && (
        <p role="alert" className="mt-3 text-base font-semibold">
          {note}
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setNote(null);
          try {
            const out = await undo(e.id);
            if (!out.ok) setNote(out.reason);
            else {
              const left = removalNote(out.wave);
              if (left) setStillInWave(left);
              else onClose();
            }
          } catch {
            setNote("Couldn't reach the app. Check your signal and try again.");
          } finally {
            setBusy(false);
          }
        }}
        className={`${big} mt-4 border-2 border-red`}
      >
        {busy ? "Working…" : `Take back ${formatCents(e.amountCents)}`}
      </button>
      <button type="button" onClick={onClose} className={`${big} mt-3 border-2 border-border-dark`}>
        Leave it
      </button>
    </BottomSheet>
  );
}

function Photos({
  photos,
  offline,
  add,
}: {
  photos: JobPhoto[];
  offline: boolean;
  add: JobActions["addPhoto"];
}) {
  const [busy, setBusy] = useState<"before" | "after" | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <section className="mt-6" aria-labelledby="job-photos">
      <h2 id="job-photos" className="text-xl font-bold">
        Photos
      </h2>
      <div className="mt-2 grid grid-cols-2 gap-3">
        {(["before", "after"] as const).map((kind) => {
          const mine = photos.filter((p) => p.kind === kind);
          return (
            <div key={kind} className="min-w-0">
              <label
                className={`flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-border-dark px-3 text-lg font-bold ${offline || busy ? "opacity-50" : ""}`}
              >
                <Camera className="h-5 w-5 shrink-0" aria-hidden />
                {busy === kind ? "Saving…" : kind === "before" ? "Before" : "After"}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  aria-label={kind === "before" ? "Add a before photo" : "Add an after photo"}
                  disabled={offline || busy !== null}
                  onChange={async (ev) => {
                    const file = ev.target.files?.[0];
                    ev.target.value = "";
                    if (!file) return;
                    setBusy(kind);
                    setFailed(false);
                    try {
                      await add(kind, file);
                    } catch {
                      setFailed(true);
                    } finally {
                      setBusy(null);
                    }
                  }}
                />
              </label>
              <p className="mt-1 text-sm text-section-dark-fg/70">
                {mine.length === 0
                  ? "None yet"
                  : `${mine.length} ${mine.length === 1 ? "photo" : "photos"}`}
              </p>
              <ul className="mt-1 grid grid-cols-2 gap-2">
                {mine.map((p) => (
                  <li key={p.id}>
                    {p.url ? (
                      <img
                        src={p.url}
                        alt={`${kind === "before" ? "Before" : "After"} photo`}
                        loading="lazy"
                        className="aspect-square w-full rounded-lg object-cover"
                      />
                    ) : (
                      <span className="flex aspect-square items-center justify-center rounded-lg border border-border-dark text-xs text-section-dark-fg/60">
                        Can't show
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {failed && (
        <p role="alert" className="mt-2 text-base font-semibold">
          That photo didn't save. Try again.
        </p>
      )}
    </section>
  );
}
