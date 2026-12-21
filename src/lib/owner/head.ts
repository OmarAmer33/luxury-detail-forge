// Installable-app tags, used only by /app pages (never the marketing site).
const OWNER_DESCRIPTION = "Top Elite Auto's shop app: appointments, quotes, messages and money.";
export const ownerHeadMeta = [
  { name: "description", content: OWNER_DESCRIPTION },
  { property: "og:title", content: "Top Elite Auto Shop" },
  { property: "og:description", content: OWNER_DESCRIPTION },
  { name: "twitter:title", content: "Top Elite Auto Shop" },
  { name: "twitter:description", content: OWNER_DESCRIPTION },
  { name: "robots", content: "noindex, nofollow" },
  // One per phone setting; a theme chosen in Account overwrites both (theme.ts).
  { name: "theme-color", content: "#0B0B0D", media: "(prefers-color-scheme: dark)" },
  { name: "theme-color", content: "#FFFFFF", media: "(prefers-color-scheme: light)" },
  { name: "apple-mobile-web-app-capable", content: "yes" },
  { name: "mobile-web-app-capable", content: "yes" },
  { name: "apple-mobile-web-app-status-bar-style", content: "black" },
  { name: "apple-mobile-web-app-title", content: "Top Elite" },
];
export const ownerHeadLinks = [
  // Archivo leads (700/800 and their italics), Inter for everything else.
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" as const },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Archivo:ital,wght@0,700;0,800;1,700;1,800&family=Inter:wght@400;500;600&display=swap",
  },
  { rel: "manifest", href: "/app/manifest.webmanifest" },
  { rel: "apple-touch-icon", href: "/app/icons/apple-touch-icon.png" },
];

export function ownerPageHead(title: string, description: string) {
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      ...ownerHeadMeta.filter(
        (item) =>
          !(
            "name" in item &&
            ["description", "twitter:title", "twitter:description"].includes(item.name ?? "")
          ) &&
          !("property" in item && ["og:title", "og:description"].includes(item.property ?? "")),
      ),
    ],
    links: ownerHeadLinks,
  };
}
