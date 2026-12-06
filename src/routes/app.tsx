import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppChrome } from "@/components/owner/AppChrome";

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

function AppLayout() {
  return (
    <AppChrome>
      <Outlet />
    </AppChrome>
  );
}
