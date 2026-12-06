import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppChrome } from "@/components/owner/AppChrome";
import { ownerHeadLinks, ownerHeadMeta } from "@/lib/owner/head";

export const Route = createFileRoute("/app")({
  ssr: false,
  beforeLoad: async () => {
    // The saved session is enough to open the app offline; every server
    // action still re-checks the sign-in and the allow-list itself.
    const { data: s } = await supabase.auth.getSession();
    if (!s.session) throw redirect({ to: "/app/login" });
    if (!navigator.onLine) return;
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/app/login" });
    const { data: owner, error } = await supabase.rpc("is_owner");
    if (error && !navigator.onLine) return;
    if (owner !== true) {
      await supabase.auth.signOut();
      throw redirect({ to: "/app/login" });
    }
  },
  head: () => ({
    meta: [{ title: "Top Elite Auto — Shop" }, ...ownerHeadMeta],
    links: ownerHeadLinks,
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
