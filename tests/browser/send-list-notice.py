"""The held-back notice on Today, in the demo (fixtures only, nothing sent)."""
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
        box = page.get_by_role("region", name="Messages held back")
        await expect(box).to_contain_text("Test list is on: messages only go to 2 approved numbers and addresses. 2 messages were held back.")
        await expect(box.get_by_role("listitem")).to_have_count(0)
        await box.get_by_role("button", name="See which").click()
        items = box.get_by_role("listitem")
        await expect(items).to_have_count(2)
        await expect(items.nth(0)).to_contain_text("Text to a customer (confirmed)")
        await expect(items.nth(0)).to_contain_text("To (555) 010-4471")
        await expect(items.nth(0)).to_contain_text("Not on the test list. Nothing was sent.")
        await expect(items.nth(1)).to_contain_text("New-booking email to the shop")
        await expect(items.nth(1)).to_contain_text("held back 2 times")
        wide = await page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert wide <= 0, f"scrolls sideways by {wide}px"
        await box.screenshot(path=f"/tmp/browser/sendlist/box-{w}.png")
        # The ordinary demo day says nothing about it.
        await page.goto(BASE + "/app/demo?screen=today", wait_until="domcontentloaded")
        await expect(page.get_by_role("heading", level=1).first).to_be_visible()
        await expect(page.get_by_role("region", name="Messages held back")).to_have_count(0)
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
