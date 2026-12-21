// The shop app's look: dark, light, or whatever his phone is set to. The choice
// is a preference about this device's screen, so it is kept on the device and
// nowhere else. No appointment or customer data is ever stored this way.
import { useCallback, useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "dark" | "light";
export const THEME_KEY = "owner-theme-v1";
export const THEME_CHOICES: readonly { id: ThemeChoice; label: string }[] = [
  { id: "system", label: "Follow my phone" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];
/** The page colour behind each theme, for the phone's status bar. */
export const THEME_BAR = { dark: "#0B0B0D", light: "#FFFFFF" } as const;

/** Anything that is not a known choice follows the phone. */
export function parseTheme(raw: unknown): ThemeChoice {
  return raw === "dark" || raw === "light" ? raw : "system";
}

/**
 * Runs before the first paint so a chosen theme never flashes the other one.
 * Kept as text because it has to run before any app code has loaded.
 */
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="dark"||t==="light")document.documentElement.setAttribute("data-owner-theme",t)}catch(e){}`;

function read(): ThemeChoice {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

/** Puts the choice on the page. "system" removes the mark, so the phone decides. */
export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement;
  if (choice === "system") root.removeAttribute("data-owner-theme");
  else root.setAttribute("data-owner-theme", choice);
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const media = meta.getAttribute("media") ?? "";
    const own = media.includes("light") ? "light" : "dark";
    meta.setAttribute("content", THEME_BAR[choice === "system" ? own : choice]);
  }
}

const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
}

/** His choice, and the way to change it. Applies at once and is remembered on this device. */
export function useOwnerTheme(): [ThemeChoice, (next: ThemeChoice) => void] {
  const choice = useSyncExternalStore<ThemeChoice>(subscribe, read, () => "system");
  const set = useCallback((next: ThemeChoice) => {
    try {
      if (next === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, next);
    } catch {
      // Private mode: the choice still holds until the app is closed.
    }
    applyTheme(next);
    for (const fn of listeners) fn();
  }, []);
  return [choice, set];
}
