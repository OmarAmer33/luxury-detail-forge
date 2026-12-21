"""Browser check (python3 tests/browser/welcome-fit.py demo|owner).
The first-run screen must fit a 390x844 phone with Show me fully visible and
nothing to scroll, and must show only the wording for the switches as they are.
owner: run `lovable auth-session --json --user <id>` first. The booking endpoint
is blocked; this screen reads no CRM data."""
import asyncio, re, sys
from pathlib import Path
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
OUT = Path("/tmp/browser/welcome"); OUT.mkdir(parents=True, exist_ok=True)
MODE = sys.argv[1] if len(sys.argv) > 1 else "demo"
SIZES = [(390, 844), (375, 667), (430, 932)]

async def check(page, w, h, label):
    await page.set_viewport_size({"width": w, "height": h})
    btn = page.get_by_role("button", name="Show me")
    await expect(btn).to_be_visible()
    box = await btn.bounding_box()
    spare = h - (box["y"] + box["height"])
    scroll = await page.evaluate("""() => { let m = 0; for (const e of document.querySelectorAll('*'))
        m = Math.max(m, e.scrollHeight - e.clientHeight > 1 && getComputedStyle(e).overflowY != 'visible' ? e.scrollHeight - e.clientHeight : 0); return m }""")
    sideways = await page.evaluate("document.documentElement.scrollWidth - innerWidth")
    lines = await page.locator("ul li").all_inner_texts()
    await page.screenshot(path=str(OUT / f"{label}-{w}x{h}.png"))
    print(f"{label} {w}x{h}: button bottom {box['y']+box['height']:.0f}, spare below {spare:.0f}px, scrollable {scroll}px, sideways {sideways}px")
    return spare, scroll, lines

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        if MODE == "owner":
            from lovable_playwright_defaults import signed_in_context
            ctx = await signed_in_context(b)
        else:
            ctx = await b.new_context()
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        google = []
        ctx.on("request", lambda r: google.append(r.url) if re.search(r"googletagmanager|google-analytics|doubleclick|google\.com/(rmkt|pagead)", r.url) else None)
        page = await ctx.new_page()
        await page.set_viewport_size({"width": 390, "height": 844})
        await page.goto(BASE + ("/app/welcome" if MODE == "owner" else "/app/demo?screen=welcome"), wait_until="domcontentloaded")
        for w, h in SIZES:
            spare, scroll, lines = await check(page, w, h, MODE)
            if (w, h) == (390, 844):
                assert spare >= 60, spare
                assert scroll == 0, scroll
                for l in lines: print("  -", l)
                text = " ".join(lines)
                assert "Four tabs." in text and "Ask is the quick way." in text, text
                assert "The appointments system also emails customers" in text, text
                # Demo and localhost: every send switch is off, so nothing is promised.
                assert "Sending a quote isn't switched on yet." in text, text
                assert not re.search(r"on their own to|reminder|diary|Inbox|CRM|You can reply|test mode", text), text
                assert len(lines) == 5
        assert not google, google
        print("PASS", MODE)
        await b.close()
asyncio.run(main())
