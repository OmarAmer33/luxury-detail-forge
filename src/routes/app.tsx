import { Link, Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { CalendarCheck, Inbox, FileText, DollarSign, Sun } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { OwnerFrame } from "@/components/owner/OwnerShell";

export const Route = createFileRoute("/app")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/app/login" });
    const { data: owner } = await supabase.rpc("is_owner");
    if (owner !== true) {
      await supabase.auth.signOut();
      throw redirect({ to: "/app/login" });
    }
  },
  head: () => ({
    meta: [
      { title: "Top Elite Auto — Shop" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "theme-color", content: "#0A0A0A" },
    ],
  }),
  component: AppLayout,
});

const tabs = [
  { to: "/app", label: "Today", icon: Sun, exact: true },
  { to: "/app/requests", label: "Requests", icon: CalendarCheck, exact: false },
  { to: "/app/quotes", label: "Quotes", icon: FileText, exact: false },
  { to: "/app/inbox", label: "Inbox", icon: Inbox, exact: false },
  { to: "/app/money", label: "Money", icon: DollarSign, exact: false },
] as const;

function AppLayout() {
  return (
    <OwnerFrame>
      <main className="flex-1 overflow-y-auto overflow-x-hidden px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-6">
        <Outlet />
      </main>
      <nav className="grid grid-cols-5 border-t border-border-dark bg-section-dark pb-[env(safe-area-inset-bottom)]">
        {tabs.map((t) => (
          <Link
            key={t.to}
            to={t.to}
            activeOptions={{ exact: t.exact }}
            className="flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold text-white/60"
            activeProps={{ className: "text-white" }}
          >
            <t.icon className="h-6 w-6" aria-hidden />
            {t.label}
          </Link>
        ))}
      </nav>
    </OwnerFrame>
  );
}
