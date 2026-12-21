// Installed-app detection and install-help rules.
export type DeviceInfo = {
  userAgent: string;
  maxTouchPoints: number;
  displayStandalone: boolean; // matchMedia("(display-mode: standalone)").matches
  navigatorStandalone: boolean | undefined; // iOS Safari's navigator.standalone
};

export function isStandalone(
  d: Pick<DeviceInfo, "displayStandalone" | "navigatorStandalone">,
): boolean {
  return d.displayStandalone || d.navigatorStandalone === true;
}

export function isIos(d: Pick<DeviceInfo, "userAgent" | "maxTouchPoints">): boolean {
  if (/iPhone|iPad|iPod/i.test(d.userAgent)) return true;
  // iPadOS reports itself as a Mac with touch.
  return /Macintosh/i.test(d.userAgent) && d.maxTouchPoints > 1;
}

/** Safari itself, not Chrome/Firefox/Edge or an in-app browser on iOS. */
export function isIosSafari(d: DeviceInfo): boolean {
  return (
    isIos(d) &&
    /Safari/i.test(d.userAgent) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|FBAN|FBAV|Instagram/i.test(d.userAgent)
  );
}

/** First-run walkthrough: iOS Safari, not installed, not seen before. */
export function shouldShowIosWalkthrough(d: DeviceInfo, seen: boolean): boolean {
  return !seen && !isStandalone(d) && isIosSafari(d);
}

export function readDevice(): DeviceInfo {
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    displayStandalone: window.matchMedia?.("(display-mode: standalone)").matches ?? false,
    navigatorStandalone: (navigator as Navigator & { standalone?: boolean }).standalone,
  };
}

export const IOS_WALKTHROUGH_SEEN_KEY = "owner-ios-walkthrough-seen";
export const INSTALL_PROMPT_DISMISSED_KEY = "owner-install-prompt-dismissed";

/**
 * Which install words fit this browser. Decided from what the browser reports and
 * never assumed: anything not recognised is "unknown" and gets words that work
 * on either kind of phone.
 */
export type InstallKind =
  | "installed"
  | "ios-safari"
  | "ios-other"
  | "android"
  | "desktop"
  | "unknown";

export function installKind(d: DeviceInfo): InstallKind {
  if (isStandalone(d)) return "installed";
  if (isIos(d)) return isIosSafari(d) ? "ios-safari" : "ios-other";
  if (/Android/i.test(d.userAgent)) return "android";
  if (/Windows NT|Macintosh|CrOS|X11|Linux x86_64/i.test(d.userAgent)) return "desktop";
  return "unknown";
}

export type InstallWords = { first: string; then: string };

/** The two steps for each browser, in the names its own menus use. */
export const INSTALL_WORDS: Record<Exclude<InstallKind, "installed">, InstallWords> = {
  "ios-safari": {
    first: "Tap the Share button: the square with an arrow pointing up.",
    then: "Tap “Add to Home Screen”, then Add. Scroll the list if you don't see it.",
  },
  "ios-other": {
    first: "Open this page in Safari. Other browsers here can't always add it.",
    then: "In Safari tap the Share button, then “Add to Home Screen”.",
  },
  android: {
    first: "Tap the browser's menu: three dots or three lines, top or bottom corner.",
    then: "Tap “Install app” or “Add to home screen”.",
  },
  desktop: {
    first: "This is made for your phone. Open topeliteauto.com/app in your phone's browser.",
    then: "Add it to the home screen there. You can still sign in on this computer.",
  },
  unknown: {
    first: "Open your browser's Share button or its menu.",
    then: "Tap “Add to Home Screen” or “Install app”.",
  },
};
