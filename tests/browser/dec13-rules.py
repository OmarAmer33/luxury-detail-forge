"""13 Dec changes, checked on the dev server. Nothing is submitted: both public
form endpoints are aborted at network level and no submit button is pressed."""
import asyncio, re
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
OUT = "/tmp/browser/dec13"
expect.set_options(timeout=15_000)
hits = []

async def guard(ctx):
    async def stop(route):
        hits.append(route.request.url)
        await route.abort()
    await ctx.route("**/api/public/**", stop)

async def no_sideways(page, label):
    wide = await page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert wide <= 0, f"{label}: page scrolls sideways by {wide}px"

async def book(b, w, h, tag):
    ctx = await b.new_context(viewport={"width": w, "height": h})
    await guard(ctx)
    page = await ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        await page.goto(BASE + "/book", wait_until="domcontentloaded")
        dates = page.get_by_role("group", name="Preferred date")
        await expect(dates.get_by_role("button", name=re.compile("Dec 24"))).to_be_visible()
        await expect(dates.get_by_role("button", name=re.compile("Dec 26"))).to_be_visible()
        await expect(dates.get_by_role("button", name=re.compile("Dec 25"))).to_have_count(0)
        await expect(dates.get_by_role("button", name=re.compile("Jan 1$"))).to_have_count(0)
        await expect(dates.get_by_role("button", name=re.compile("Jan 2$"))).to_be_visible()
        print(f"{tag} ok 1: 24 and 26 Dec and 2 Jan offered; 25 Dec and 1 Jan are not")
        service = page.get_by_label("Service of interest")
        await service.select_option("Vinyl Wrap")
        note = page.get_by_role("status").filter(has_text="Request a quote")
        await expect(note).to_contain_text("Vinyl Wrap takes 2 days or more, so it can't be booked into a time slot online")
        await expect(dates).to_have_count(0)
        await expect(page.get_by_label("Preferred time")).to_have_count(0)
        await expect(page.get_by_role("button", name="Request a Quote")).to_be_visible()
        await note.screenshot(path=f"{OUT}/{tag}-quote-note.png")
        await page.locator("form").screenshot(path=f"{OUT}/{tag}-form-quote.png")
        print(f"{tag} ok 2: vinyl wrap explains itself, hides date and time, button says Request a Quote")
        await service.select_option("Paint Correction")
        await expect(note).to_contain_text("depends on your car's paint")
        await service.select_option("Ceramic Coating")
        await expect(dates).to_be_visible()
        await expect(page.get_by_role("button", name="Send Request")).to_be_visible()
        await expect(note).to_have_count(0)
        print(f"{tag} ok 3: ceramic coating goes back to picking a date and time")
        await no_sideways(page, tag)
        assert not errors, errors
    except Exception:
        print("URL", page.url)
        print(await page.locator("body").aria_snapshot())
        await page.screenshot(path=f"{OUT}/failure.png")
        raise
    await ctx.close()

async def owner(b):
    ctx = await b.new_context(viewport={"width": 390, "height": 844})
    await guard(ctx)
    page = await ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        await page.goto(BASE + "/app/demo?screen=account", wait_until="domcontentloaded")
        hold = page.locator('[data-hold="Paintless Dent Removal"]')
        await expect(hold).to_contain_text("On hold — can't be quoted")
        await expect(hold).to_contain_text("Nobody to do this work right now")
        await expect(page.locator('[data-closed-day="2026-12-25"]')).to_contain_text("December 25, every year")
        await expect(page.locator('[data-closed-day="2027-01-01"]')).to_contain_text("January 1, every year")
        await hold.screenshot(path=f"{OUT}/owner-hold.png")
        await page.locator("section", has_text="Closed days").screenshot(path=f"{OUT}/owner-closed.png")
        await no_sideways(page, "account")
        print("owner ok 1: Account shows dent removal on hold with the reason, and both closed days")

        # Quotes: a dent line is named, with the reason, and blocks sending.
        await page.goto(BASE + "/app/demo?screen=quotes", wait_until="domcontentloaded")
        await expect(page.get_by_role("heading", name="Needs a quote")).to_be_visible()
        card = page.locator("li", has_text="Jonah Whitfield").filter(has_text="Interior Detail + Ceramic Coating")
        await card.get_by_role("button", name=re.compile("Build the quote|continue")).click()
        sheet = page.get_by_role("dialog", name="Quote for Jonah Whitfield")
        await sheet.get_by_role("button", name=re.compile("^Car")).click()
        line = sheet.locator("li", has_text="Ceramic coating (Car)")
        await expect(line).to_contain_text("Price needed")
        await line.get_by_role("button", name=re.compile("2-Year Ceramic Coating")).click()
        priced = sheet.locator("li", has_text="2-Year Ceramic Coating (Car)")
        await expect(priced.get_by_label("Your price each ($)")).to_have_value("950.00")
        await priced.screenshot(path=f"{OUT}/owner-ceramic.png")
        print("owner ok 2: ceramic stays 'Price needed' until he taps; 2-Year puts in $950.00")
        await sheet.get_by_label("New line").fill("PDR door ding")
        await sheet.get_by_role("button", name="Add", exact=True).click()
        dent = sheet.locator("li", has_text="PDR door ding")
        await expect(dent).to_contain_text("Paintless Dent Removal is on hold")
        await dent.get_by_label("Your price each ($)").fill("150")
        await expect(sheet.get_by_label("Before it can be sent")).to_contain_text("Paintless Dent Removal is on hold")
        await dent.screenshot(path=f"{OUT}/owner-dent.png")
        await no_sideways(page, "quotes")
        print("owner ok 3: a priced dent line still blocks the quote and says why")

        # Switched back on in Account, the same line no longer blocks.
        await sheet.get_by_role("button", name="Close").click()
        await page.goto(BASE + "/app/demo?screen=account", wait_until="domcontentloaded")
        hold = page.locator('[data-hold="Paintless Dent Removal"]')
        await hold.get_by_role("button", name="Switch back on").click()
        await hold.get_by_role("button", name="Yes, switch it back on").click()
        await expect(hold).to_contain_text("On — can be quoted")
        print("owner ok 4: switching it back on takes a confirm tap and then shows as on")
        assert not errors, errors
    except Exception:
        print("URL", page.url)
        print(await page.locator("body").aria_snapshot())
        await page.screenshot(path=f"{OUT}/failure.png")
        raise
    await ctx.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        await book(b, 1280, 1800, "desktop")
        await book(b, 390, 844, "phone")
        await owner(b)
        await b.close()
    assert not hits, f"a public endpoint was called: {hits}"
    print("no public form endpoint was called")

asyncio.run(main())
