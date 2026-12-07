import type { ReactNode } from "react";

/** Full-screen dark frame that sits above the marketing site's header and footer. */
export function OwnerFrame({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-[100] flex flex-col overflow-x-hidden bg-section-dark text-section-dark-fg">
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
      ? "bg-section-dark-fg text-section-dark"
      : variant === "danger"
        ? "border-2 border-red text-red-soft"
        : "border-2 border-border-dark text-section-dark-fg";
  return (
    <button
      {...props}
      className={`min-h-14 w-full rounded-xl px-4 text-center text-lg font-bold disabled:opacity-50 ${styles} ${props.className ?? ""}`}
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
    <div className="fixed inset-0 z-[110] flex items-end bg-black/70" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl border-t border-border-dark bg-section-dark p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={onClose} className="min-h-12 px-3 text-base text-section-dark-fg/70">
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
      className={`min-h-12 rounded-full border-2 px-4 text-base font-semibold ${selected ? "border-section-dark-fg bg-section-dark-fg text-section-dark" : "border-border-dark text-section-dark-fg"}`}
    />
  );
}
