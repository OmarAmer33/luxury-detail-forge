import { useEffect, useState } from "react";
import { INSTALL_PROMPT_DISMISSED_KEY } from "@/lib/owner/standalone";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/** Android/Chrome: one quiet offer to add the app to the home screen. */
export function InstallPrompt() {
  const [evt, setEvt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (localStorage.getItem(INSTALL_PROMPT_DISMISSED_KEY) === "1") return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      localStorage.setItem(INSTALL_PROMPT_DISMISSED_KEY, "1");
      setEvt(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!evt) return null;
  const done = () => {
    localStorage.setItem(INSTALL_PROMPT_DISMISSED_KEY, "1");
    setEvt(null);
  };
  return (
    <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-xl border border-border-dark p-3">
      <p className="min-w-0 text-sm text-section-dark-fg/80">Add this app to your home screen?</p>
      <button
        type="button"
        onClick={done}
        className="min-h-12 px-3 text-sm text-section-dark-fg/60"
      >
        Not now
      </button>
      <button
        type="button"
        onClick={async () => {
          await evt.prompt().catch(() => {});
          done();
        }}
        className="min-h-12 rounded-lg bg-section-dark-fg px-4 text-sm font-bold text-section-dark"
      >
        Add
      </button>
    </div>
  );
}
