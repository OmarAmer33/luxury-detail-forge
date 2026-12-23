"""Browser check (python3 tests/browser/frame-fixed.py), signed in (sandbox
session; reads only, nothing is asked or sent). The app frame never scrolls or
moves: at 375x667, 390x844 and 430x932, dark and light, on Ask (the long
conversation and an empty one), Today, the calendar, Waiting, Money and Account,
scrolled to the very top and the very bottom, the frame's scrollHeight equals
its clientHeight, it cannot be pushed, the tabs end at the bottom edge, and
nothing inside a screen is positioned against the frame."""
import asyncio, re, sys
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
BASE = "http://localhost:8080"
OUT = Path("/tmp/browser/frame-fixed"); OUT.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=20_000)

PUSH = """(where) => {
  const f = document.querySelector('[data-owner-frame]'), s = document.querySelector('[data-owner-scroll]');
  s.scrollTop = where === 'top' ? 0 : s.scrollHeight;
  f.scrollTop = 600; document.scrollingElement.scrollTop = 600;   // try to push the frame itself
}"""
READ = """() => {
  const f = document.querySelector('[data-owner-frame]'), s = document.querySelector('[data-owner-scroll]');
  const nav = document.querySelector('nav[aria-label="Main navigation"]').getBoundingClientRect();
  const head = f.querySelector('header').getBoundingClientRect();
  const loose = [...s.querySelectorAll('*')].filter(e => {
    const p = getComputedStyle(e).position;
    return p === 'absolute' && e.offsetParent && !s.contains(e.offsetParent);
  }).length;
  return { client: f.clientHeight, scroll: f.scrollHeight, frameTop: f.scrollTop, pageTop: document.scrollingElement.scrollTop,
           top: f.getBoundingClientRect().top, headTop: head.top, navBottom: nav.bottom, navTop: nav.top, vh: innerHeight, loose,
           inner: [s.clientHeight, s.scrollHeight, Math.round(s.scrollTop)], navPad: getComputedStyle(document.querySelector('nav[aria-label="Main navigation"]')).paddingBottom };
}"""

async def hold(page, where):
    worst = None
    for end in ("top", "bottom"):
        await page.evaluate(PUSH, end)
        await page.mouse.move(200, 300); await page.mouse.wheel(0, -4000 if end == "top" else 4000)
        r = await page.evaluate(READ)
        assert r["scroll"] == r["client"], f"{where} at {end}: frame overflows {r}"
        assert r["frameTop"] == 0 and r["pageTop"] == 0 and r["top"] == 0 and r["headTop"] == 0, f"{where} at {end}: frame moved {r}"
        assert abs(r["navBottom"] - r["vh"]) < 0.5, f"{where} at {end}: tabs not at the bottom edge {r}"
        assert r["loose"] == 0, f"{where} at {end}: {r['loose']} things placed against the frame {r}"
        worst = r
    return worst

async def run(p, w, h, theme):
    b = await p.chromium.launch(headless=True)
    ctx = await signed_in_context(b, viewport={"width": w, "height": h})
    await ctx.route("**/api/public/**", lambda r: r.abort())
    await ctx.route(re.compile(r"google|doubleclick|gtag"), lambda r: r.abort())
    page = await ctx.new_page()
    tag = f"[{w}x{h} {theme}]"
    try:
        await page.goto(BASE + "/app/assistant", wait_until="domcontentloaded")
        await expect(page.locator("[data-owner-tab]")).to_have_count(4)
        await page.evaluate("t => localStorage.setItem('owner-theme-v1', t)", theme)
        await page.reload(wait_until="domcontentloaded")
        await expect(page.locator(f'html[data-owner-theme="{theme}"]')).to_have_count(1)
        await expect(page.locator('[data-owner-tab="Ask"][data-active="true"]')).to_be_visible()
        await expect(page.get_by_text("Loading…")).to_have_count(0)
        bubbles = await page.locator("[data-assistant-role]").count()
        r = await hold(page, f"{tag} Ask, {bubbles} messages")
        print(f"{tag} Ask with {bubbles} messages: frame {r['client']}/{r['scroll']}, list {r['inner'][0]} of {r['inner'][1]}, tabs end at {r['navBottom']} of {r['vh']}")
        await page.evaluate(PUSH, "top")
        await page.screenshot(path=str(OUT / f"ask-top-{w}-{theme}.png"))
        if bubbles:
            await page.get_by_role("button", name="Start a new conversation").click()   # local only: asks nothing
            await expect(page.get_by_text("Try one of these")).to_be_visible()
            await expect(page.locator("[data-assistant-role]")).to_have_count(0)
            r = await hold(page, f"{tag} Ask, empty")
            print(f"{tag} Ask empty: frame {r['client']}/{r['scroll']}, tabs end at {r['navBottom']}")
            await page.screenshot(path=str(OUT / f"ask-empty-{w}-{theme}.png"))
        for name, path in [("Today", "/app"), ("Calendar", "/app?view=calendar"), ("Waiting", "/app/waiting"), ("Money", "/app/money"), ("Account", "/app/account")]:
            await page.goto(BASE + path, wait_until="domcontentloaded")
            await expect(page.locator("[data-owner-tab]")).to_have_count(4)
            await expect(page.locator("[data-headline], h1, h2").first).to_be_visible()
            r = await hold(page, f"{tag} {name}")
            print(f"{tag} {name}: frame {r['client']}/{r['scroll']}, region {r['inner'][0]} of {r['inner'][1]}")
    except Exception:
        print("FAILED", tag, page.url)
        print(await page.locator("body").aria_snapshot())
        await page.screenshot(path=str(OUT / "failure.png"))
        raise
    await b.close()

async def main():
    async with async_playwright() as p:
        for w, h in [(375, 667), (390, 844), (430, 932)]:
            for theme in ("dark", "light"):
                await run(p, w, h, theme)
    print("all ok")
asyncio.run(main())
