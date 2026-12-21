import {
  Outlet,
  createFileRoute,
  redirect,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AppChrome } from "@/components/owner/AppChrome";
import { TodayViewSwitch } from "@/components/owner/TodayViewSwitch";
import { CrmLinkNotice } from "@/components/owner/CrmLinkNotice";
import { ownerCrmLink } from "@/lib/owner/crm-link.functions";
import { ownerHeadLinks, ownerHeadMeta } from "@/lib/owner/head";
import { AttentionProvider } from "@/lib/owner/use-attention";
import { useWaitingCount } from "@/lib/owner/use-waiting";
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

/** Today's list / calendar switch, held in the frame so it never scrolls with either. */
function TodaySwitch() {
  const calendar = useRouterState({ select: (s) => s.location.search["view"] === "calendar" });
  const navigate = useNavigate({ from: "/app/" });
  return (
    <TodayViewSwitch
      calendar={calendar}
      onChange={(next) =>
        navigate({
          replace: true,
          resetScroll: false,
          search: (previous) => ({ ...previous, view: next ? ("calendar" as const) : undefined }),
        })
      }
    />
  );
}

function AppLayout() {
  const onToday = useRouterState({ select: (s) => /^\/app\/?$/.test(s.location.pathname) });
  // Asked of the server each time the app opens, so the notice is only ever
  // shown while it is true and goes the moment the connection is there.
  const check = useServerFn(ownerCrmLink);
  const link = useQuery({ queryKey: ["owner", "crm-link"], queryFn: () => check(), retry: 1 });
  // The count on the Waiting tab, on every screen.
  const waiting = useWaitingCount();
  return (
    <AttentionProvider>
      <AppChrome waiting={waiting.total} pinned={onToday ? <TodaySwitch /> : undefined}>
        <CrmLinkNotice connected={link.data?.connected} />
        <Outlet />
      </AppChrome>
    </AttentionProvider>
  );
}
