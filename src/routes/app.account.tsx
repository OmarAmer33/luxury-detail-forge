import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AccountView } from "@/components/owner/AccountView";
import { supabase } from "@/integrations/supabase/client";
import { ownerPageHead } from "@/lib/owner/head";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShopSettings } from "@/components/owner/ShopSettings";
import { PullToRefresh } from "@/components/owner/PullToRefresh";
import { useOnline } from "@/lib/owner/use-online";
import { TestModeNote } from "@/components/owner/TestModeNote";
import { ownerSendList } from "@/lib/owner/send-list.functions";
import { TextsSettingNote } from "@/components/owner/TextsSettingNote";
import { ownerSendingState } from "@/lib/owner/welcome.functions";
import {
  ownerAddClosedDay,
  ownerRemoveClosedDay,
  ownerSetServiceHold,
  ownerShopSettings,
} from "@/lib/owner/shop-settings.functions";

export const Route = createFileRoute("/app/account")({
  head: () =>
    ownerPageHead(
      "Account — Top Elite Auto Shop",
      "Your signed-in shop account, sign out, help, installation and app version.",
    ),
  component: AccountPage,
});

function AccountPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? null));
  }, []);
  const online = useOnline();
  const client = useQueryClient();
  const load = useServerFn(ownerShopSettings);
  const setHold = useServerFn(ownerSetServiceHold);
  const addClosed = useServerFn(ownerAddClosedDay);
  const removeClosed = useServerFn(ownerRemoveClosedDay);
  const settings = useQuery({ queryKey: ["owner", "shop-settings"], queryFn: () => load() });
  // Test mode and what it held back: read here, never on Today.
  const loadSendList = useServerFn(ownerSendList);
  const sendList = useQuery({
    queryKey: ["owner", "send-list"],
    queryFn: () => loadSendList(),
    enabled: online,
  });
  // Which texts go on their own: the same read as the strip and the first-run screen.
  const readSending = useServerFn(ownerSendingState);
  const sending = useQuery({
    queryKey: ["owner", "sending-state"],
    queryFn: () => readSending(),
    retry: 1,
  });
  // One change at a time; the list is re-read after each so the screen shows what is stored.
  const change = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSettled: () => client.invalidateQueries({ queryKey: ["owner", "shop-settings"] }),
  });
  const signOut = async () => {
    setBusy(true);
    setError(null);
    const { error: signOutError } = await supabase.auth.signOut();
    setBusy(false);
    if (signOutError) {
      setError("Couldn't sign out. Try again when you're online.");
      return;
    }
    await navigate({ to: "/app/login", replace: true });
  };
  return (
    <PullToRefresh
      onRefresh={() =>
        online
          ? Promise.all([settings.refetch(), sendList.refetch(), sending.refetch()])
          : undefined
      }
    >
      <AccountView
        email={email}
        busy={busy}
        error={error}
        onSignOut={() => void signOut()}
        onHelp={() => void navigate({ to: "/app/welcome", search: { next: "/app/account" } })}
        onInstall={() => void navigate({ to: "/app/install" })}
        onSent={() => void navigate({ to: "/app/sent" })}
        notice={
          <>
            <TestModeNote
              status={sendList.data}
              failed={sendList.status === "error"}
              now={sendList.dataUpdatedAt || 0}
            />
            <TextsSettingNote setting={sending.data} failed={sending.status === "error"} />
          </>
        }
      >
        <ShopSettings
          holds={settings.data?.holds ?? []}
          closed={settings.data?.closed ?? []}
          status={
            settings.status === "pending"
              ? "loading"
              : settings.status === "error"
                ? "failed"
                : "ok"
          }
          offline={!online}
          busy={change.isPending}
          failed={
            change.isError ? "That change didn't save. Nothing was changed. Try again." : null
          }
          onSetHold={(name, onHold) => change.mutate(() => setHold({ data: { name, onHold } }))}
          onAddClosed={(day) => change.mutate(() => addClosed({ data: day }))}
          onRemoveClosed={(date) => change.mutate(() => removeClosed({ data: { date } }))}
        />
      </AccountView>
    </PullToRefresh>
  );
}
