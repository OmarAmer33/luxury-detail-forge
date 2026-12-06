import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { ownerRequestLink } from "@/lib/owner/auth.functions";
import { BigButton, OwnerFrame } from "@/components/owner/OwnerShell";

export const Route = createFileRoute("/app_/login")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Sign in — Top Elite Auto Shop" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: LoginPage,
});

const OWNER_EMAIL_KEY = "owner-app-email";

function LoginPage() {
  const send = useServerFn(ownerRequestLink);
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setEmail(localStorage.getItem(OWNER_EMAIL_KEY) ?? "");
  }, []);

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const clean = email.trim().toLowerCase();
      localStorage.setItem(OWNER_EMAIL_KEY, clean);
      await send({ data: { email: clean } });
      setSent(true);
    } catch {
      setErr("Please enter a valid email address.");
    } finally {
      setBusy(false);
    }
  }

  async function useCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code.trim(),
      type: "email",
    });
    setBusy(false);
    if (error) setErr("That code didn't work. Check it or send a new one.");
    else navigate({ to: "/app/requests", replace: true });
  }

  return (
    <OwnerFrame>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 overflow-y-auto px-5 py-10">
        <h1 className="text-3xl font-bold">Shop sign in</h1>
        {!sent ? (
          <form onSubmit={sendLink} className="flex flex-col gap-4">
            <label className="flex flex-col gap-2 text-lg">
              Email
              <input
                type="email"
                required
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-14 rounded-xl border-2 border-border-dark bg-black px-4 text-lg text-white"
              />
            </label>
            <BigButton type="submit" disabled={busy}>
              {busy ? "Sending…" : "Email me a sign-in link"}
            </BigButton>
          </form>
        ) : (
          <div className="flex flex-col gap-5">
            <p className="text-lg text-white/80">
              If that address is set up for the shop, a sign-in link is on its way. Open it on this
              phone.
            </p>
            <form onSubmit={useCode} className="flex flex-col gap-4">
              <label className="flex flex-col gap-2 text-lg">
                Or type the 6-digit code from the email
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={10}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  className="min-h-14 rounded-xl border-2 border-border-dark bg-black px-4 text-center text-2xl tracking-[0.4em] text-white"
                />
              </label>
              <BigButton type="submit" disabled={busy || code.length < 6}>
                Sign in with code
              </BigButton>
            </form>
            <BigButton variant="ghost" onClick={() => setSent(false)}>
              Use a different email
            </BigButton>
          </div>
        )}
        {err && <p className="text-lg text-red-soft">{err}</p>}
      </div>
    </OwnerFrame>
  );
}
