import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { ownerRequestCode } from "@/lib/owner/auth.functions";
import { BigButton, OwnerFrame } from "@/components/owner/OwnerShell";
import { ownerHeadLinks, ownerHeadMeta } from "@/lib/owner/head";
import logo from "@/assets/logo-dark.png";
import { InstallFirst } from "@/components/owner/InstallFirst";
import { installKind, readDevice, type InstallKind } from "@/lib/owner/standalone";

export const Route = createFileRoute("/app_/login")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Sign in — Top Elite Auto Shop" }, ...ownerHeadMeta],
    links: ownerHeadLinks,
  }),
  component: LoginPage,
});

const OWNER_EMAIL_KEY = "owner-app-email";
const fieldClass =
  "min-h-14 w-full rounded-xl border-2 border-app-line bg-app-surface px-4 text-lg text-app-text outline-hidden focus:border-app-text";

function LoginPage() {
  const send = useServerFn(ownerRequestCode);
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  // Read from the browser once it is there. Until then nothing is shown: no guess.
  const [device, setDevice] = useState<InstallKind | null>(null);
  useEffect(() => {
    setEmail(localStorage.getItem(OWNER_EMAIL_KEY) ?? "");
    setDevice(installKind(readDevice()));
  }, []);

  async function sendEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setResent(false);
    try {
      const clean = email.trim().toLowerCase();
      localStorage.setItem(OWNER_EMAIL_KEY, clean);
      await send({ data: { email: clean } });
      setSentTo(clean);
    } catch {
      setErr("Please enter a valid email address.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!sentTo) return;
    setBusy(true);
    setErr(null);
    const { error } = await supabase.auth.verifyOtp({ email: sentTo, token: code, type: "email" });
    setBusy(false);
    if (error) setErr("That code didn't work. Check you typed every digit, or send a new one.");
    else navigate({ to: "/app/waiting", replace: true });
  }

  // The same request again. A new code cancels the one before it.
  async function sendAgain() {
    if (!sentTo || busy) return;
    setBusy(true);
    setErr(null);
    setCode("");
    try {
      await send({ data: { email: sentTo } });
      setResent(true);
    } catch {
      setErr("That didn't go through. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <OwnerFrame>
      <div className="mx-auto flex min-h-full w-full max-w-md flex-1 flex-col overflow-y-auto px-6 pt-[max(9vh,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
        <header className="flex flex-col items-start gap-5">
          <img src={logo} alt="Top Elite Auto" width={1920} height={539} className="h-auto w-48" />
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-bold">Shop app</h1>
            <p className="text-base text-app-muted">
              Appointments and requests for Top Elite Auto.
            </p>
          </div>
        </header>

        <div className="min-h-10 flex-1" />

        <section className="flex flex-col gap-4 pb-[6vh]">
          {!sentTo ? (
            <form onSubmit={sendEmail} className="flex flex-col gap-4">
              {device && device !== "installed" && <InstallFirst kind={device} />}
              <label htmlFor="owner-email" className="text-base font-semibold">
                Your email
              </label>
              <input
                id="owner-email"
                type="email"
                required
                // Only once installed: a keyboard that jumps up would cover the note above.
                autoFocus={device === "installed"}
                inputMode="email"
                autoComplete="email"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={fieldClass}
              />
              <BigButton type="submit" disabled={busy} aria-busy={busy}>
                {busy ? "Sending…" : "Email me a code"}
              </BigButton>
              <p className="text-sm text-app-muted">
                A code lands in your email. Type every digit of it here to sign in.
              </p>
            </form>
          ) : (
            <form onSubmit={verifyCode} className="flex flex-col gap-4">
              <p role="status" className="text-base break-words text-app-muted">
                {resent
                  ? `If ${sentTo} is set up for the shop, a new code is on its way to it. The earlier one no longer works.`
                  : `If ${sentTo} is set up for the shop, a code is on its way to it.`}
              </p>
              <label htmlFor="owner-code" className="text-base font-semibold">
                Code from the email
              </label>
              <input
                id="owner-code"
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={10}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                className={`${fieldClass} text-center text-2xl tracking-[0.4em]`}
              />
              <BigButton type="submit" disabled={busy || code.length < 6}>
                {busy ? "Checking…" : "Sign in"}
              </BigButton>
            </form>
          )}

          {err && <p className="text-base text-app-red-text">{err}</p>}

          {sentTo && (
            <div className="flex flex-col items-start">
              <p className="text-sm text-app-muted">
                Nothing after a minute? Look in junk or spam, and check the address above is the one
                the shop set up. There is no other way in.
              </p>
              <button
                type="button"
                onClick={sendAgain}
                disabled={busy}
                className="min-h-12 text-base text-app-muted underline underline-offset-4"
              >
                Send a new code
              </button>
              <button
                type="button"
                onClick={() => {
                  setSentTo(null);
                  setCode("");
                  setErr(null);
                  setResent(false);
                }}
                className="min-h-12 text-base text-app-muted underline underline-offset-4"
              >
                Use a different email
              </button>
            </div>
          )}
        </section>
      </div>
    </OwnerFrame>
  );
}
