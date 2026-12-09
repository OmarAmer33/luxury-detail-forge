/**
 * The Google tag (Analytics + Ads + remarketing) belongs to the live site
 * only. It loads on exactly these hostnames and nowhere else: previews,
 * local development and the published platform address load nothing, so
 * testing never lands in the shop's numbers or audiences and a preview
 * booking can never fire a conversion (window.gtag does not exist there).
 *
 * The decision is made in the browser from the address the visitor is
 * actually on, not from a request header, so a proxy can never switch the
 * tag on for a preview or off for the real site.
 */
export const TAG_HOSTS = ["topeliteauto.com", "www.topeliteauto.com"] as const;
export const GTAG_IDS = ["G-X6RCS9SVQW", "AW-10789482788"] as const;

export function isTagHost(hostname: string | null | undefined): boolean {
  if (!hostname) return false;
  const name = hostname.trim().toLowerCase().replace(/\.$/, "");
  return (TAG_HOSTS as readonly string[]).includes(name);
}

/**
 * The one loader. Rendered once in the served HTML of marketing pages and
 * re-run by syncMarketingTag when a tab leaves /app; it checks the host
 * itself both times and does nothing if the tag is already there.
 */
export const GTAG_LOADER = `(function(){
  var h=String(location.hostname||'').toLowerCase().replace(/\\.$/,'');
  if(${JSON.stringify(TAG_HOSTS)}.indexOf(h)===-1)return;
  if(typeof window.gtag==='function')return;
  window.dataLayer=window.dataLayer||[];
  window.gtag=function(){window.dataLayer.push(arguments);};
  window.gtag('js',new Date());
  window.gtag('config','G-X6RCS9SVQW');
  window.gtag('config','AW-10789482788');
  var s=document.createElement('script');
  s.async=true;
  s.src='https://www.googletagmanager.com/gtag/js?id=G-X6RCS9SVQW';
  document.head.appendChild(s);
})();`;
