import { ownerHeadMeta } from "@/lib/owner/head";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { ownerRequestLink } from "@/lib/owner/auth.functions";
import { BigButton, OwnerFrame } from "@/components/owner/OwnerShell";

export const Route = createFileRoute("/app_/auth/callback")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { email?: string } =>
    typeof s["email"] === "string" ? { email: s["email"] } : {},
  head: () => ({
    meta: [{ title: "Signing in — Top Elite Auto Shop" }, ...ownerHeadMeta],
  }),
  component: Callback,
});

function Callback() {
  const { email: emailParam } = Route.useSearch();
  const navigate = useNavigate();
  const send = useServerFn(ownerRequestLink);
  const [state, setState] = useState<"checking" | "expired" | "sent">("checking");
  const [email, setEmail] = useState(emailParam ?? "");

  useEffect(() => {
    if (!emailParam) setEmail(localStorage.getItem("owner-app-email") ?? "");
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const query = new URLSearchParams(window.location.search);
    if (hash.get("error") || query.get("error")) {
      setState("expired");
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      navigate({ to: "/app/requests", replace: true });
    };
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      if (session) finish();
    });
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) finish();
    });
    const t = setTimeout(() => {
      if (!done) setState("expired");
    }, 6000);
    return () => {
      sub.subscription.unsubscribe();
      clearTimeout(t);
    };
  }, [emailParam, navigate]);

  return (
    <OwnerFrame>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-5 py-10">
        {state === "checking" && <p className="text-xl">Signing you in…</p>}
        {state === "expired" && (
          <>
            <h1 className="text-3xl font-bold">That link expired</h1>
            <p className="text-lg text-section-dark-fg/80">
              Links work once and only for a short time.
            </p>
            <input
              type="email"
              aria-label="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="min-h-14 rounded-xl border-2 border-border-dark bg-owner-field px-4 text-lg text-section-dark-fg"
            />
            <BigButton
              onClick={async () => {
                const clean = email.trim().toLowerCase();
                if (!clean) return;
                await send({ data: { email: clean } }).catch(() => null);
                setState("sent");
              }}
            >
              Send a new link
            </BigButton>
          </>
        )}
        {state === "sent" && (
          <>
            <h1 className="text-3xl font-bold">Check your email</h1>
            <p className="text-lg text-section-dark-fg/80">A new sign-in link is on its way.</p>
            <BigButton variant="ghost" onClick={() => navigate({ to: "/app/login" })}>
              Enter a code instead
            </BigButton>
          </>
        )}
      </div>
    </OwnerFrame>
  );
}
