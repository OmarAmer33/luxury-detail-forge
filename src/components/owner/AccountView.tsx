import { CircleUserRound, Download, HelpCircle, LogOut, Send } from "lucide-react";
import { OWNER_APP_VERSION } from "@/lib/owner/navigation";
import { BigButton } from "./OwnerShell";

export function AccountView({
  email,
  demo = false,
  busy = false,
  error,
  onSignOut,
  onHelp,
  onInstall,
  onSent,
  children,
}: {
  /** Shop settings (services on hold, closed days), shown under the account buttons. */
  children?: React.ReactNode;
  email: string | null;
  demo?: boolean;
  busy?: boolean;
  error?: string | null;
  onSignOut?: () => void;
  onHelp: () => void;
  onInstall: () => void;
  onSent: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <header>
        <CircleUserRound className="h-10 w-10 text-star-gold" aria-hidden />
        <h1 className="mt-3 text-3xl font-bold">Account</h1>
        <p className="mt-2 text-base text-section-dark-fg/70">
          Account, shop settings, help and app information.
        </p>
      </header>
      <section
        className="rounded-2xl border-2 border-border-dark p-4"
        aria-labelledby="signed-in-as"
      >
        <h2 id="signed-in-as" className="text-sm font-bold text-section-dark-fg/60 uppercase">
          {demo ? "Preview" : "Signed in as"}
        </h2>
        <p className="mt-2 text-lg font-semibold break-words">
          {demo ? "Demo data — no account is signed in" : (email ?? "Loading your email…")}
        </p>
      </section>
      <div className="flex flex-col gap-3">
        <BigButton variant="ghost" onClick={onSent}>
          <span className="flex items-center justify-center gap-2">
            <Send className="h-5 w-5" aria-hidden /> Messages sent to customers
          </span>
        </BigButton>
        <BigButton variant="ghost" onClick={onHelp}>
          <span className="flex items-center justify-center gap-2">
            <HelpCircle className="h-5 w-5" aria-hidden /> See the first-run guide
          </span>
        </BigButton>
        <BigButton variant="ghost" onClick={onInstall}>
          <span className="flex items-center justify-center gap-2">
            <Download className="h-5 w-5" aria-hidden /> How to install the app
          </span>
        </BigButton>
        {!demo && (
          <BigButton variant="ghost" disabled={busy} onClick={onSignOut}>
            <span className="flex items-center justify-center gap-2">
              <LogOut className="h-5 w-5" aria-hidden /> {busy ? "Signing out…" : "Sign out"}
            </span>
          </BigButton>
        )}
      </div>
      {children}
      {error && (
        <p role="alert" className="text-base text-red-soft">
          {error}
        </p>
      )}
      <p className="border-t border-border-dark pt-4 text-sm text-section-dark-fg/60">
        Top Elite Auto Shop · version {OWNER_APP_VERSION}
      </p>
    </div>
  );
}
