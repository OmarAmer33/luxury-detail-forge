import { CalendarDays, List } from "lucide-react";

/**
 * A view switch inside Today, not a second primary navigation system. It is
 * drawn in the frame's pinned band (AppChrome `pinned`), never inside the part
 * that scrolls: a control that scrolls with the page can come to rest half
 * under the strip above it.
 */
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
      className="mx-auto grid max-w-xl grid-cols-2 rounded-xl border-2 border-app-line bg-app-surface p-1"
    >
      <button
        type="button"
        data-today-view="list"
        aria-pressed={!calendar}
        onClick={() => onChange(false)}
        className={`flex min-h-12 items-center justify-center gap-2 rounded-lg px-4 text-base ${
          !calendar ? "bg-app-gold font-extrabold text-app-on-gold" : "font-semibold text-app-muted"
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
          calendar ? "bg-app-gold font-extrabold text-app-on-gold" : "font-semibold text-app-muted"
        }`}
      >
        <CalendarDays className="h-5 w-5" aria-hidden /> Calendar
      </button>
    </div>
  );
}
