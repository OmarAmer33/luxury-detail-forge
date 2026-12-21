import { CircleUserRound, Download, HelpCircle, LogOut, Send } from "lucide-react";
import { OWNER_APP_VERSION } from "@/lib/owner/navigation";
import { BigButton } from "./OwnerShell";
import { THEME_CHOICES, useOwnerTheme } from "@/lib/owner/theme";

export function AccountView({
  email,
  demo = false,
  busy = false,
  error,
  onSignOut,
  onHelp,
  onInstall,
  onSent,
  notice,
  children,
}: {
  /** Test mode, when it is on or held something back: directly under who is signed in. */
  notice?: React.ReactNode;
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
        <CircleUserRound className="h-10 w-10 text-app-gold-text" aria-hidden />
        <h1 className="mt-3 text-3xl font-bold">Account</h1>
        <p className="mt-2 text-base text-app-muted">
          Account, shop settings, help and app information.
        </p>
      </header>
      <section className="rounded-2xl border-2 border-app-line p-4" aria-labelledby="signed-in-as">
        <h2 id="signed-in-as" className="text-sm font-bold text-app-muted uppercase">
          {demo ? "Preview" : "Signed in as"}
        </h2>
        <p className="mt-2 text-lg font-semibold break-words">
          {demo ? "Demo data — no account is signed in" : (email ?? "Loading your email…")}
        </p>
      </section>
      {notice}
      <ThemeChoice />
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
        <p role="alert" className="text-base text-app-red-text">
          {error}
        </p>
      )}
      <p className="border-t border-app-line pt-4 text-sm text-app-muted">
        Top Elite Auto Shop · version {OWNER_APP_VERSION}
      </p>
    </div>
  );
}

/** Dark, light, or whatever his phone is doing. Kept on this device only. */
function ThemeChoice() {
  const [theme, setTheme] = useOwnerTheme();
  return (
    <section className="rounded-2xl border-2 border-app-line p-4" aria-labelledby="look-heading">
      <h2 id="look-heading" className="text-sm font-bold text-app-muted uppercase">
        Dark or light
      </h2>
      <div
        role="radiogroup"
        aria-labelledby="look-heading"
        className="mt-3 grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2"
      >
        {THEME_CHOICES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={theme === c.id}
            data-theme-choice={c.id}
            onClick={() => setTheme(c.id)}
            className={`min-h-12 rounded-xl border-2 px-2 text-base font-semibold ${
              theme === c.id
                ? "border-app-text bg-app-text text-app-bg"
                : "border-app-line text-app-text"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <p className="mt-3 text-sm text-app-muted">
        {theme === "system"
          ? "Goes dark and light with your phone's own setting."
          : `Stays ${theme} on this phone until you change it here.`}
      </p>
    </section>
  );
}
