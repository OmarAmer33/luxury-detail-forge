"""Browser check (python3 tests/browser/sweep.py). The 6 December user-testing
sweep at 390x844 on demo data: one time per appointment, a countdown that keeps
up, where the buttons sit and what they say they send, the car on every card,
what leads Requests and Today, and undo on Decline. Demo only: no server
action, and the booking endpoint and every Google hit are blocked."""
import asyncio, re
from pathlib import Path
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
OUT = Path("/tmp/browser/sweep"); OUT.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=20_000)

async def sideways(page, where):
    over = await page.evaluate("Math.max(...[...document.querySelectorAll('*')].map(e => e.scrollWidth - e.clientWidth).filter(n => n > 0).concat([document.documentElement.scrollWidth - innerWidth]))")
    assert over <= 1, f"{where}: sideways scroll {over}"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        await ctx.route(re.compile(r"google|doubleclick|gtag"), lambda r: r.abort())
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        try:
            # 1. One appointment, one time, on two separately loaded screens.
            await page.goto(BASE + "/app/demo?screen=today", wait_until="domcontentloaded")
            await expect(page.locator('[data-owner-tab="Today"][data-active="true"]')).to_be_visible()
            needs = page.locator("article[data-need]")
            first = needs.first
            await expect(first).to_have_attribute("data-need", "demo-9")
            when_today = await first.locator("p.font-semibold").first.inner_text()
            assert re.search(r":(00|30) [AP]M$", when_today), when_today
            await expect(first.get_by_text(re.compile(r"^Starts in "))).to_be_visible()
            seen = await page.locator("article[data-need], article[data-work]").evaluate_all("els => els.map(e => e.dataset.need ? e.dataset.state : e.dataset.workKind)")
            rank = {"soon": 0, "message": 1, "accepted": 2, "later": 3, "quote": 4, "chase": 5, "past": 6}
            assert [rank[x] for x in seen] == sorted(rank[x] for x in seen) and len(seen) == 16 and "chase" not in seen, seen
            waits = await page.locator('article[data-work-kind="message"]').evaluate_all("els => els.map(e => e.querySelector('p').textContent)")
            assert waits[0].startswith("Waiting 2d") and waits[-1].startswith("Waiting 20m"), waits
            await expect(page.locator("[data-today-gap]")).to_have_count(0)
            await expect(page.get_by_role("heading", name="16 waiting on you")).to_be_visible()
            quiet = page.locator("[data-quiet-line]")
            await expect(quiet).to_have_text("1 quote gone quiet")
            assert "$" not in await quiet.inner_text()
            await page.screenshot(path=str(OUT / "today-top.png"))
            print(f"ok 1: Today order {seen[0]}..{seen[-1]}: next-day arrivals ({when_today}), replies longest first, accepted, further out, needs a price, missed last; gone-quiet quotes on their own line, count only")

            # 2. The quote button sits inside its card, and says nothing is sent.
            quote = first.get_by_role("button", name="Build a quote for Hannah")
            cb, qb = await first.bounding_box(), await quote.bounding_box()
            assert qb["x"] >= cb["x"] and qb["x"] + qb["width"] <= cb["x"] + cb["width"], (cb, qb)
            assert qb["y"] >= cb["y"] and qb["y"] + qb["height"] <= cb["y"] + cb["height"], (cb, qb)
            await expect(first.get_by_text("Opens the quote builder. Nothing is sent until you review it.")).to_be_visible()
            work = page.locator("article[data-work]")
            await expect(work).to_have_count(8)
            await expect(work.locator("[data-button-caption]")).to_have_count(8)
            accepted = work.filter(has_text="Accepted — book it")
            await expect(accepted.get_by_text("$405.18")).to_be_visible()
            await expect(accepted.get_by_text("2022 Chevrolet Tahoe — black")).to_be_visible()
            await expect(accepted.get_by_text("No customer message is sent. Call Marcus to agree a day.")).to_be_visible()
            await accepted.screenshot(path=str(OUT / "accepted.png"))
            await expect(page.locator("article[data-job]").filter(has_text="Owen Delacroix").get_by_text("2022 Chevy Tahoe — black")).to_be_visible()
            today_h = await page.get_by_role("heading", name="Needs you", exact=True).evaluate("e => [getComputedStyle(e).textTransform, getComputedStyle(e).fontSize, e.textContent]")
            await sideways(page, "today")
            print("ok 2: quote button is inside the card; every work card says what its button sends; accepted card shows car and price")

            # 3. Requests: same time, soonest first, missed under their own heading.
            await page.goto(BASE + "/app/demo?screen=requests", wait_until="domcontentloaded")
            await expect(page.locator('[data-owner-tab="Requests"][data-active="true"]')).to_be_visible()
            cards = page.locator("article[data-need]")
            await expect(cards.first).to_have_attribute("data-need", "demo-9")
            when_requests = await cards.first.locator("p.font-semibold").first.inner_text()
            assert when_requests == when_today, (when_today, when_requests)
            ids = await cards.evaluate_all("els => els.map(e => e.dataset.need)")
            assert ids[-2:] == ["demo-7", "demo-8"], ids
            await expect(page.get_by_role("heading", name="Missed — still needs a new time")).to_be_visible()
            await page.screenshot(path=str(OUT / "requests-top.png"))
            await sideways(page, "requests")
            print(f"ok 3: Requests shows the same {when_requests}, soonest first, the two missed times last")

            # 4. Undo on Decline: nothing happens until the wait runs out.
            before = await cards.count()
            card = cards.filter(has_text="Priya Castellanos")
            decline = card.get_by_role("button", name=re.compile("Decline request"))
            box = await decline.bounding_box()
            assert box["height"] >= 56 and box["width"] >= 300, box
            await decline.screenshot(path=str(OUT / "decline-button.png"))
            dialog = page.get_by_role("dialog")
            async def decline_called():
                await card.get_by_role("button", name=re.compile("Decline request")).click()
                await expect(dialog.get_by_text("2023 Honda Accord — white · Window Tint")).to_be_visible()
                await dialog.get_by_role("button", name="I've already called Priya").click()
                await dialog.get_by_role("button", name="I've called Priya — remove the request").click()
                await expect(dialog).to_have_count(0)
            await decline_called()
            bar = page.locator("[data-decline-pending]")
            await expect(bar).to_contain_text("Removing Priya Castellanos's request in")
            await expect(bar).to_contain_text("No customer message is sent.")
            undo = bar.get_by_role("button", name="Undo — keep the request")
            await expect(undo).to_be_in_viewport(ratio=1)
            assert (await undo.bounding_box())["height"] >= 56
            await expect(cards).to_have_count(before - 1)
            await page.screenshot(path=str(OUT / "undo.png"))
            await undo.click()
            await expect(bar).to_have_count(0)
            await expect(cards).to_have_count(before)
            await expect(card).to_be_visible()
            await expect(page.locator("[data-decline-note]")).to_have_count(0)
            print("ok 4: Undo is full width and on screen; tapping it puts the request back and nothing was removed")

            # 5. Putting the app away before it goes through: not declined, and said so.
            await decline_called()
            await expect(bar).to_be_visible()
            await page.evaluate("Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'}); document.dispatchEvent(new Event('visibilitychange'))")
            note = page.locator("[data-decline-note]")
            await expect(note).to_contain_text("Priya Castellanos's request was not declined")
            await expect(cards).to_have_count(before)
            await page.evaluate("delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange'))")
            await note.get_by_role("button", name="OK").click()
            await expect(note).to_have_count(0)
            print("ok 5: app put away mid-wait: the request stays and the screen says it was not declined")

            # 6. Left alone, the decline goes through once.
            await decline_called()
            await expect(bar).to_be_visible()
            await expect(bar).to_have_count(0)
            await expect(cards).to_have_count(before - 1)
            await expect(page.locator("[data-decline-note]")).to_have_count(0)
            await expect(page.get_by_text(f"{before - 1} waiting")).to_be_visible()
            print("ok 6: left alone for the wait, the request is removed")

            # 7. A countdown never goes stale: two hours on, the same screen has moved on.
            await page.clock.install()
            await page.goto(BASE + "/app/demo?screen=requests", wait_until="domcontentloaded")
            soon = page.locator('article[data-need="demo-9"]')
            await expect(soon.get_by_text(re.compile(r"^Starts in "))).to_be_visible()
            await page.clock.fast_forward("02:00:00")
            await expect(soon).to_have_attribute("data-state", "past")
            await expect(soon.get_by_text(re.compile(r"^Requested time passed "))).to_be_visible()
            await expect(soon.get_by_role("button", name="Confirm appointment")).to_have_count(0)
            print("ok 7: with no reload, two hours later the card says the time has passed and Confirm is gone")
            await page.close()
            page = await ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)))

            # 8. Quotes: same heading style as Today; accepted card has car, price and no hidden send.
            await page.goto(BASE + "/app/demo?screen=quotes", wait_until="domcontentloaded")
            await expect(page.locator('[data-owner-tab="Quotes"][data-active="true"]')).to_be_visible()
            quotes_h = await page.get_by_role("heading", name="Needs you", exact=True).evaluate("e => [getComputedStyle(e).textTransform, getComputedStyle(e).fontSize, e.textContent]")
            assert quotes_h == today_h and today_h[0] == "none", (today_h, quotes_h)
            nq = await page.get_by_role("heading", name="Needs a quote", exact=True).evaluate("e => [getComputedStyle(e).textTransform, getComputedStyle(e).fontSize]")
            assert nq == today_h[:2], nq
            acc = page.get_by_role("listitem").filter(has_text="Accepted — book it").first
            price = acc.get_by_text("$405.18")
            await expect(price).to_be_visible()
            pb = await price.bounding_box()
            assert pb["x"] >= 0 and pb["x"] + pb["width"] <= 390, pb
            await expect(acc.get_by_text("2022 Chevrolet Tahoe — black")).to_be_visible()
            await expect(acc.get_by_text("Call Marcus to agree a day.")).to_be_visible()
            await sideways(page, "quotes")
            print("ok 8: Quotes and Today use one heading style; the accepted card shows its price whole")

            # 9. Inbox: the car on every row, one clock per row, no record number.
            await page.goto(BASE + "/app/demo?screen=inbox", wait_until="domcontentloaded")
            await expect(page.locator('[data-owner-tab="Inbox"][data-active="true"]')).to_be_visible()
            rows = page.get_by_role("list").get_by_role("listitem")
            await expect(rows).to_have_count(4)
            for i in range(4):
                text = await rows.nth(i).inner_text()
                assert re.search(r"\b(19|20)\d\d ", text), text
                assert len(re.findall(r"Waiting|Answered", text)) == 1, text
                assert "E-D" not in text and "Over an hour" not in text, text
                assert not ("Waiting" in text and " ago" in text), text
            await expect(page.get_by_text("Call tracking isn't set up yet.")).to_be_visible()
            await page.screenshot(path=str(OUT / "inbox.png"))
            await sideways(page, "inbox")
            print("ok 9: every Inbox row names the car and carries exactly one clock")

            # 10. The public site shows 195 reviews.
            await page.goto(BASE + "/", wait_until="domcontentloaded")
            await expect(page.get_by_text("195 Google Reviews")).to_be_visible()
            print("ok 10: the home page says 195 Google Reviews")
            assert not errors, errors
            print("PASS")
        except Exception:
            print("URL:", page.url)
            try:
                print(await page.locator("body").aria_snapshot())
                await page.screenshot(path=str(OUT / "failure.png"))
            except Exception as e:
                print("no snapshot:", e)
            raise
        finally:
            await b.close()

asyncio.run(main())
