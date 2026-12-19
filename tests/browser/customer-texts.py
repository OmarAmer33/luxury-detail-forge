"""Browser check (run against the dev server: python3 tests/browser/customer-texts.py).
Customer texts are locked off here, so: Decline must make him call (the text
button is locked and says why), Move must ask for the job length and confirm,
the sent record must be reachable from Account, and the wording says CRM.
Demo data only. The booking endpoint is blocked at network level; nothing is sent."""
import asyncio, re, sys
from pathlib import Path
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
SHOTS = Path("/tmp/browser/phaseb/screenshots"); SHOTS.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=15_000)

async def no_sideways(page, where):
    wide = await page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert wide <= 0, f"sideways scroll on {where}: {wide}px"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        outbound = []
        ctx.on("request", lambda r: outbound.append(r.url) if "leadconnectorhq" in r.url or "send-booking-email" in r.url else None)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        dialog = page.get_by_role("dialog")
        try:
            await page.goto(BASE + "/app/demo?screen=requests", wait_until="domcontentloaded")
            await expect(page.locator('[data-owner-tab="Requests"][data-active="true"]')).to_be_visible()
            cards = page.locator("article[data-need]")
            await expect(cards.first).to_be_visible()
            before = await cards.count()
            card = cards.filter(has_text="Priya Castellano")
            await expect(card.get_by_text("No text goes to Priya. They still get an email.").first).to_be_visible()
            await expect(card.get_by_text("You call them or text them first")).to_be_visible()
            print("ok 1: cards say no text goes but an email does, and that a decline needs a call or a text")

            # Decline: call or text, nothing else.
            await card.get_by_role("button", name=re.compile("Decline request")).click()
            await expect(dialog).to_be_visible()
            await expect(dialog.get_by_text("stays here until you do one")).to_be_visible()
            call = dialog.get_by_role("link", name=re.compile(r"^Call Priya"))
            await expect(call).to_have_attribute("href", re.compile(r"^tel:\+?\d{10,11}$"))
            await expect(dialog.get_by_role("button", name="Text Priya and remove the request")).to_be_disabled()
            await expect(dialog.get_by_text("Texting customers is switched off, so call instead.")).to_be_visible()
            await expect(dialog.get_by_text("Call us at (908) 293-3934 and we'll work something out.")).to_be_visible()
            await expect(dialog.get_by_role("button", name=re.compile("remove the request$")).filter(has_text="called")).to_have_count(0)
            await no_sideways(page, "decline sheet")
            await page.screenshot(path=str(SHOTS / "1_decline.png"))
            # Keep request leaves it exactly where it was.
            await dialog.get_by_role("button", name="Keep request").click()
            await expect(dialog).to_have_count(0)
            await expect(cards).to_have_count(before)
            print("ok 2: decline offers a dialling call button, a locked text with its exact words, and Keep changes nothing")

            await card.get_by_role("button", name=re.compile("Decline request")).click()
            await dialog.get_by_role("button", name="I've already called Priya").click()
            await dialog.get_by_role("button", name="I've called Priya — remove the request").click()
            await expect(dialog).to_have_count(0)
            await expect(cards).to_have_count(before - 1)
            print("ok 3: only after saying he called is the request removed")

            # Move: needs the job length, and says it confirms.
            card = cards.filter(has_text="Sofia Lindqvist")
            await card.get_by_role("button", name="Reschedule appointment").click()
            await expect(dialog.get_by_text("Moving it also confirms it at the new time.")).to_be_visible()
            move = dialog.get_by_role("button", name="Move appointment — emails Sofia")
            day = dialog.get_by_role("button", pressed=False).nth(1)
            await day.click()
            await dialog.get_by_role("button", name="10:00 AM", exact=True).click()
            await expect(move).to_be_disabled()
            await dialog.get_by_role("button", name="4h", exact=True).click()
            await expect(move).to_be_enabled()
            await dialog.get_by_text("See the text they'd get once it's on").click()
            await expect(dialog.get_by_text(re.compile(r"^Hi Sofia, Top Elite Auto here\. We've moved your .* at 10:00 AM, 3 Dundar Road, Springfield\. If that doesn't work, call \(908\) 293-3934\.$"))).to_be_visible()
            await no_sideways(page, "move sheet")
            await move.scroll_into_view_if_needed()
            await page.screenshot(path=str(SHOTS / "2_move.png"))
            await move.click()
            await expect(dialog).to_have_count(0)
            print("ok 4: move needs a job length, shows the text that would go, and saves")

            # Confirm sheet shows the locked state and the would-be text.
            card = cards.filter(has_text="Priya Castellano").or_(cards.filter(has_text="Hannah Okafor")).first
            confirm = cards.get_by_role("button", name="Confirm appointment").first
            await confirm.click()
            await expect(dialog.get_by_text("Texting customers is switched off.")).to_be_visible()
            await expect(dialog.get_by_text(re.compile(r"still gets an email from the appointments system within seconds, saying the appointment is confirmed\. That can't be switched off from here\.$"))).to_be_visible()
            await expect(dialog.get_by_role("button", name=re.compile(r"^Confirm appointment — emails \w+$"))).to_be_visible()
            await dialog.get_by_role("button", name="2h", exact=True).click()
            await dialog.get_by_text("See the text they'd get once it's on").click()
            await expect(dialog.get_by_text(re.compile(r"you're booked at Top Elite Auto: .*Allow about 2 hours\. To change it, call \(908\) 293-3934\.$"))).to_be_visible()
            await page.screenshot(path=str(SHOTS / "3_confirm.png"))
            await dialog.get_by_role("button", name="Close").click()
            print("ok 5: confirm says no text goes, the email does, and shows the text that would go")

            # Account -> the sent record.
            await page.goto(BASE + "/app/demo?screen=account", wait_until="domcontentloaded")
            await page.get_by_role("button", name="Messages sent to customers").click()
            await expect(page.get_by_role("heading", name="Sent to customers")).to_be_visible()
            items = page.get_by_role("list", name="Sent messages").get_by_role("listitem")
            await expect(items.filter(has_text="Reminder, morning of · sent automatically")).to_have_count(1)
            await expect(items.filter(has_text="Booking confirmed · sent when you tapped")).to_have_count(1)
            await expect(items.filter(has_text="Didn't send. The customer did not get this.")).to_have_count(1)
            await expect(items.filter(has_text="To (555) 010-2231").first).to_be_visible()
            await no_sideways(page, "sent record")
            await page.screenshot(path=str(SHOTS / "4_sent.png"))
            print("ok 6: Account opens the record with who, when, the exact text and failures")

            # Wording: CRM, not diary, for the system.
            await page.goto(BASE + "/app/demo?day=trouble", wait_until="domcontentloaded")
            await expect(page.get_by_text(re.compile(r"didn't (reach your CRM|fully come through)"))).to_be_visible()
            await expect(page.get_by_text("Already confirmed in your CRM").first).to_be_visible()
            await expect(page.get_by_text(re.compile("in your diary", re.I))).to_have_count(0)
            await page.get_by_role("region", name="Bookings that didn't come through").get_by_role("button", name="See which").click()
            await expect(page.get_by_text(re.compile("in your CRM")).first).to_be_visible()
            await no_sideways(page, "today")
            print("ok 7: Today names the CRM and no system is called a diary")

            assert not outbound, f"unexpected outbound requests: {outbound}"
            assert not errors, f"page errors: {errors}"
            print("ok 8: nothing left the page for the CRM or the booking endpoint; no page errors")
        except Exception:
            print("FAILED at", page.url)
            print((await page.locator("body").aria_snapshot())[:6000])
            await page.screenshot(path=str(SHOTS / "failure.png"))
            raise
        await b.close()

asyncio.run(main())
