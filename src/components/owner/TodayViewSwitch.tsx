import { CalendarDays, List } from "lucide-react";

/** A view switch inside Today, not a second primary navigation system. */
export function TodayViewSwitch({
  calendar,
  onChange,
}: {
  calendar: boolean;
  onChange: (calendar: boolean) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Today view"
      className="mx-auto mb-5 grid max-w-xl grid-cols-2 rounded-xl border-2 border-border-dark bg-owner-field p-1"
    >
      <button
        type="button"
        data-today-view="list"
        aria-pressed={!calendar}
        onClick={() => onChange(false)}
        className={`flex min-h-12 items-center justify-center gap-2 rounded-lg px-4 text-base ${
          !calendar
            ? "bg-star-gold font-extrabold text-section-dark"
            : "font-semibold text-section-dark-fg/60"
        }`}
      >
        <List className="h-5 w-5" aria-hidden /> Today
      </button>
      <button
        type="button"
        data-today-view="calendar"
        aria-pressed={calendar}
        onClick={() => onChange(true)}
        className={`flex min-h-12 items-center justify-center gap-2 rounded-lg px-4 text-base ${
          calendar
            ? "bg-star-gold font-extrabold text-section-dark"
            : "font-semibold text-section-dark-fg/60"
        }`}
      >
        <CalendarDays className="h-5 w-5" aria-hidden /> Calendar
      </button>
    </div>
  );
}
