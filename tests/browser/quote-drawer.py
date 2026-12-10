"""Browser check (run against the dev server: python3 tests/browser/quote-drawer.py).
The quote sheet must never trap the Quotes screen: closing it, switching tabs or
reloading always ends on the list. Opening a sheet and closing it untouched must
not start a draft; a real choice must. Same one-time rule for an Inbox conversation.
Demo data only. The booking endpoint is blocked at network level; nothing is submitted."""
import asyncio, sys
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
expect.set_options(timeout=15_000)

def tab(page, name, active=False):
    return page.locator(f'[data-owner-tab="{name}"]' + ('[data-active="true"]' if active else ""))

async def no_param(page, name):
    await page.wait_for_function(f"() => !new URL(location.href).searchParams.has('{name}')")

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        dialog = page.get_by_role("dialog")
        list_heading = page.get_by_role("heading", name="Needs a quote")
        try:
            # 1. Today -> Build a quote: the sheet opens and the address is already clean.
            await page.goto(BASE + "/app/demo", wait_until="domcontentloaded")
            await expect(tab(page, "Today", True)).to_be_visible()
            await page.get_by_role("button", name="Build a quote for Sofia").click()
            await expect(page.get_by_role("dialog", name="Quote for Sofia Lindqvist")).to_be_visible()
            await no_param(page, "inquiry")
            print("ok 1: sheet opens from Today and the address no longer asks for it")

            # 2. Close removes it for good.
            await dialog.get_by_role("button", name="Close").click()
            await expect(dialog).to_have_count(0)
            await no_param(page, "inquiry")
            await expect(list_heading).to_be_visible()
            print("ok 2: Close leaves the list and no inquiry in the address")

            # 3. Another tab and back: the list, not the sheet.
            for other in ["Today", "Requests", "Inbox", "Money"]:
                await tab(page, other).click()
                await expect(tab(page, other, True)).to_be_visible()
                await tab(page, "Quotes").click()
                await expect(tab(page, "Quotes", True)).to_be_visible()
                await expect(list_heading).to_be_visible()
                await expect(dialog).to_have_count(0)
                await no_param(page, "inquiry")
            print("ok 3: every tab round trip returns to the Quotes list")

            # 4. Reload after closing: the list.
            await page.reload(wait_until="domcontentloaded")
            await expect(tab(page, "Quotes", True)).to_be_visible()
            await expect(list_heading).to_be_visible()
            await expect(dialog).to_have_count(0)
            print("ok 4: reload after closing shows the list")

            # 5. A shared or bookmarked link opens the quote once, then cleans itself up.
            await page.goto(BASE + "/app/demo?screen=quotes&inquiry=demo-7", wait_until="domcontentloaded")
            await expect(page.get_by_role("dialog", name="Quote for Sofia Lindqvist")).to_be_visible()
            await no_param(page, "inquiry")
            await page.reload(wait_until="domcontentloaded")
            await expect(list_heading).to_be_visible()
            await expect(dialog).to_have_count(0)
            print("ok 5: a link with an inquiry opens once; reload shows the list")

            # 6. Switching tabs while the sheet is open does not bring it back.
            await page.goto(BASE + "/app/demo?screen=quotes&inquiry=demo-7", wait_until="domcontentloaded")
            await expect(dialog).to_be_visible()
            await no_param(page, "inquiry")
            await dialog.get_by_role("button", name="Close").click()
            await tab(page, "Money").click()
            await expect(tab(page, "Money", True)).to_be_visible()
            await tab(page, "Quotes").click()
            await expect(list_heading).to_be_visible()
            await expect(dialog).to_have_count(0)
            print("ok 6: tab switch after a linked open returns to the list")

            # 7. Untouched sheet leaves no draft; a confirmed size starts one.
            card = page.get_by_role("listitem").filter(has_text="2022 Chevrolet Tahoe")
            await card.get_by_text("Build the quote").click()
            await expect(page.get_by_role("dialog", name="Quote for Priya Castellano")).to_be_visible()
            await expect(dialog.get_by_text("Saved", exact=False)).to_have_count(0)
            await dialog.get_by_role("button", name="Close").click()
            await expect(dialog).to_have_count(0)
            await page.wait_for_timeout(1500)  # longer than the save delay; asserting an absence
            await expect(card.get_by_text("Build the quote")).to_be_visible()
            await expect(card.get_by_text("Draft started")).to_have_count(0)
            print("ok 7a: opening and closing untouched leaves no draft")
            await card.get_by_text("Build the quote").click()
            await dialog.get_by_role("button", name="SUV", exact=True).click()
            await dialog.get_by_role("button", name="Close").click()
            await expect(card.get_by_text("Draft started")).to_be_visible()
            print("ok 7b: confirming a vehicle size starts the draft")

            # 8. Inbox: a conversation opened from Today does not reopen itself.
            await page.goto(BASE + "/app/demo", wait_until="domcontentloaded")
            await expect(tab(page, "Today", True)).to_be_visible()
            await page.get_by_role("button", name="Reply to", exact=False).first.click()
            await expect(dialog).to_be_visible()
            await no_param(page, "conversation")
            await dialog.get_by_role("button", name="Close").click()
            await tab(page, "Money").click()
            await expect(tab(page, "Money", True)).to_be_visible()
            await tab(page, "Inbox").click()
            await expect(tab(page, "Inbox", True)).to_be_visible()
            await expect(dialog).to_have_count(0)
            await page.reload(wait_until="domcontentloaded")
            await expect(tab(page, "Inbox", True)).to_be_visible()
            await expect(dialog).to_have_count(0)
            print("ok 8: a conversation opened from Today stays closed after tab switch and reload")
            # 9. A Money drill-down can be put away, and a tab switch never brings it back.
            await tab(page, "Money").click()
            await page.get_by_role("button", name="Show quotes: Gone quiet — chase").click()
            drill = page.get_by_role("heading", name="Gone quiet — chase — biggest first")
            await expect(drill).to_be_visible()
            await page.get_by_role("button", name="Hide Gone quiet — chase").click()
            await expect(drill).to_have_count(0)
            await no_param(page, "bucket")
            await tab(page, "Money").click()
            await page.get_by_role("button", name="Show quotes: Gone quiet — chase").click()
            await expect(page.get_by_role("heading", name="Gone quiet — chase — biggest first")).to_be_visible()
            await tab(page, "Today").click()
            await expect(tab(page, "Today", True)).to_be_visible()
            await tab(page, "Quotes").click()
            await expect(list_heading).to_be_visible()
            await expect(page.get_by_role("heading", name="Gone quiet — chase — biggest first")).to_have_count(0)
            print("ok 9: a Money drill-down hides on tap and is gone after a tab switch")
            if errors:
                raise AssertionError(f"page errors: {errors}")
            print("PASS")
        except Exception:
            print("URL", page.url)
            print(await page.locator("body").aria_snapshot())
            raise
        finally:
            await b.close()

asyncio.run(main())
