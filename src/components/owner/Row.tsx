import { ChevronDown } from "lucide-react";
import { useCallback, useId, useState, type ReactNode } from "react";

export type RowTone = "plain" | "watch" | "urgent" | "good" | "quiet";

const CHIP: Record<RowTone, string> = {
  plain: "border border-border-dark text-section-dark-fg/80",
  watch: "bg-star-gold text-section-dark",
  urgent: "bg-red text-primary-foreground",
  good: "border border-success text-success",
  quiet: "text-section-dark-fg/60",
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
    <ul aria-label={label} className="border-t border-border-dark">
      {children}
    </ul>
  );
}

/**
 * One item on Today, Waiting and Money: a single line that never wraps, led by
 * the number that decides its order (a time, a wait or an amount). Tapping it
 * opens the detail and the actions underneath, in place, so the row itself and
 * everything above it stay where they were.
 */
export function ExpandRow({
  rowId,
  lead,
  leadLabel,
  wide = false,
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
  /** The deciding number, as short text: "3h", "9:30 AM", "$405.18". */
  lead: string;
  /** What the number is, for a screen reader: "Waiting 3 hours". */
  leadLabel?: string;
  /** Room for an amount of money on the left. */
  wide?: boolean;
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
  return (
    <li
      data-row={rowId}
      data-open={open ? "true" : "false"}
      className="border-b border-border-dark"
      {...attrs}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={onToggle}
        className={`grid min-h-14 w-full items-center gap-2 text-left ${wide ? "grid-cols-[5.75rem_minmax(0,1fr)_auto_auto]" : "grid-cols-[4.25rem_minmax(0,1fr)_auto_auto]"}`}
      >
        <span
          data-row-lead
          {...(leadLabel ? { "aria-label": leadLabel } : {})}
          className="truncate text-base font-extrabold tabular-nums"
        >
          {lead}
        </span>
        <span className="min-w-0 truncate text-base">
          <span className="font-bold">{who}</span>
          {what && <span className="text-section-dark-fg/70"> · {what}</span>}
        </span>
        <span
          data-row-chip
          className={`max-w-[6.5rem] shrink-0 truncate rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap ${CHIP[tone]}`}
        >
          {chip}
        </span>
        <ChevronDown
          aria-hidden
          className={`h-4 w-4 shrink-0 text-section-dark-fg/50 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div id={panel} data-row-detail className="min-w-0 pt-1 pb-5">
          {children}
        </div>
      )}
    </li>
  );
}
