"""Browser check (run against the dev server: python3 tests/browser/tracking-boundary.py).

The Google tag (Analytics, Ads, remarketing, conversions) may load on topeliteauto.com and
www.topeliteauto.com only. This fails if:
  - any Google request starts on a preview, local or platform address, on ANY page;
  - any Google request starts on an /app route, on any address;
  - a marketing page on the live domain does not load the tag, or loads it more than once;
  - the served HTML of a marketing page does not hold exactly one loader;
  - a tab leaving /app for a marketing page on the live domain ends up without a working tag.

The other hostnames are pointed at the local dev server inside this browser only, so nothing
here reaches the real site. Every Google hit (page views, audiences, conversions) is aborted
before it leaves; only the tag script itself is allowed to download, so the run adds nothing
to the shop's numbers. The booking endpoint is blocked at network level; nothing is submitted."""
import asyncio, re, sys
from playwright.async_api import async_playwright, expect

PORT = 8080
PREVIEW = "id-preview-1--1f172757-97e6-47a0-82b8-6b4008559e2e.lovable.app"
PUBLISHED = "top-elite-auto.lovable.app"
LIVE = ["topeliteauto.com", "www.topeliteauto.com"]
NOT_LIVE = ["localhost", PREVIEW, PUBLISHED]
TRACK = re.compile(r"googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net|googleadservices\.com|googlesyndication\.com|google\.[a-z.]+/(pagead|ccm|rmkt|ads)")
SCRIPT = re.compile(r"googletagmanager\.com/gtag/js")
LOADER = "googletagmanager.com/gtag/js"
APP = ["/app", "/app?view=calendar", "/app/requests", "/app/quotes", "/app/inbox", "/app/money", "/app/login", "/app/demo", "/app/demo?screen=today&view=calendar", "/app/welcome", "/app/sent", "/app/demo?screen=sent", "/app/account", "/app/customers/phone:5550106604", "/app/demo?screen=account", "/app/demo?screen=customer&customer=phone%3A5550106604&name=Hana%20Kobayashi"]
MARKETING = ["/", "/book", "/ceramic-coating"]
fails = []
expect.set_options(timeout=15_000)

def base(host): return f"http://{host}:{PORT}"

async def guard(route):
    # The tag script may download; every hit it would send is stopped here.
    if SCRIPT.search(route.request.url): await route.continue_()
    else: await route.abort()

async def local(route):
    # The dev server only answers to localhost, so pages for the other hostnames are fetched
    # from it and handed back under the name the browser asked for.
    url = route.request.url
    for h in LIVE + [PREVIEW, PUBLISHED]:
        url = url.replace(f"http://{h}:{PORT}", f"http://localhost:{PORT}", 1)
    try:
        await route.fulfill(response=await route.fetch(url=url, max_redirects=0))
    except Exception:
        await route.abort()

async def visit(ctx, host, path):
    pg = await ctx.new_page(); hits = []
    pg.on("request", lambda r: TRACK.search(r.url) and hits.append(r.url))
    res = await pg.goto(base(host) + path); await pg.wait_for_load_state("load")
    html = await res.text() if res else ""
    if "<html" not in html: fails.append(f"{host}{path}: the page did not load, so this check proves nothing")
    if await pg.evaluate("location.hostname") != host: fails.append(f"{host}{path}: browser is not on that hostname")
    await pg.wait_for_timeout(1500)  # nothing to wait for: we assert that no request starts
    dom = await pg.evaluate("""()=>({footer:document.querySelectorAll('footer').length,
      ld:document.querySelectorAll('script[type="application/ld+json"]').length,
      gtag:typeof window.gtag, layer:typeof window.dataLayer,
      title:document.title, desc:document.querySelector('meta[name=description]')?.content||''})""")
    return pg, hits, dom, html

async def main():
    async with async_playwright() as p:
        rules = ", ".join(f"MAP {h} 127.0.0.1" for h in LIVE + [PREVIEW, PUBLISHED])
        b = await p.chromium.launch(headless=True, args=[f"--host-resolver-rules={rules}"])
        ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        await ctx.route(TRACK, guard)
        await ctx.route(re.compile(r"^http://(" + "|".join(re.escape(h) for h in LIVE + [PREVIEW, PUBLISHED]) + rf"):{PORT}/"), local)

        # 1. Anywhere that is not the live domain: nothing, on marketing pages and app pages.
        for host in NOT_LIVE:
            for path in MARKETING + (APP if host == "localhost" else ["/app/login", "/app/welcome"]):
                pg, hits, dom, html = await visit(ctx, host, path)
                app = path.startswith("/app")
                print(f"[{host[:24]}] {path} -> {len(hits)} tracking, gtag={dom['gtag']}")
                if hits: fails.append(f"{host}{path}: tracking on a non-live address {hits}")
                if dom["gtag"] != "undefined" or dom["layer"] != "undefined": fails.append(f"{host}{path}: gtag/dataLayer exists on a non-live address")
                if html.count(LOADER) != (0 if app else 1): fails.append(f"{host}{path}: {html.count(LOADER)} loaders in served HTML")
                if app and (dom["footer"] or dom["ld"]): fails.append(f"{host}{path}: marketing footer/structured data present")
                if app and "detailing" in (dom["title"] + dom["desc"]).lower(): fails.append(f"{host}{path}: marketing title/description")
                if not app and not dom["ld"]: fails.append(f"{host}{path}: structured data missing")
                await pg.close()

        # 2. The live domain: marketing pages load the tag once and it tries to report.
        for host in LIVE:
            for path in MARKETING:
                pg, hits, dom, html = await visit(ctx, host, path)
                await pg.wait_for_function("typeof window.gtag === 'function'")
                async def seen(pat):
                    for _ in range(40):
                        if any(pat.search(u) for u in hits): return True
                        await pg.wait_for_timeout(250)
                    return False
                ga = await seen(re.compile(r"/g/collect"))
                ads = await seen(re.compile(r"10789482788"))
                loaders = [u for u in hits if "gtag/js?id=G-X6RCS9SVQW" in u]
                in_dom = await pg.evaluate("document.querySelectorAll('script[src*=\"gtag/js?id=G-X6RCS9SVQW\"]').length")
                print(f"[{host}] {path} -> {len(hits)} tracking, loader requests={len(loaders)}, analytics hit={ga}, ads hit={ads}")
                if html.count(LOADER) != 1: fails.append(f"{host}{path}: {html.count(LOADER)} loaders in served HTML")
                if len(loaders) != 1 or in_dom != 1: fails.append(f"{host}{path}: tag loaded {len(loaders)} times ({in_dom} in page)")
                if not ga: fails.append(f"{host}{path}: Analytics never tried to record the page view")
                if not ads: fails.append(f"{host}{path}: Ads tag never tried to report")
                await pg.close()
            # app pages stay silent on the live domain too
            for path in ["/app/login", "/app/welcome"]:
                pg, hits, dom, html = await visit(ctx, host, path)
                print(f"[{host}] {path} -> {len(hits)} tracking")
                if hits or html.count(LOADER): fails.append(f"{host}{path}: tracking on an app route")
                await pg.close()
            # Leaving the app in the same tab must bring the tag back (404 "Go home").
            pg, hits, _, _ = await visit(ctx, host, "/app/no-such-page")
            if hits: fails.append(f"{host}/app/no-such-page: tracking on an app route")
            hits.clear()
            await pg.get_by_role("link", name="Go home").click()
            await expect(pg).to_have_url(base(host) + "/")
            await pg.wait_for_function("typeof window.gtag === 'function' && window['ga-disable-G-X6RCS9SVQW'] === false && window['ga-disable-AW-10789482788'] === false")
            for _ in range(40):
                if any("/g/collect" in u for u in hits): break
                await pg.wait_for_timeout(250)
            n = len([u for u in hits if "gtag/js?id=G-X6RCS9SVQW" in u])
            print(f"[{host}] app 404 -> Go home: {len(hits)} tracking, loader requests={n}")
            if n != 1: fails.append(f"{host}: app -> marketing navigation loaded the tag {n} times")
            if not any("/g/collect" in u for u in hits): fails.append(f"{host}: app -> marketing navigation never tried to record a page view")
            await pg.close()

        # 3. The same journey on a preview address must stay silent.
        pg, hits, _, _ = await visit(ctx, PREVIEW, "/app/no-such-page")
        await pg.get_by_role("link", name="Go home").click()
        await expect(pg).to_have_url(base(PREVIEW) + "/")
        await pg.wait_for_timeout(1500)
        g = await pg.evaluate("typeof window.gtag")
        print(f"[preview] app 404 -> Go home: {len(hits)} tracking, gtag={g}")
        if hits or g != "undefined": fails.append("preview: app -> marketing navigation loaded the tag")
        await b.close()
    print("FAIL:\n" + "\n".join(fails) if fails else "PASS"); sys.exit(1 if fails else 0)
asyncio.run(main())
