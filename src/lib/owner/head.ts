// Installable-app tags, used only by /app pages (never the marketing site).
const OWNER_DESCRIPTION = "Top Elite Auto's shop app: appointments, quotes, messages and money.";
export const ownerHeadMeta = [
  { name: "description", content: OWNER_DESCRIPTION },
  { property: "og:title", content: "Top Elite Auto Shop" },
  { property: "og:description", content: OWNER_DESCRIPTION },
  { name: "twitter:title", content: "Top Elite Auto Shop" },
  { name: "twitter:description", content: OWNER_DESCRIPTION },
  { name: "robots", content: "noindex, nofollow" },
  { name: "theme-color", content: "#0A0A0A" },
  { name: "apple-mobile-web-app-capable", content: "yes" },
  { name: "mobile-web-app-capable", content: "yes" },
  { name: "apple-mobile-web-app-status-bar-style", content: "black" },
  { name: "apple-mobile-web-app-title", content: "Top Elite" },
];
export const ownerHeadLinks = [
  { rel: "manifest", href: "/app/manifest.webmanifest" },
  { rel: "apple-touch-icon", href: "/app/icons/apple-touch-icon.png" },
];
