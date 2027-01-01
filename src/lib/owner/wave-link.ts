// The one check on a link to a quote before it is put in front of a customer.
// Pure: it names Wave's two hosts only to compare against them and calls nothing.
// The text-a-link path and the quote email both use it.
//
// Every quote read from Wave on 1 Jan 2027 (356 of them) had its link in the
// next.waveapps.com shape below. The short link.waveapps.com form is the one
// Wave puts in its own emails.

/**
 * True only for Wave's own address for a quote as the customer sees it:
 * https, no user or password, no port, and either the address Wave's API
 * gives for every quote (next.waveapps.com/a/estimates/…/public/…/…) or
 * Wave's short link (link.waveapps.com/…). Anything else, from any record,
 * is never put in front of a customer.
 */
export function waveLink(raw: string | null | undefined): raw is string {
  if (!raw || /[\s"'<>\\]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    if (url.hostname === "link.waveapps.com") return url.pathname.length > 1;
    return (
      url.hostname === "next.waveapps.com" &&
      /^\/a\/estimates\/[^/]+\/public\/[^/]+\/[^/]+$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}
