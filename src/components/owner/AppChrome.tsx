import { Link } from "@tanstack/react-router";
import { CalendarCheck, DollarSign, FileText, Inbox, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { OwnerFrame } from "./OwnerShell";

const tabs = [
  { to: "/app", label: "Today", icon: Sun, exact: true },
  { to: "/app/requests", label: "Requests", icon: CalendarCheck, exact: false },
  { to: "/app/quotes", label: "Quotes", icon: FileText, exact: false },
  { to: "/app/inbox", label: "Inbox", icon: Inbox, exact: false },
  { to: "/app/money", label: "Money", icon: DollarSign, exact: false },
] as const;

const tabClass =
  "flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold text-section-dark-fg/60";

/** Signed-in shell. In demo mode the tabs are inert and Requests shows as active. */
export function AppChrome({ children, demo = false }: { children: ReactNode; demo?: boolean }) {
  return (
    <OwnerFrame>
      {demo && (
        <div className="pointer-events-none fixed top-[max(0.5rem,env(safe-area-inset-top))] right-3 z-[120] rounded-full bg-star-gold px-3 py-1 text-xs font-bold text-section-dark">
          Demo data
        </div>
      )}
      <div
        data-owner-scroll
        className="flex-1 overflow-x-hidden overflow-y-auto px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-6"
      >
        {children}
      </div>
      <nav className="grid grid-cols-5 border-t border-border-dark bg-section-dark pb-[env(safe-area-inset-bottom)]">
        {tabs.map((t) =>
          demo ? (
            <span
              key={t.to}
              className={`${tabClass} ${t.label === "Requests" ? "text-section-dark-fg" : ""}`}
            >
              <t.icon className="h-6 w-6" aria-hidden />
              {t.label}
            </span>
          ) : (
            <Link
              key={t.to}
              to={t.to}
              activeOptions={{ exact: t.exact }}
              className={tabClass}
              activeProps={{ className: "text-section-dark-fg" }}
            >
              <t.icon className="h-6 w-6" aria-hidden />
              {t.label}
            </Link>
          ),
        )}
      </nav>
    </OwnerFrame>
  );
}
