import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { OwnerRequest } from "@/lib/owner/types";
import {
  CALENDAR_KEY_SEEN,
  CALENDAR_MODE_KEY,
  calendarAxis,
  calendarDay,
  calendarHeading,
  calendarOpenAt,
  jumpToNowLabel,
  requestsForDay,
  segmentDisplayEnd,
  segmentsForDay,
  workingDays,
  type CalendarMode,
} from "@/lib/owner/calendar";
import { addDays, closingMinutes, formatMinutes, nyWall, timeOfDay } from "@/lib/owner/time";
import { PullToRefresh } from "./PullToRefresh";
import { slotState } from "@/lib/owner/urgency";
import { BottomSheet, BigButton } from "./OwnerShell";
import {
  RequestSheet,
  fmtSlot,
  textCaption,
  type RequestActions,
  type SheetKind,
} from "./RequestsView";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { customerRef, type CustomerRef } from "@/lib/owner/customer";
import { DeclineUndoBar, useUndoableDecline } from "./DeclineUndo";

const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
const control =
  "min-h-12 rounded-xl border border-app-line px-3 text-sm font-bold aria-pressed:border-app-text aria-pressed:bg-app-text/10";
/** Below this the hours box is no use, so the page is allowed to scroll instead. */
const HOURS_MIN_PX = 192;
/** What the blocks mean: above the grid until he says he has it, and always under it. */
const KEY_TEXT =
  "Solid blocks are booked. Dashed ones are requests: not booked, and not holding time. Times are shop time. Tap a day for a closer look.";

export function CalendarView({
  jobs,
  requests: allRequests,
  date,
  mode,
  now,
  fetchedAt,
  status,
  offline,
  actions,
  onChange,
  onRefresh,
  onOpenCustomer,
}: {
  onOpenCustomer?: (customer: CustomerRef) => void;
  jobs?: OwnerRequest[];
  requests?: OwnerRequest[];
  date: string;
  mode?: CalendarMode;
  now: number;
  fetchedAt: number | null;
  status: "pending" | "error" | "success";
  offline: boolean;
  actions: RequestActions;
  onChange: (date: string, mode: CalendarMode) => void;
  onRefresh: () => Promise<unknown> | void;
}) {
  const selectedMode = mode ?? "week";
  const [clock, setClock] = useState(now);
  useEffect(() => {
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const selectedDay = calendarDay(date);
  // Hidden until the device says he has not seen it, so a daily user never gets a flash of it.
  const [keySeen, setKeySeen] = useState(true);
  useEffect(() => {
    try {
      setKeySeen(localStorage.getItem(CALENDAR_KEY_SEEN) === "1");
    } catch {
      setKeySeen(false);
    }
  }, []);
  const gotKey = () => {
    setKeySeen(true);
    try {
      localStorage.setItem(CALENDAR_KEY_SEEN, "1");
    } catch {
      /* shown again next time */
    }
  };
  const [detail, setDetail] = useState<{ r: OwnerRequest; pending: boolean } | null>(null);
  const [sheet, setSheet] = useState<{ r: OwnerRequest; kind: SheetKind } | null>(null);
  const undo = useUndoableDecline(actions);
  const requests = allRequests?.filter((r) => !undo.hides(r.id));
  useEffect(() => {
    if (mode) return;
    try {
      if (localStorage.getItem(CALENDAR_MODE_KEY) === "day") onChange(selectedDay, "day");
    } catch {
      /* default week */
    }
  }, [mode, selectedDay, onChange]);
  const change = (day: string, next: CalendarMode) => {
    try {
      localStorage.setItem(CALENDAR_MODE_KEY, next);
    } catch {
      /* still usable */
    }
    onChange(calendarDay(day), next);
  };
  const days = selectedMode === "week" ? workingDays(date) : [selectedDay];
  const wall = nyWall(clock);
  const today = wall.date;
  // Arrows step by what he is looking at: a day in Day, a week in Week.
  const step = selectedMode === "day" ? 1 : 7;
  const unit = selectedMode === "day" ? "day" : "week";
  const jump = jumpToNowLabel(selectedDay, selectedMode, today);
  const axis = calendarAxis(jobs ?? [], days);
  const pixels = 96 / 60; // 30-minute jobs remain 48px; every duration has the same scale.
  const height = (axis.end - axis.start) * pixels;
  // The line at the current time, drawn only on today and only inside the hours shown.
  const nowTop =
    wall.minutes >= axis.start && wall.minutes <= axis.end
      ? (wall.minutes - axis.start) * pixels
      : null;
  const showsToday = days.includes(today);
  const loaded = status === "success" && !!jobs && !!allRequests;
  const root = useRef<HTMLDivElement>(null);
  const hours = useRef<HTMLDivElement>(null);
  // The hours are their own scroller, so the page stays at its top with the switch, the
  // date and Day/Week in sight. The box takes what is left of the screen: measured, because
  // what sits above it (a notice, the first-time note, the pull line) comes and goes.
  const [hoursHeight, setHoursHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const box = hours.current;
    const page = box?.closest<HTMLElement>("[data-owner-scroll]");
    if (!box || !page) return;
    const measure = () => {
      const top =
        box.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop;
      const below = parseFloat(getComputedStyle(page).paddingBottom) || 0;
      const next = Math.max(HOURS_MIN_PX, Math.floor(page.clientHeight - top - below));
      setHoursHeight((was) => (was === next ? was : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(page);
    for (const child of page.children) watch.observe(child);
    return () => watch.disconnect();
  }, [loaded]);
  // Showing today: the hours open at the current time with an hour before it. Any other
  // day opens at the start of the working day. Runs when the grid first appears and when
  // he moves to another day or view, never on a clock tick or a reload, so it cannot pull
  // the hours out from under his thumb.
  useLayoutEffect(() => {
    const box = hours.current;
    if (!loaded || !box) return;
    const column = box.querySelector<HTMLElement>("[data-calendar-day]");
    const lead = showsToday ? calendarOpenAt(nyWall(Date.now()).minutes, axis) : null;
    if (!column || lead === null) {
      box.scrollTop = 0;
      return;
    }
    const gridTop =
      column.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = Math.max(0, gridTop + (lead - axis.start) * pixels - 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, showsToday, selectedDay, selectedMode]);
  // Whether the top of the hours box, where unbooked requests sit, has been scrolled away.
  const [hoursScrolled, setHoursScrolled] = useState(false);
  const unbooked = days.reduce((n, d) => n + requestsForDay(requests ?? [], d).length, 0);
  const anyUnbooked = days.some((d) => requestsForDay(requests ?? [], d).length > 0);
  const label = calendarHeading(selectedDay, selectedMode, today);
  const columns = { gridTemplateColumns: `34px repeat(${days.length}, minmax(0,1fr))` };
  const ticks = Array.from(
    { length: Math.floor((axis.end - axis.start) / 60) + 1 },
    (_, i) => axis.start + i * 60,
  );
  return (
    <PullToRefresh fetchedAt={fetchedAt} onRefresh={() => (offline ? undefined : onRefresh())}>
      <div ref={root} className="mx-auto flex max-w-4xl flex-col gap-3">
        <header className="flex flex-col gap-2">
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
            <button
              className={control}
              aria-label={`Previous ${unit}`}
              onClick={() => change(addDays(selectedDay, -step), selectedMode)}
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <h1
              data-calendar-heading
              aria-live="polite"
              className={`truncate text-center font-lead leading-none font-extrabold ${label.length > 13 ? "text-xl" : "text-[26px]"}`}
            >
              {label}
            </h1>
            <button
              className={control}
              aria-label={`Next ${unit}`}
              onClick={() => change(addDays(selectedDay, step), selectedMode)}
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className={control}
              aria-pressed={selectedMode === "day"}
              onClick={() => change(selectedDay, "day")}
            >
              Day
            </button>
            <button
              className={control}
              aria-pressed={selectedMode === "week"}
              onClick={() => change(date, "week")}
            >
              Week
            </button>
            {/* Always in sight, and in this row so it costs the hours no height. The requests
                themselves sit at the top of the hours, under their day; once the hours have
                moved on, this becomes the way back to them. */}
            {loaded &&
              (anyUnbooked && hoursScrolled ? (
                <button
                  type="button"
                  data-calendar-unbooked
                  className="min-h-12 min-w-0 flex-1 px-1 text-left text-xs leading-tight font-semibold text-app-muted underline underline-offset-4"
                  onClick={() => hours.current?.scrollTo({ top: 0 })}
                >
                  Not booked: {unbooked}. Show
                </button>
              ) : (
                <p
                  data-calendar-unbooked
                  className="flex min-h-12 min-w-0 flex-1 items-center px-1 text-xs leading-tight font-semibold text-app-muted"
                >
                  Not booked: {anyUnbooked ? unbooked : `none this ${unit}`}
                </p>
              ))}
            {/* Only while it would move him. Last in the row, so nothing shifts when it comes and goes. */}
            {jump && (
              <button
                data-calendar-jump
                className={`${control} ml-auto`}
                onClick={() => change(today, selectedMode)}
              >
                {jump}
              </button>
            )}
          </div>
        </header>
        {!keySeen && (
          <div
            data-calendar-key
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-app-line bg-app-surface p-3"
          >
            <p className="text-sm text-app-muted">{KEY_TEXT}</p>
            <button className={`${control} shrink-0`} onClick={gotKey}>
              Got it
            </button>
          </div>
        )}
        {status === "pending" && (
          <p role="status">
            {offline ? "Offline — this week is not loaded." : "Loading this week…"}
          </p>
        )}
        {status === "error" && (
          <p role="alert" className="text-app-red-text">
            Couldn't load this week. Pull down to try again.
          </p>
        )}
        {status === "success" && jobs && requests && (
          <div>
            {/* Outside the hours box, so the day names stay put while the hours move under them. */}
            <div data-calendar-days className="grid gap-px bg-app-bg" style={columns}>
              <div />
              {days.map((day) =>
                selectedMode === "week" ? (
                  <button
                    key={day}
                    className={`min-h-11 min-w-0 rounded-t-lg text-center text-sm leading-tight font-bold ${day === today ? "bg-app-text text-app-bg" : "bg-app-surface"}`}
                    aria-label={`Open ${dateLabel(day, { weekday: "long", month: "long", day: "numeric" })}${day === today ? ", today" : ""}`}
                    onClick={() => change(day, "day")}
                  >
                    <span className="block">{dateLabel(day, { weekday: "short" })}</span>
                    <span className="block">{dateLabel(day, { day: "numeric" })}</span>
                  </button>
                ) : (
                  // Already the open day: a name to keep in sight, not a button that would do nothing.
                  <p
                    key={day}
                    className={`flex min-h-8 min-w-0 items-center justify-center rounded-t-lg text-sm font-bold ${day === today ? "bg-app-text text-app-bg" : "bg-app-surface"}`}
                  >
                    {dateLabel(day, { weekday: "short" })} {dateLabel(day, { day: "numeric" })}
                    {day === today ? " · Today" : ""}
                  </p>
                ),
              )}
            </div>
            {/* The hours: their own scroller. overscroll-contain keeps a drag that reaches
                either end from moving the page; the bar is hidden so the columns line up
                with the day names above on every browser. */}
            <div
              ref={hours}
              data-calendar-hours
              data-inner-scroll
              onScroll={(e) => {
                const moved = e.currentTarget.scrollTop > 4;
                setHoursScrolled((was) => (was === moved ? was : moved));
              }}
              className="overflow-y-auto overscroll-contain border-y border-app-line [scrollbar-width:none]"
              style={{ height: hoursHeight ?? HOURS_MIN_PX }}
            >
              <div className="grid gap-px pt-2" style={columns}>
                {anyUnbooked && <span aria-hidden />}
                {anyUnbooked &&
                  days.map((day) => (
                    <div
                      key={day}
                      className="min-w-0 border-b border-app-line pb-3 pt-1"
                      aria-label={`Requests for ${day}`}
                    >
                      {requestsForDay(requests, day).map((r) => (
                        <button
                          key={r.id}
                          data-calendar-request={r.id}
                          onClick={() => setDetail({ r, pending: true })}
                          className="mb-1 flex min-h-12 w-full min-w-0 flex-col rounded-lg border-2 border-dashed border-app-line bg-app-bg p-1 text-left text-[10px] text-app-text"
                          aria-label={`${slotState(r.startTime, clock) === "past" ? "Missed request" : "Not booked"}: ${r.name}, ${fmtSlot(r.startTime)}, ${r.service}`}
                        >
                          <span className="font-bold text-app-muted">
                            {slotState(r.startTime, clock) === "past" ? "Missed" : "Asked"}
                          </span>
                          <span>{timeOfDay(Date.parse(r.startTime))}</span>
                          <span className="w-full truncate">{r.name.split(" ")[0]}</span>
                        </button>
                      ))}
                      {requestsForDay(requests, day).length === 0 && (
                        <span className="block text-center text-app-muted">—</span>
                      )}
                    </div>
                  ))}
                <div className="relative" style={{ height }} aria-hidden>
                  {ticks.map((t) => (
                    <span
                      key={t}
                      className="absolute -translate-y-1.5 text-[11px] text-app-muted"
                      style={{ top: (t - axis.start) * pixels }}
                    >
                      {formatMinutes(t).replace(":00", "").replace(" AM", "a").replace(" PM", "p")}
                    </span>
                  ))}
                </div>
                {days.map((day) => {
                  const segments = segmentsForDay(jobs, day);
                  const close = closingMinutes(day) ?? 1440;
                  return (
                    <div
                      key={day}
                      data-calendar-day={day}
                      className={`relative min-w-0 border-l border-app-line ${day === today ? "bg-app-text/5" : "bg-app-surface/30"}`}
                      style={{ height }}
                    >
                      {ticks.map((t) => (
                        <div
                          key={t}
                          className="absolute w-full border-t border-app-line"
                          style={{ top: (t - axis.start) * pixels }}
                        />
                      ))}
                      {close < axis.end && (
                        <div
                          className="absolute inset-x-0 bg-app-text/5 text-center text-[10px] text-app-muted"
                          style={{
                            top: (close - axis.start) * pixels,
                            height: (axis.end - close) * pixels,
                          }}
                        >
                          Closed
                        </div>
                      )}
                      {segments.map((s) => {
                        const a = Math.max(axis.start, s.start),
                          b = Math.min(axis.end, segmentDisplayEnd(day, s));
                        if (b <= a) return null;
                        return (
                          <button
                            key={s.job.id}
                            data-calendar-job={s.job.id}
                            className="absolute flex flex-col items-start justify-start overflow-clip rounded-lg border-2 border-app-text/60 bg-app-surface p-1 text-left text-app-text"
                            style={{
                              top: (a - axis.start) * pixels,
                              height: (b - a) * pixels,
                              left: `${(s.lane * 100) / s.lanes}%`,
                              width: `${100 / s.lanes}%`,
                            }}
                            aria-label={`Booked: ${s.job.name}, ${s.job.vehicle ?? "Vehicle not given"}, ${s.job.service}, ${fmtSlot(s.job.startTime)} to ${fmtSlot(s.job.endTime)}`}
                            onClick={() => setDetail({ r: s.job, pending: false })}
                          >
                            {/* The words ride down with the hours, so a
                              job he is in the middle of still says whose it is. */}
                            <span className="sticky top-1 block w-full min-w-0">
                              <span
                                className={`block font-bold ${selectedMode === "week" ? "text-[10px]" : "text-lg"}`}
                              >
                                {selectedMode === "week" ? s.job.name.split(" ")[0] : s.job.name}
                              </span>
                              <span
                                className={`block ${selectedMode === "week" ? "text-[10px]" : "text-sm"}`}
                              >
                                {selectedMode === "week"
                                  ? formatMinutes(a).replace(" AM", "a").replace(" PM", "p")
                                  : `${formatMinutes(a)} – ${formatMinutes(b)}`}
                              </span>
                              {selectedMode === "day" && (
                                <>
                                  <span className="block text-sm">{s.job.service}</span>
                                  <span className="block text-xs text-app-muted">
                                    {s.job.vehicle ?? "Vehicle not given"}
                                  </span>
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                      {nowTop !== null &&
                        showsToday &&
                        (day === today ? (
                          <div
                            data-calendar-now
                            className="pointer-events-none absolute inset-x-0 z-[5] h-0.5 -translate-y-px bg-app-red"
                            style={{ top: nowTop }}
                          >
                            <span className="absolute -top-[3px] -left-1 h-2 w-2 rounded-full bg-app-red" />
                            <span className="sr-only">Now, {formatMinutes(wall.minutes)}</span>
                          </div>
                        ) : (
                          <div
                            aria-hidden
                            className="pointer-events-none absolute inset-x-0 z-[5] border-t border-app-red/40"
                            style={{ top: nowTop }}
                          />
                        ))}
                      {/* Rides down with the hours, so an empty day says so wherever he is in it. */}
                      {!segments.length && (
                        <span
                          data-calendar-empty
                          className={`pointer-events-none sticky top-2 block px-1 pt-2 text-center text-app-muted ${selectedMode === "day" ? "text-sm" : "text-[10px]"}`}
                        >
                          {selectedMode === "day" ? "No confirmed jobs on this day." : "No jobs"}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              <p data-calendar-key-foot className="py-3 text-xs text-app-muted">
                {KEY_TEXT}
              </p>
            </div>
          </div>
        )}
        {detail && (
          <BottomSheet open title={detail.r.name} onClose={() => setDetail(null)}>
            <CustomerName
              customer={customerRef(detail.r)}
              {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
              disabled={offline}
              className="mb-3 text-xl"
            />
            <p className="mb-2 text-lg font-bold">
              {detail.pending
                ? slotState(detail.r.startTime, clock) === "past"
                  ? "Missed request — not booked"
                  : "Request — not booked"
                : "Confirmed job"}
            </p>
            <p className="mb-2">
              {detail.r.service} · {detail.r.vehicle ?? "Vehicle not given"}
            </p>
            <p className="mb-4">
              {fmtSlot(detail.r.startTime)}
              {!detail.pending && ` to ${fmtSlot(detail.r.endTime)}`}
            </p>
            <div className="mb-4 flex items-center gap-3">
              <CallButton name={detail.r.name} phone={detail.r.phone} />
              {detail.r.phone && <span className="font-semibold">Call {detail.r.name}</span>}
            </div>
            <div className="flex flex-col gap-3">
              {detail.pending && slotState(detail.r.startTime, clock) !== "past" && (
                <BigButton
                  disabled={offline}
                  onClick={() => {
                    setSheet({ r: detail.r, kind: "confirm" });
                    setDetail(null);
                  }}
                >
                  Confirm appointment
                </BigButton>
              )}
              {detail.pending && slotState(detail.r.startTime, clock) !== "past" && (
                <p className="-mt-2 text-sm text-app-muted">{textCaption(detail.r)}</p>
              )}
              <BigButton
                variant="ghost"
                disabled={offline}
                onClick={() => {
                  setSheet({ r: detail.r, kind: "reschedule" });
                  setDetail(null);
                }}
              >
                Reschedule appointment
              </BigButton>
              <p className="-mt-2 text-sm text-app-muted">{textCaption(detail.r)}</p>
              {detail.pending && (
                <button
                  className="mt-3 min-h-14 w-full rounded-xl border-2 border-app-red/70 px-4 text-base font-bold text-app-red-text"
                  disabled={offline}
                  onClick={() => {
                    setSheet({ r: detail.r, kind: "decline" });
                    setDetail(null);
                  }}
                >
                  Decline request
                  <span className="block text-sm font-normal">
                    You call them or text them first
                  </span>
                </button>
              )}
            </div>
          </BottomSheet>
        )}
        {sheet && (
          <RequestSheet
            sheet={sheet}
            actions={undo.actions}
            offline={offline}
            onClose={() => setSheet(null)}
          />
        )}
        <DeclineUndoBar undo={undo} />
      </div>
    </PullToRefresh>
  );
}
