// The services the website form offers, how each one is asked for, and how
// long it takes. Browser-safe and neutral: the public form, the booking rules
// and the shop app all read this one list, so they cannot disagree.
//
// Lengths are the owner's own answers (13 Dec 2026). A service with no fixed,
// same-day length cannot be put into a time slot online: it is a request for a
// quote, and dates are agreed with the customer afterwards.

export type ServiceKind = "book" | "quote";

export type WebsiteService = {
  /** Exactly as the form sends it. */
  name: string;
  kind: ServiceKind;
  /** Minutes for a same-day job; null when there is no fixed figure. */
  minutes: number | null;
  /** How the length is said to a person. */
  length: string;
};

export const WEBSITE_SERVICES: WebsiteService[] = [
  { name: "Full Detail", kind: "book", minutes: 180, length: "about 3 hours" },
  { name: "Interior Detail", kind: "book", minutes: 90, length: "about 1.5 hours" },
  { name: "Exterior Detail", kind: "book", minutes: 90, length: "about 1.5 hours" },
  { name: "VIP Detail (Top Tier)", kind: "book", minutes: 240, length: "about 4 hours" },
  { name: "Ceramic Coating", kind: "book", minutes: 240, length: "about 4 hours" },
  { name: "Window Tint", kind: "book", minutes: 120, length: "about 2 hours" },
  { name: "Not sure — recommend something", kind: "book", minutes: null, length: "we'll advise" },
  { name: "Paint Protection Film (PPF)", kind: "quote", minutes: null, length: "2 days or more" },
  { name: "Vinyl Wrap", kind: "quote", minutes: null, length: "2 days or more" },
  { name: "Paint Correction", kind: "quote", minutes: null, length: "depends on the paint" },
];

/** "If it's a huge SUV add another hour." */
export const LARGE_VEHICLE_EXTRA_MINUTES = 60;

export const BOOKABLE_SERVICES = WEBSITE_SERVICES.filter((s) => s.kind === "book");
export const QUOTE_SERVICES = WEBSITE_SERVICES.filter((s) => s.kind === "quote");

/** Shorter names the calendar title uses for a few form labels. */
const ALIASES: Record<string, string> = {
  "Paint Protection Film": "Paint Protection Film (PPF)",
  "Not sure yet": "Not sure — recommend something",
};

export function findService(name: string): WebsiteService | undefined {
  const n = name.trim();
  const wanted = (ALIASES[n] ?? n).toLowerCase();
  return WEBSITE_SERVICES.find((s) => s.name.toLowerCase() === wanted);
}

/** True only for a listed service that has to be quoted. Unknown names are not. */
export function isQuoteOnly(name: string): boolean {
  return findService(name)?.kind === "quote";
}

/** Why a quote-only service can't be booked into a slot, in the customer's words. */
export function quoteOnlyReason(name: string): string {
  const s = findService(name);
  if (!s || s.kind !== "quote") return "";
  const why =
    s.length === "2 days or more"
      ? `${s.name} takes 2 days or more`
      : `How long ${s.name.toLowerCase()} takes depends on your car's paint`;
  return `${why}, so it can't be booked into a time slot online. Send us the details and we'll come back within one business day with a quote and agree the dates with you.`;
}
