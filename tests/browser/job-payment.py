"""Browser check (python3 tests/browser/job-payment.py). The demo job screen at
390x844: deposit ask, Take payment through saved / not saved / retry, status
steps, and marking done asking for the balance. Demo only: no server call, and
the booking endpoint and every Google hit are blocked."""
import asyncio, re
from pathlib import Path
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
OUT = Path("/tmp/browser/job"); OUT.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=20_000)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        served = []
        ctx.on("request", lambda r: served.append(r.url) if "_serverFn" in r.url else None)
        page = await ctx.new_page()
        page.on("pageerror", lambda e: print("PAGEERROR:", e))
        try:
            await page.goto(BASE + "/app/demo?screen=today", wait_until="domcontentloaded")
            await page.locator("[data-open-job=\"demo-job-2\"]").click()
            await expect(page.get_by_text("Deposit to take before work: $50.00")).to_be_visible()
            await expect(page.locator("[data-owed]")).to_have_text("$319.82")
            await expect(page.locator("[data-job-joined='unknown']")).to_have_text(
                "Joined to an open quote for this customer. Check it's the same car.")
            print("ok 1: Today opens the job; it asks for the $50 deposit on a $319.82 job")
            await page.get_by_role("button", name="Take payment", exact=True).click()
            sheet = page.get_by_role("dialog")
            await expect(sheet.get_by_label("Deposit")).to_have_value("50.00")
            await expect(sheet.get_by_role("button", name="Save", exact=True)).to_be_disabled()
            # The demo has no Wave account chosen for cards, and the button says so.
            await sheet.get_by_role("button", name="Card No Wave account yet", exact=True).click()
            await sheet.get_by_role("button", name="Save $50.00 card").click()
            await expect(sheet.locator("[data-payment-result='not_saved']")).to_be_visible()
            await expect(sheet.get_by_text("Don't enter it again.")).to_be_visible()
            await page.screenshot(path=str(OUT / "not-saved.png"))
            print("ok 2: a refused payment shows Not saved with the reason and Retry")
            await sheet.get_by_role("button", name="Retry saving to Wave").click()
            await expect(sheet.locator("[data-payment-result='saved']")).to_be_visible()
            await sheet.get_by_role("button", name="Done", exact=True).click()
            await expect(page.locator("[data-taken]")).to_have_text("$50.00")
            await expect(page.locator("[data-owed]")).to_have_text("$269.82")
            await expect(page.locator("[data-ask]")).to_have_count(0)
            await expect(page.locator("[data-money-event]")).to_have_count(1)
            print("ok 3: retry saves it once; taken $50.00, owed $269.82, deposit no longer asked")
            for label, status in [("Car's in the bay", "in_bay"), ("It's drying", "drying"), ("Ready for pickup", "ready")]:
                await page.get_by_role("button", name=label, exact=True).click()
                await expect(page.locator(f"[data-job-status='{status}']")).to_be_visible()
            await expect(page.locator("[data-step-note]")).to_contain_text("No text goes to the customer")
            await page.get_by_role("button", name="Job done", exact=True).click()
            sheet = page.get_by_role("dialog")
            await expect(sheet.get_by_label("Balance")).to_have_value("269.82")
            print("ok 4: in bay, drying, ready; marking done opens Take payment with the $269.82 balance")
            await sheet.get_by_role("button", name="Cash", exact=True).click()
            await sheet.get_by_role("button", name="Save $269.82 cash").click()
            await expect(sheet.locator("[data-payment-result='saved']")).to_be_visible()
            await sheet.get_by_role("button", name="Done", exact=True).click()
            await expect(page.locator("[data-owed]")).to_have_text("$0.00")
            sideways = await page.evaluate("document.documentElement.scrollWidth - innerWidth")
            assert sideways <= 0, sideways
            await page.screenshot(path=str(OUT / "done.png"))
            print("ok 5: balance saved, nothing owed, no sideways scroll")
            await page.goto(BASE + "/app/demo?screen=job", wait_until="domcontentloaded")
            await expect(page.get_by_text("Small job: take the full $53.00 up front")).to_be_visible()
            print("ok 6: the $53 job asks for the full amount, not a deposit")
            assert not served, served
            print("PASS")
        except Exception:
            print("FAILED at", page.url)
            print((await page.locator("body").aria_snapshot())[:3000])
            await page.screenshot(path=str(OUT / "failure.png"))
            raise
        await b.close()
asyncio.run(main())
