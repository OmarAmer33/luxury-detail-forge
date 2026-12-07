"""Browser check (run against the dev server: python3 tests/browser/tracking-boundary.py).
Fails if any Google tag / Analytics / Ads / doubleclick request happens on an /app
route, or if none happens on a marketing route, or if marketing nav/footer exist on /app.
The booking endpoint is blocked at network level; nothing is submitted."""
import asyncio, re, sys
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
TRACK = re.compile(r"googletagmanager\.com|google-analytics\.com|doubleclick\.net|googleadservices\.com|google\.com/(pagead|ccm)")
APP = ["/app", "/app?view=calendar", "/app/requests", "/app/quotes", "/app/inbox", "/app/money", "/app/login", "/app/demo", "/app/demo?screen=today&view=calendar", "/app/welcome", "/app/sent", "/app/demo?screen=sent", "/app/account", "/app/customers/phone:5550106604", "/app/demo?screen=account", "/app/demo?screen=customer&customer=phone%3A5550106604&name=Hana%20Kobayashi"]
MARKETING = ["/", "/book"]
fails = []
async def visit(ctx, path):
    pg = await ctx.new_page(); hits = []
    pg.on("request", lambda r: TRACK.search(r.url) and hits.append(r.url))
    await pg.goto(BASE + path); await pg.wait_for_load_state("load")
    await pg.wait_for_timeout(1500)  # let async tag requests start; we assert on network, not UI
    dom = await pg.evaluate("""()=>({footer:document.querySelectorAll('footer').length,
      ld:document.querySelectorAll('script[type="application/ld+json"]').length,
      title:document.title, desc:document.querySelector('meta[name=description]')?.content||''})""")
    return pg, hits, dom
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        for path in APP:
            pg, hits, dom = await visit(ctx, path)
            print(path, "->", pg.url.replace(BASE, ""), len(hits), "tracking;", dom)
            if hits: fails.append(f"{path}: tracking {hits}")
            if dom["footer"] or dom["ld"]: fails.append(f"{path}: marketing footer/structured data present")
            if "detailing" in (dom["title"] + dom["desc"]).lower(): fails.append(f"{path}: marketing title/description")
            await pg.close()
        for path in MARKETING:
            pg, hits, dom = await visit(ctx, path)
            print(path, len(hits), "tracking;", dom["title"])
            if not hits: fails.append(f"{path}: no tracking request on marketing route")
            if not dom["ld"]: fails.append(f"{path}: structured data missing")
            await pg.close()
        # Leaving the app in the same tab must bring the tag back (404 "Go home").
        pg, hits, _ = await visit(ctx, "/app/no-such-page")
        hits.clear()
        await pg.get_by_role("link", name="Go home").click()
        await expect(pg).to_have_url(BASE + "/")
        await pg.wait_for_function("typeof window.gtag === 'function' && window['ga-disable-G-X6RCS9SVQW'] === false")
        await pg.wait_for_timeout(1500)
        print("app 404 -> Go home:", len(hits), "tracking")
        if not hits: fails.append("app -> marketing navigation did not load the tag")
        await b.close()
    print("FAIL:\n" + "\n".join(fails) if fails else "PASS"); sys.exit(1 if fails else 0)
asyncio.run(main())
