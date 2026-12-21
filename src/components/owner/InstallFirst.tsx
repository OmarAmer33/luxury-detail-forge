import { INSTALL_WORDS, type InstallKind } from "@/lib/owner/standalone";

/**
 * Shown on the sign-in screen, above the email box, while the app is not yet on
 * the home screen. A home-screen app can keep its own sign-in, separate from the
 * browser's, so signing in here first can mean signing in twice.
 */
export function InstallFirst({ kind }: { kind: Exclude<InstallKind, "installed"> }) {
  const words = INSTALL_WORDS[kind];
  return (
    <section
      data-install-first={kind}
      aria-labelledby="install-first"
      className="rounded-xl border-2 border-app-gold p-3"
    >
      <h2 id="install-first" className="font-lead text-lg font-extrabold">
        {kind === "desktop" ? "On your phone?" : "First, put this on your home screen"}
      </h2>
      <ol className="mt-2 flex flex-col gap-1 text-base">
        <li>1. {words.first}</li>
        <li>2. {words.then}</li>
        {kind !== "desktop" && (
          <li>
            3. Open it from the home screen and sign in there, or you may have to sign in twice.
          </li>
        )}
      </ol>
    </section>
  );
}
