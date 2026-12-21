import { ChevronDown } from "lucide-react";
import { useCallback, useId, useState, type ReactNode } from "react";

export type RowTone = "plain" | "watch" | "urgent" | "good" | "quiet";

/** The 3px edge on the left of a row: the state, readable before any word is. */
const EDGE: Record<RowTone, string> = {
  plain: "border-l-transparent",
  quiet: "border-l-transparent",
  watch: "border-l-app-gold",
  urgent: "border-l-app-red",
  good: "border-l-app-green",
};
/** The state word in the second line, in the edge's colour. */
const WORD: Record<RowTone, string> = {
  plain: "text-app-muted",
  quiet: "text-app-muted",
  watch: "text-app-gold-text",
  urgent: "text-app-red-text",
  good: "text-app-green",
};

/**
 * Which rows are open. Several can be open at once, so opening one never moves
 * another. `all` starts every row open (a screen being checked as a whole).
 */
export function useOpenRows(all = false) {
  // The rows that differ from the starting state: opened ones, or closed ones when all start open.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(() => new Set());
  const isOpen = (id: string) => flipped.has(id) !== all;
  const toggle = useCallback(
    (id: string) =>
      setFlipped((cur) => {
        const next = new Set(cur);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );
  const show = useCallback(
    (id: string) =>
      setFlipped((cur) => {
        if (cur.has(id) !== all) return cur;
        const next = new Set(cur);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [all],
  );
  return { isOpen, toggle, show };
}

export function RowList({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="border-t border-app-line">
      {children}
    </ul>
  );
}

/**
 * One item on Today, Waiting and Money. Two short lines that never wrap: the
 * thing he is about to act on (a car on Today and Money, a person on Waiting)
 * over a small line of who, what and the state. On the right, exactly one
 * thing: a time, an age or a price, and after it the arrow that says the row
 * opens (it turns over while the row is open; it is the sign, not content, so it
 * does not count as a second thing). A coloured edge says the state at a glance.
 * Tapping it opens the detail and the actions underneath, in place, so the row
 * itself and everything above it stay where they were.
 */
export function ExpandRow({
  rowId,
  lead,
  leadLabel,
  title,
  who,
  what,
  chip,
  tone = "plain",
  open,
  onToggle,
  children,
  attrs,
}: {
  rowId: string;
  /** The one thing on the right, as short text: "3h", "9:30 AM", "$405.18". */
  lead: string;
  /** What that is, for a screen reader: "Waiting 3 hours". */
  leadLabel?: string;
  /** The first line when it is not the person: the car. Blank or missing falls back to the person. */
  title?: string | null;
  who: string;
  what: string;
  chip: string;
  tone?: RowTone;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  attrs?: Record<`data-${string}`, string | undefined>;
}) {
  const panel = useId();
  const car = title?.trim();
  // Never a blank and never a dash: with no car, the person leads.
  const first = car || who;
  const rest = [car ? who : "", what].filter((x) => x.trim() !== "").join(" · ");
  return (
    <li
      data-row={rowId}
      data-open={open ? "true" : "false"}
      data-row-tone={tone}
      className="border-b border-app-line"
      {...attrs}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={onToggle}
        className={`grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 border-l-3 py-2 pl-3 text-left ${EDGE[tone]}`}
      >
        <span className="min-w-0">
          <span data-row-title className="block truncate font-lead text-base leading-5 font-bold">
            {first}
          </span>
          <span data-row-sub className="block truncate text-xs leading-4 text-app-muted">
            <span data-row-chip className={`font-semibold ${WORD[tone]}`}>
              {chip}
            </span>
            {rest && ` · ${rest}`}
          </span>
        </span>
        <span
          data-row-lead
          {...(leadLabel ? { "aria-label": leadLabel } : {})}
          className="max-w-[9rem] shrink-0 truncate font-lead text-base font-bold whitespace-nowrap tabular-nums"
        >
          {lead}
        </span>
        <ChevronDown
          data-row-arrow
          aria-hidden
          className={`h-5 w-5 shrink-0 text-app-muted transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div id={panel} data-row-detail className="min-w-0 pt-1 pb-5 pl-[15px]">
          {children}
        </div>
      )}
    </li>
  );
}
