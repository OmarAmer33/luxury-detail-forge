import { useLayoutEffect, type ReactNode } from "react";
import { THEME_BOOT_SCRIPT, applyTheme, useOwnerTheme } from "@/lib/owner/theme";

/**
 * Full-screen frame that sits above the marketing site's header and footer.
 * Its colours come from the theme tokens (dark or light), never from a literal.
 */
export function OwnerFrame({
  children,
  locked = false,
}: {
  children: ReactNode;
  /**
   * The signed-in app: the frame itself never scrolls or moves; only the
   * region between the header and the tabs does.
   */
  locked?: boolean;
}) {
  const [theme] = useOwnerTheme();
  useLayoutEffect(() => applyTheme(theme), [theme]);
  return (
    <div
      data-owner-frame
      className={`owner-app fixed inset-0 z-[100] flex flex-col bg-app-bg text-app-text ${locked ? "overflow-hidden" : "overflow-x-hidden"}`}
    >
      <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      {children}
    </div>
  );
}

export function BigButton({
  children,
  variant = "primary",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  const styles =
    variant === "primary"
      ? "bg-app-text text-app-bg"
      : variant === "danger"
        ? "border-2 border-app-red text-app-red-text"
        : "border-2 border-app-line text-app-text";
  return (
    <button
      {...props}
      className={`min-h-14 w-full rounded-xl px-4 text-center font-lead text-lg font-bold disabled:opacity-50 ${styles} ${props.className ?? ""}`}
    >
      {children}
    </button>
  );
}

export function BottomSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[110] flex items-end bg-app-scrim" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl border-t border-app-line bg-app-bg p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={onClose} className="min-h-12 px-3 text-base text-app-muted">
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Chip({
  selected,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean }) {
  return (
    <button
      {...props}
      aria-pressed={selected}
      className={`min-h-12 rounded-full border-2 px-4 text-base font-semibold ${selected ? "border-app-text bg-app-text text-app-bg" : "border-app-line text-app-text"}`}
    />
  );
}

/**
 * The opener on a tab: two short lines in the lead face, the second in italic.
 * It carries only what was read back (a count, a figure or a plain state); a
 * case that cannot be said honestly in two lines is given one.
 */
export function Headline({
  first,
  second,
  className = "",
  attrs,
}: {
  first: string;
  second?: string | undefined;
  className?: string;
  attrs?: Record<`data-${string}` | `aria-${string}` | "id", string | undefined>;
}) {
  return (
    <h1 data-headline className={`app-headline min-w-0 ${className}`} {...attrs}>
      <span className="block">{first}</span>
      {second && <span className="block italic">{second}</span>}
    </h1>
  );
}
