"""Browser check (python3 tests/browser/search.py). Search and filter at 390x844
on demo data: one control in the same place on Requests, Quotes, Inbox, Sent and
the customer record; name, phone (last four and full), car and service match and
a record id never does; the real totals do not move while searching; an empty
result says so with a way back; each tab remembers its own search; the Inbox is
longest-wait first; Money's job count names its window. Demo only: no server
action, and the booking endpoint and every Google hit are blocked."""
import asyncio, re
from pathlib import Path
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
OUT = Path("/tmp/browser/search"); OUT.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=20_000)

async def sideways(page, where):
    over = await page.evaluate("Math.max(...[...document.querySelectorAll('*')].map(e => e.scrollWidth - e.clientWidth).filter(n => n > 0).concat([document.documentElement.scrollWidth - innerWidth]))")
    assert over <= 1, f"{where}: sideways scroll {over}"

async def tab(page, name):
    await page.locator(f'[data-owner-tab="{name}"]').click()
    await expect(page.locator(f'[data-owner-tab="{name}"][data-active="true"]')).to_be_visible()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        await ctx.route(re.compile(r"google|doubleclick|gtag"), lambda r: r.abort())
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        boxes = {}
        try:
            # 1. Requests: search narrows the list, the waiting count stays the real total.
            await page.goto(BASE + "/app/demo?screen=requests", wait_until="domcontentloaded")
            await expect(page.locator('[data-owner-tab="Requests"][data-active="true"]')).to_be_visible()
            box = page.get_by_role("searchbox", name="Search Requests")
            await expect(box).to_have_attribute("placeholder", "Name, phone, car or service")
            cards = page.locator("article[data-need]")
            total = await cards.count()
            assert total >= 9, total
            waiting = page.get_by_text(f"{total} waiting", exact=True)
            await expect(waiting).to_be_visible()
            await expect(page.locator("[data-search-result]")).to_have_count(0)
            boxes["Requests"] = await box.bounding_box()
            # Only the loaded app answers a tap: open and close the filters before typing.
            ready = page.get_by_role("button", name="Filter Requests", exact=True)
            await ready.click()
            await expect(page.get_by_role("group", name="Show only")).to_be_visible()
            await ready.click()
            await expect(page.get_by_role("group", name="Show only")).to_have_count(0)
            await box.fill("sofia")
            status = page.locator("[data-search-result]")
            await expect(status).to_contain_text(f"Showing 1 of {total} requests · matching “sofia”")
            await expect(cards).to_have_count(1)
            await expect(cards).to_contain_text("Sofia Lindqvist")
            await expect(waiting).to_be_visible()
            await expect(page).to_have_url(re.compile(r"q=sofia"))
            await sideways(page, "requests search")
            await page.screenshot(path=str(OUT / "requests-search.png"))
            print(f"ok 1: Requests 'sofia' shows 1 of {total}; '{total} waiting' unchanged; search is in the address")

            # 2. Phone (last four, full number in two formats), car, service; never a record id.
            for typed in ["5519", "(555) 010-5519", "5550105519", "telluride"]:
                await box.fill(typed)
                await expect(cards).to_have_count(1)
                await expect(cards).to_contain_text("Sofia Lindqvist")
            service = (await page.locator("article[data-need='demo-7']").count())
            await box.fill("detail")
            await expect(status).to_contain_text(re.compile(rf"Showing \d+ of {total} requests · matching “detail”"))
            await box.fill("demo-7")
            await expect(status).to_have_attribute("data-search-result", "none")
            await expect(status.get_by_role("heading", name="Nothing matches “demo-7”")).to_be_visible()
            await expect(status).to_contain_text("Nothing on this screen has that name, phone number, car or service.")
            await expect(cards).to_have_count(0)
            await expect(page.get_by_text("No requests waiting")).to_have_count(0)
            await expect(waiting).to_be_visible()
            await page.screenshot(path=str(OUT / "requests-none.png"))
            await status.get_by_role("button", name=f"Show all {total} requests").click()
            await expect(cards).to_have_count(total)
            await expect(box).to_have_value("")
            await expect(status).to_have_count(0)
            print("ok 2: last four, full number, car and service all find her; a record id finds nothing and says so; one tap brings everything back")

            # The filter row is folded away until he reaches for search.
            group = page.get_by_role("group", name="Show only")
            await expect(group).to_have_count(0)
            control = page.locator("[data-list-search]")
            closed_h = (await control.bounding_box())["height"]
            closed_top = (await cards.first.bounding_box())["y"]
            # Tapping into the box alone does not open them: the Filter button does.
            await box.click()
            await expect(group).to_have_count(0)
            toggle = page.get_by_role("button", name="Filter Requests", exact=True)
            await toggle.click()
            await expect(group.get_by_role("button", name=re.compile(r"^Missed \d+$"))).to_be_visible()
            open_h = (await control.bounding_box())["height"]
            open_top = (await cards.first.bounding_box())["y"]
            assert closed_h < open_h and closed_h <= 60, (closed_h, open_h)
            await page.screenshot(path=str(OUT / "requests-filters-open.png"))
            tb = await toggle.bounding_box()
            assert tb["height"] >= 48 and tb["x"] + tb["width"] <= 390, tb
            await toggle.click()
            await expect(group).to_have_count(0)
            await page.screenshot(path=str(OUT / "requests-filters-closed.png"))
            print(f"ok 2b: filters folded: control {closed_h:.0f}px closed vs {open_h:.0f}px open; first card starts at {closed_top:.0f}px vs {open_top:.0f}px")
            # 3. Filters use the cards' own words and show real totals.
            chips = page.get_by_role("group", name="Show only")
            soon_total = await page.locator('article[data-need][data-state="soon"]').count()
            await toggle.click()
            await chips.get_by_role("button", name=re.compile(r"^Soon")).click()
            await expect(cards).to_have_count(soon_total)
            await expect(page.locator('article[data-need]:not([data-state="soon"])')).to_have_count(0)
            await expect(status).to_contain_text(f"Showing {soon_total} of {total} requests · only Soon")
            await expect(waiting).to_be_visible()
            await expect(page.get_by_role("heading", name="Missed — still needs a new time")).to_have_count(0)
            await box.fill("zzzz")
            await expect(status.get_by_role("heading", name="Nothing matches “zzzz”")).to_be_visible()
            await box.fill("")
            await page.screenshot(path=str(OUT / "requests-filter.png"))
            await chips.get_by_role("button", name="All", exact=True).click()
            await expect(cards).to_have_count(total)
            await expect(chips).to_be_visible()  # still in his hand until he touches elsewhere
            await expect(page.get_by_role("heading", name="Missed — still needs a new time")).to_be_visible()
            print(f"ok 3: 'Soon' shows {soon_total} of {total} with the total untouched; All restores the list and its Missed section")

            # 4. Each tab keeps its own search for the session, visibly.
            await box.fill("sofia")
            await expect(cards).to_have_count(1)
            await tab(page, "Inbox")
            inbox = page.get_by_role("searchbox", name="Search Inbox")
            await expect(inbox).to_have_value("")
            await expect(page.locator("[data-search-result]")).to_have_count(0)
            boxes["Inbox"] = await inbox.bounding_box()
            await tab(page, "Requests")
            await expect(box).to_have_value("sofia")
            await expect(status).to_contain_text(f"Showing 1 of {total} requests")
            await status.get_by_role("button", name=f"Show all {total} requests").click()
            await expect(cards).to_have_count(total)
            print("ok 4: Requests remembers 'sofia' after a trip to Inbox and still says it is filtered; Inbox opened unfiltered")

            # 5. Inbox: longest wait first, then answered; totals line fixed.
            await tab(page, "Inbox")
            rows = page.locator("main ul > li, ul.space-y-3 > li")
            words = await page.locator("ul.space-y-3 > li").evaluate_all("els => els.map(e => (e.innerText.match(/Waiting [^\\n]+|Answered/) || ['?'])[0])")
            assert "?" not in words, words
            first_answered = next((i for i, w in enumerate(words) if w == "Answered"), len(words))
            assert all(w == "Answered" for w in words[first_answered:]), words
            assert words[0].startswith("Waiting 2d"), words
            n = len(words)
            line = page.get_by_text(f"{n} conversations · {first_answered} waiting for a reply")
            await expect(line).to_be_visible()
            await inbox.fill("sofia")
            await expect(page.locator("ul.space-y-3 > li")).to_have_count(1)
            await expect(page.locator("[data-search-result]")).to_contain_text(f"Showing 1 of {n} conversations · matching “sofia”")
            await expect(line).to_be_visible()
            await inbox.fill("")
            await page.get_by_role("button", name="Filter Inbox", exact=True).click()
            await page.get_by_role("group", name="Show only").get_by_role("button", name=re.compile(r"^Answered")).click()
            await expect(page.locator("ul.space-y-3 > li")).to_have_count(n - first_answered)
            await expect(page.locator("[data-search-result]")).to_contain_text(f"Showing {n - first_answered} of {n} conversations · only Answered")
            await inbox.fill("sofia")
            none = page.locator("[data-search-result]")
            await expect(none).to_contain_text("1 match is outside Answered.")
            await sideways(page, "inbox")
            await page.screenshot(path=str(OUT / "inbox-none.png"))
            await none.get_by_role("button", name="Search outside Answered").click()
            await expect(page.locator("ul.space-y-3 > li")).to_have_count(1)
            await page.locator("[data-search-result]").get_by_role("button", name=f"Show all {n} conversations").click()
            await expect(page.locator("ul.space-y-3 > li")).to_have_count(n)
            print(f"ok 5: Inbox order {words}; totals line fixed; 'Answered' + 'sofia' says 1 match is outside it")

            # 6. Quotes: the action count never moves; history is reachable, only under Sent quotes.
            await tab(page, "Quotes")
            quotes = page.get_by_role("searchbox", name="Search Quotes")
            boxes["Quotes"] = await quotes.bounding_box()
            head = page.get_by_text(re.compile(r"^\d+ items? needs? action"))
            before = (await head.inner_text()).split(" ·")[0]
            assert "all shown below" in await head.inner_text()
            await quotes.fill("telluride")
            result = page.locator("[data-search-result]")
            await expect(result).to_contain_text(re.compile(r"Showing \d+ of \d+ items · matching “telluride”"))
            await expect(head).to_have_text(before)
            await page.screenshot(path=str(OUT / "quotes-search.png"))
            await quotes.fill("E-D")
            await expect(result).to_have_attribute("data-search-result", "none")
            await quotes.fill("")
            await page.get_by_role("button", name="Filter Quotes", exact=True).click()
            await page.get_by_role("group", name="Show only").get_by_role("button", name=re.compile(r"^To chase")).click()
            await expect(page.get_by_role("heading", name="To chase")).to_be_visible()
            await expect(page.get_by_role("heading", name="Needs a quote")).to_have_count(0)
            await expect(page.get_by_role("heading", name="Sent quotes")).to_have_count(0)
            await expect(head).to_have_text(before)
            await sideways(page, "quotes")
            await result.get_by_role("button", name=re.compile(r"^Show all \d+ items$")).click()
            await expect(page.get_by_role("heading", name="Sent quotes")).to_be_visible()
            await expect(head).to_contain_text("all shown below")
            print(f"ok 6: Quotes keeps '{before}' through a search and a filter; a quote number finds nothing")

            # 7. Sent and the customer record: same control, same place and size.
            await page.goto(BASE + "/app/demo?screen=sent", wait_until="domcontentloaded")
            sent = page.get_by_role("searchbox", name="Search Sent to customers")
            await expect(sent).to_be_visible()
            boxes["Sent"] = await sent.bounding_box()
            items = page.get_by_role("list", name="Sent messages").locator("> li")
            sent_total = await items.count()
            await sent.fill("zzzz")
            await expect(page.locator("[data-search-result]")).to_contain_text("Nothing matches “zzzz”")
            await page.locator("[data-search-result]").get_by_role("button", name=f"Show all {sent_total} messages").click()
            await expect(items).to_have_count(sent_total)
            await expect(page.get_by_role("group", name="Show only")).to_have_count(0)
            await page.get_by_role("button", name="Filter Sent to customers", exact=True).click()
            await page.get_by_role("group", name="Show only").get_by_role("button", name=re.compile(r"^To you")).click()
            await expect(page.locator('li[data-sent-kind="nudge"]').first).to_be_visible()
            await expect(page.locator("[data-search-result]")).to_contain_text(re.compile(rf"Showing \d+ of {sent_total} messages · only To you"))
            await sideways(page, "sent")
            await page.goto(BASE + "/app/demo?screen=requests", wait_until="domcontentloaded")
            await page.locator("article[data-need]").filter(has_text="Sofia Lindqvist").get_by_role("button", name=re.compile("Sofia Lindqvist")).first.click()
            cust = page.get_by_role("searchbox", name="Search this customer")
            await expect(cust).to_have_value("")
            boxes["Customer"] = await cust.bounding_box()
            await cust.fill("zzzz")
            await expect(page.locator("[data-search-result]")).to_contain_text("Nothing matches “zzzz”")
            await expect(page.get_by_role("heading", name="Contact")).to_be_visible()
            await sideways(page, "customer")
            await page.screenshot(path=str(OUT / "customer-none.png"))
            shape = {(round(v["x"]), round(v["width"]), round(v["height"])) for v in boxes.values()}
            assert len(shape) == 1 and len(boxes) == 5, boxes
            print(f"ok 7: Sent and the customer record carry the control; all five boxes are the same size and position across: {shape}")

            # 8. Money: the job count names the same window as the figures.
            await page.goto(BASE + "/app/demo?screen=money", wait_until="domcontentloaded")
            booked = page.locator("section").filter(has=page.get_by_role("heading", name="Booked"))
            await expect(booked).to_contain_text(re.compile(r"\d+ jobs?"))
            await expect(booked).to_contain_text("in the diary in the last 7 days")
            await expect(page.get_by_text("loaded yet")).to_have_count(0)
            await booked.screenshot(path=str(OUT / "money-booked.png"))
            print("ok 8: Money's Booked reads:", " | ".join((await booked.inner_text()).split("\n")))

            assert not errors, errors
            print("PASS")
        except Exception:
            print("URL:", page.url)
            print(await page.locator("body").aria_snapshot())
            await page.screenshot(path=str(OUT / "failure.png"))
            raise
        finally:
            await b.close()

asyncio.run(main())
