"""Messages left unsent on purpose, on Today in the demo (fixtures only, nothing sent)."""
import asyncio
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
expect.set_options(timeout=15_000)

async def run(b, w, h):
    ctx = await b.new_context(viewport={"width": w, "height": h})
    hits = []
    async def stop(route):
        hits.append(route.request.url); await route.abort()
    await ctx.route("**/api/public/**", stop)
    page = await ctx.new_page()
    try:
        await page.goto(BASE + "/app/demo?screen=today&day=trouble", wait_until="domcontentloaded")
        box = page.get_by_role("region", name="Messages not sent on purpose")
        await expect(box).to_contain_text("On purpose, not a fault: a message wasn't sent for 1 website booking in the last 7 days")
        await expect(box.get_by_role("listitem")).to_have_count(0)
        await box.get_by_role("button", name="See which").click()
        item = box.get_by_role("listitem")
        await expect(item).to_have_count(1)
        await expect(item).to_contain_text("Priya Raman")
        await expect(item).to_contain_text("Nothing was emailed to the shop: the shop's address isn't on the test list.")
        await expect(item).to_contain_text("No text was sent to you: texts about new bookings are switched off.")
        await expect(item).not_to_contain_text("didn't send")
        # The real faults stay in their own red section, and the held one is not in it.
        red = page.get_by_role("region", name="Bookings that didn't come through")
        await expect(red).to_contain_text("2 website bookings in the last 7 days didn't fully come through")
        await expect(red).not_to_contain_text("Priya Raman")
        wide = await page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert wide <= 0, f"scrolls sideways by {wide}px"
        await box.screenshot(path=f"/tmp/browser/holds/box-{w}.png")
        await page.goto(BASE + "/app/demo?screen=today", wait_until="domcontentloaded")
        await expect(page.get_by_role("heading", level=1).first).to_be_visible()
        await expect(page.get_by_role("region", name="Messages not sent on purpose")).to_have_count(0)
        await expect(page.get_by_text("Couldn't check whether every website booking")).to_have_count(0)
        assert not hits, hits
        print(f"{w}px ok")
    except Exception:
        print(await page.locator("body").aria_snapshot()); raise
    finally:
        await ctx.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        for w, h in [(390, 844), (430, 932), (1280, 1800)]:
            await run(b, w, h)
        await b.close()
asyncio.run(main())
