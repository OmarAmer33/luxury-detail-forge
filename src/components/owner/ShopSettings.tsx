// Account screen: services on hold and the days the shop is closed.
// Both change what the website and the quote builder allow, so each control
// says what it does, and nothing here contacts a customer.
import { useState } from "react";
import { CalendarOff, PauseCircle } from "lucide-react";
import type { ClosedDate } from "@/lib/closed-dates";
import type { ServiceHold } from "@/lib/owner/holds";
import { BigButton } from "./OwnerShell";

const fieldClass =
  "min-h-12 w-full min-w-0 rounded-xl border-2 border-app-line bg-app-surface px-3 text-lg text-app-text";

function dayLabel(c: ClosedDate): string {
  const d = new Date(`${c.date}T12:00:00Z`);
  const text = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    ...(c.everyYear ? {} : { year: "numeric", weekday: "short" }),
  }).format(d);
  return c.everyYear ? `${text}, every year` : text;
}

export function ShopSettings({
  holds,
  closed,
  status,
  offline = false,
  busy = false,
  failed,
  onSetHold,
  onAddClosed,
  onRemoveClosed,
}: {
  holds: ServiceHold[];
  closed: ClosedDate[];
  status: "loading" | "ok" | "failed";
  offline?: boolean;
  busy?: boolean;
  /** What the last change that didn't go through was, in plain words. */
  failed?: string | null;
  onSetHold: (name: string, onHold: boolean) => void;
  onAddClosed: (day: { date: string; everyYear: boolean; reason: string }) => void;
  onRemoveClosed: (date: string) => void;
}) {
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [everyYear, setEveryYear] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const locked = offline || busy;
  if (status === "loading")
    return <p className="text-base text-app-muted">Loading your shop settings…</p>;
  if (status === "failed")
    return (
      <p role="status" className="rounded-2xl border-2 border-app-line p-4 text-base">
        Couldn't load services on hold and closed days. Pull down to try again.
      </p>
    );
  return (
    <>
      <section className="rounded-2xl border-2 border-app-line p-4" aria-labelledby="on-hold">
        <h2 id="on-hold" className="flex items-center gap-2 text-xl font-bold">
          <PauseCircle className="h-6 w-6 shrink-0 text-app-gold-text" aria-hidden /> Services on
          hold
        </h2>
        <p className="mt-1 text-base text-app-muted">
          A service on hold can't be put on a quote. Nothing already quoted or invoiced changes.
        </p>
        <ul className="mt-3 flex flex-col gap-3">
          {holds.map((h) => (
            <li key={h.name} data-hold={h.name} className="border-t border-app-line pt-3">
              <p className="text-lg font-bold break-words">{h.name}</p>
              <p className="text-base font-semibold">
                {h.onHold ? "On hold — can't be quoted" : "On — can be quoted"}
              </p>
              {h.onHold && <p className="text-base text-app-muted">{h.reason}</p>}
              {asking === h.name ? (
                <div className="mt-2 flex flex-col gap-2">
                  <p className="text-base">
                    {h.onHold
                      ? `Switch ${h.name} back on? You'll be able to quote it again straight away.`
                      : `Put ${h.name} on hold? You won't be able to quote it until you switch it back on.`}
                  </p>
                  <BigButton
                    disabled={locked}
                    onClick={() => {
                      onSetHold(h.name, !h.onHold);
                      setAsking(null);
                    }}
                  >
                    {h.onHold ? "Yes, switch it back on" : "Yes, put it on hold"}
                  </BigButton>
                  <BigButton variant="ghost" onClick={() => setAsking(null)}>
                    Leave it
                  </BigButton>
                </div>
              ) : (
                <BigButton
                  variant="ghost"
                  className="mt-2"
                  disabled={locked}
                  onClick={() => setAsking(h.name)}
                >
                  {h.onHold ? "Switch back on" : "Put on hold"}
                </BigButton>
              )}
            </li>
          ))}
          {holds.length === 0 && <li className="text-base">No service is on hold.</li>}
        </ul>
      </section>

      <section className="rounded-2xl border-2 border-app-line p-4" aria-labelledby="closed-days">
        <h2 id="closed-days" className="flex items-center gap-2 text-xl font-bold">
          <CalendarOff className="h-6 w-6 shrink-0 text-app-gold-text" aria-hidden /> Closed days
        </h2>
        <p className="mt-1 text-base text-app-muted">
          The website won't offer these days for booking. Sundays are always closed. Jobs already
          booked on a day are not moved or cancelled.
        </p>
        <ul className="mt-3 flex flex-col gap-2">
          {closed.map((c) => (
            <li
              key={c.date}
              data-closed-day={c.date}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-app-line pt-2"
            >
              <div className="min-w-0">
                <p className="text-lg font-bold break-words">{dayLabel(c)}</p>
                {c.reason && <p className="text-base text-app-muted">{c.reason}</p>}
              </div>
              <button
                type="button"
                disabled={locked}
                aria-label={
                  asking === `day:${c.date}`
                    ? `Yes, let customers book ${dayLabel(c)}`
                    : `Open ${dayLabel(c)} for booking again`
                }
                onClick={() => {
                  if (asking !== `day:${c.date}`) return setAsking(`day:${c.date}`);
                  onRemoveClosed(c.date);
                  setAsking(null);
                }}
                className="min-h-12 shrink-0 rounded-xl border-2 border-app-line px-3 text-base font-semibold disabled:opacity-50"
              >
                {asking === `day:${c.date}` ? "Yes, open it" : "Open it"}
              </button>
              {asking === `day:${c.date}` && (
                <p className="col-span-2 text-base">
                  Customers will be able to book this day on the website. Tap again to open it.
                </p>
              )}
            </li>
          ))}
          {closed.length === 0 && (
            <li className="text-base">No closed days listed. Only Sundays are closed.</li>
          )}
        </ul>
        <div className="mt-4 flex flex-col gap-2 border-t border-app-line pt-3">
          <label className="flex flex-col gap-1 text-base" htmlFor="closed-date">
            Close another day
            <input
              id="closed-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-base" htmlFor="closed-reason">
            What for (optional)
            <input
              id="closed-reason"
              value={reason}
              maxLength={80}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Thanksgiving"
              className={fieldClass}
            />
          </label>
          <label className="flex min-h-12 items-center gap-3 text-base">
            <input
              type="checkbox"
              checked={everyYear}
              onChange={(e) => setEveryYear(e.target.checked)}
              className="h-6 w-6 shrink-0"
            />
            Closed on this date every year
          </label>
          {/* No day picked, nothing to close: the button appears with the day, not greyed before it. */}
          {date ? (
            <BigButton
              disabled={locked}
              onClick={() => {
                onAddClosed({ date, everyYear, reason: reason.trim() });
                setDate("");
                setReason("");
                setEveryYear(false);
              }}
            >
              Close this day
            </BigButton>
          ) : (
            <p className="text-base font-semibold">Pick a day above to close it.</p>
          )}
          <p className="text-sm text-app-muted">
            Changes the website's booking form. Sends nothing to anyone.
          </p>
        </div>
      </section>
      {offline && (
        <p role="status" className="text-base">
          You're offline, so these can't be changed right now.
        </p>
      )}
      {failed && (
        <p role="alert" className="text-base text-app-red-text">
          {failed}
        </p>
      )}
    </>
  );
}
