import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppChrome } from "@/components/owner/AppChrome";
import { ownerHeadLinks, ownerHeadMeta } from "@/lib/owner/head";
import { AttentionProvider } from "@/lib/owner/use-attention";
import { WELCOME_SEEN_KEY, welcomeRequired } from "@/lib/owner/welcome";

export const Route = createFileRoute("/app")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // The saved session is enough to open the app offline; every server
    // action still re-checks the sign-in and the allow-list itself.
    const { data: s } = await supabase.auth.getSession();
    if (!s.session) throw redirect({ to: "/app/login" });
    if (!navigator.onLine) {
      const seen = localStorage.getItem(WELCOME_SEEN_KEY) === "1";
      if (welcomeRequired(location.pathname, seen))
        throw redirect({
          to: "/app/welcome",
          search: { next: `${location.pathname}${location.searchStr}` },
        });
      return;
    }
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/app/login" });
    const { data: owner, error } = await supabase.rpc("is_owner");
    if (error) throw error;
    if (owner !== true) {
      await supabase.auth.signOut();
      throw redirect({ to: "/app/login" });
    }
    const { data: preference, error: preferenceError } = await supabase
      .from("owner_preferences")
      .select("welcome_seen_at")
      .eq("owner_id", data.user.id)
      .maybeSingle();
    if (preferenceError) throw preferenceError;
    if (welcomeRequired(location.pathname, preference?.welcome_seen_at !== null && !!preference))
      throw redirect({
        to: "/app/welcome",
        search: { next: `${location.pathname}${location.searchStr}` },
      });
  },
  head: () => ({
    meta: [{ title: "Top Elite Auto — Shop" }, ...ownerHeadMeta],
    links: ownerHeadLinks,
  }),
  component: AppLayout,
});

function AppLayout() {
  return (
    <AttentionProvider>
      <AppChrome>
        <Outlet />
      </AppChrome>
    </AttentionProvider>
  );
}
