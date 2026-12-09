import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AccountView } from "@/components/owner/AccountView";
import { supabase } from "@/integrations/supabase/client";
import { ownerPageHead } from "@/lib/owner/head";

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
    <AccountView
      email={email}
      busy={busy}
      error={error}
      onSignOut={() => void signOut()}
      onHelp={() => void navigate({ to: "/app/welcome", search: { next: "/app/account" } })}
      onInstall={() => void navigate({ to: "/app/install" })}
      onSent={() => void navigate({ to: "/app/sent" })}
    />
  );
}
