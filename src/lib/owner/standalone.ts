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
