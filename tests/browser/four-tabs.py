"""Browser check (python3 tests/browser/four-tabs.py). The four tabs on demo data
at 390 and 430 wide: Today, Waiting, Money, Ask and nothing else; the count on
the Waiting tab is the three group counts added up, shows on every screen and is
the number on Today's bottom line; a row is one line, opens in place without
moving, and nothing reaches past the screen edge; touch targets are 44px or
more; each tab keeps its own scroll position; the account link and the demo
banner still work. Demo only: no server action; the booking endpoint and every
Google hit are blocked."""
import asyncio, re, sys
from pathlib import Path
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
OUT = Path("/tmp/browser/four-tabs"); OUT.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=20_000)

EDGE = """() => {
  const w = innerWidth;
  const bad = [...document.querySelectorAll('[data-owner-scroll] *, nav *, header *')]
    .map(e => [e, e.getBoundingClientRect()])
    .filter(([e, r]) => r.width > 0 && !e.parentElement.closest('.truncate') && (r.right > w + 1 || r.left < -1))
    .map(([e]) => e.tagName + '.' + String(e.className).slice(0, 60));
  const scroller = document.querySelector('[data-owner-scroll]');
  return { bad: bad.slice(0, 5), page: document.documentElement.scrollWidth - w,
           inner: scroller.scrollWidth - scroller.clientWidth };
}"""
SMALL = """() => [...document.querySelectorAll('[data-owner-scroll] button, [data-owner-scroll] a, nav button, header button')]
  .map(e => [e, e.getBoundingClientRect()])
  .filter(([e, r]) => r.width > 0 && r.height > 0 && r.height < 44)
  .map(([e, r]) => (e.innerText || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 40) + ' ' + Math.round(r.height))"""

async def edge(page, where):
    r = await page.evaluate(EDGE)
    assert r["page"] <= 1 and r["inner"] <= 1 and not r["bad"], f"{where}: reaches past the edge {r}"

async def targets(page, where):
    small = await page.evaluate(SMALL)
    assert not small, f"{where}: targets under 44px: {small}"

async def tab(page, name):
    await page.locator(f'[data-owner-tab="{name}"]').click()
    await expect(page.locator(f'[data-owner-tab="{name}"][data-active="true"]')).to_be_visible()

async def run(p, width):
    b = await p.chromium.launch(headless=True)
    ctx = await b.new_context(viewport={"width": width, "height": 844})
    await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
    await ctx.route(re.compile(r"google|doubleclick|gtag"), lambda r: r.abort())
    page = await ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        await page.goto(BASE + "/app/demo?screen=today", wait_until="domcontentloaded")
        tabs = page.locator("[data-owner-tab]")
        await expect(tabs).to_have_count(4)
        assert await tabs.evaluate_all("els => els.map(e => e.dataset.ownerTab)") == ["Today", "Waiting", "Money", "Ask"]
        badge = page.locator("[data-waiting-badge]")
        await expect(badge).to_be_visible()
        total = int(await badge.get_attribute("data-waiting-badge"))
        print(f"[{width}] ok 1: four tabs; the Waiting tab reads {total}")

        # Today: the headline is the day's shape; the line under it and the bottom line name the badge
        # number. Rows lead with the car (or the person), the time alone on the right, and open in place.
        await expect(page.locator("[data-headline]")).to_have_text(re.compile(r"^(No jobs|\d+ jobs?)today\.$"))
        await expect(page.locator("[data-today-waiting]")).to_have_text(f"{total} waiting on you")
        line = page.locator("[data-waiting-line]")
        await expect(line).to_contain_text(f"{total} waiting on you")
        job = page.locator('[data-row^="job:"]').first
        await expect(job.locator("[data-row-lead]")).to_have_text(re.compile(r"^\d{1,2}:\d\d [AP]M$"))
        await edge(page, "today closed"); await targets(page, "today closed")
        await page.screenshot(path=str(OUT / f"today-{width}.png"))
        # Today repeats nothing that is on Waiting: no rows for it, only the number and the way across.
        await expect(page.locator('[data-row^="need:"], article[data-work], article[data-need]')).to_have_count(0)
        await expect(page.get_by_role("heading", name="Needs you", exact=True)).to_have_count(0)
        row = job
        before = await row.bounding_box()
        await row.get_by_role("button").first.click()
        await expect(row.locator("[data-row-detail]")).to_be_visible()
        after = await row.bounding_box()
        assert abs(after["y"] - before["y"]) < 1, ("row moved", before, after)
        await edge(page, "today open"); await targets(page, "today open")
        await expect(badge).to_have_attribute("data-waiting-badge", str(total))
        print(f"[{width}] ok 2: Today leads with the time, opens in place, bottom line says {total}")

        # The bottom line goes straight to Waiting.
        await line.get_by_role("button").click()
        await expect(page.locator('[data-owner-tab="Waiting"][data-active="true"]')).to_be_visible()
        await expect(page.locator("[data-owner-location]")).to_have_text("Waiting")
        counts = {}
        for g in ["confirm", "price", "reply"]:
            counts[g] = int(await page.locator(f'[data-waiting-count="{g}"]').inner_text())
            await expect(page.locator(f'[data-waiting="{g}"]')).to_have_count(counts[g])
        assert sum(counts.values()) == total, (counts, total)
        heads = await page.locator("h2").evaluate_all("els => els.map(e => e.childNodes[0].textContent.trim())")
        assert heads[:4] == ["Confirm a booking", "Price a job", "Reply", "Missed — close these out"], heads
        # The missed list is on the screen and outside the number.
        missed = int(await page.locator("[data-missed-count]").inner_text())
        await expect(page.locator('[data-waiting="missed"]')).to_have_count(missed)
        assert missed >= 1, missed
        await expect(page.locator("[data-missed-line]")).to_contain_text(f"{missed} missed to close out")
        await expect(page.locator("[data-waiting-total]")).to_have_text(f"{total} waiting on you")
        print(f"[{width}] ok 3: Waiting groups {counts} add up to the badge {total}")

        # Every row is one line of the same height; oldest wait first in each group.
        heights = await page.locator("[data-row] > button").evaluate_all("els => [...new Set(els.map(e => Math.round(e.getBoundingClientRect().height)))]")
        assert heights == [56], heights
        # Every row shows that it opens: an arrow after the figure, inside the screen, on both lines' one row.
        arrows = await page.locator("[data-row] > button").evaluate_all("""els => els.map(b => { const a = b.querySelector('[data-row-arrow]'), l = b.querySelector('[data-row-lead]');
            if (!a) return 'none'; const r = a.getBoundingClientRect();
            return r.width >= 16 && r.left >= l.getBoundingClientRect().right && r.right <= innerWidth && getComputedStyle(a).rotate === 'none' ? 'ok' : 'bad'; })""")
        assert arrows and set(arrows) == {"ok"}, arrows
        await edge(page, "waiting closed"); await targets(page, "waiting closed")
        await page.screenshot(path=str(OUT / f"waiting-{width}.png"))
        unit = {"now": 0, "new": 0, "m": 1, "h": 60, "d": 1440}
        # Bookings to confirm go by the time asked for: gone by, then soon, then further off.
        chips = await page.locator('[data-waiting="confirm"] [data-row-chip]').all_inner_texts()
        rank = [0 if c == "Missed" else 1 if c == "Soon" else 2 for c in chips if c != "Clash"]
        assert rank == sorted(rank), chips
        lead0 = await page.locator('[data-waiting="confirm"] [data-row-lead]').first.inner_text()
        assert re.search(r"\d{1,2}:\d\d", lead0), lead0
        for g in ["price", "reply", "missed"]:
            leads = await page.locator(f'[data-waiting="{g}"] [data-row-lead]').all_inner_texts()
            mins = [0 if t in unit else int(t[:-1]) * unit[t[-1]] for t in leads]
            assert mins == sorted(mins, reverse=True), (g, leads)
        # Open one of each kind: the row stays put and the actions are underneath.
        for g, words in [("confirm", "appointment"), ("price", "Build a quote for"), ("reply", "Review exact text"), ("missed", "Decline request")]:
            r = page.locator(f'[data-waiting="{g}"]').first
            await r.scroll_into_view_if_needed()
            y0 = (await r.bounding_box())["y"]
            await r.locator("> button").click()
            await expect(r.locator("[data-row-detail]")).to_be_visible()
            y1 = (await r.bounding_box())["y"]
            assert abs(y1 - y0) < 1, (g, y0, y1)
            await expect(r.get_by_role("button", name=re.compile(words)).first).to_be_visible()
        await expect(page.locator('[data-waiting="confirm"]').first).to_contain_text(re.compile(r"gets a text and an email|They still get an email"))
        await edge(page, "waiting open"); await targets(page, "waiting open")
        await page.locator('[data-waiting="confirm"]').first.screenshot(path=str(OUT / f"waiting-open-{width}.png"))
        await expect(badge).to_be_visible()
        print(f"[{width}] ok 4: rows are one 56px line, oldest first, open in place with their actions")

        # Scroll memory per tab.
        scroller = page.locator("[data-owner-scroll]")
        await scroller.evaluate("e => { e.scrollTop = 300; e.dispatchEvent(new Event('scroll')); }")
        await tab(page, "Money")
        # The collected figure is the headline; with no figure it is the one word "Money".
        await expect(page.locator("[data-headline]")).to_have_text(re.compile(r"^(\$[\d,]+\.\d\dcollected\.|Money)$"))
        await expect(badge).to_have_attribute("data-waiting-badge", str(total))
        mrow = page.locator("[data-quote-section]").first
        await expect(mrow.locator("[data-row-lead]")).to_have_text(re.compile(r"^\$[\d,]+\.\d\d$"))
        await edge(page, "money closed"); await targets(page, "money closed")
        await mrow.scroll_into_view_if_needed()
        y0 = (await mrow.bounding_box())["y"]
        await mrow.locator("> button").click()
        await expect(mrow.locator("[data-row-detail]")).to_be_visible()
        assert abs((await mrow.bounding_box())["y"] - y0) < 1
        await edge(page, "money open"); await targets(page, "money open")
        await mrow.screenshot(path=str(OUT / f"money-row-{width}.png"))
        await tab(page, "Waiting")
        await page.wait_for_function("document.querySelector('[data-owner-scroll]').scrollTop === 300")
        print(f"[{width}] ok 5: Money leads with the amount; Waiting came back to where it was")

        # Ask in the demo, the account link, the demo banner.
        await tab(page, "Ask")
        await expect(page.get_by_role("heading", name="Ask", exact=True)).to_be_visible()
        await expect(page.get_by_text("isn't part of this demo")).to_be_visible()
        await expect(page.locator("[data-owner-scroll] textarea, [data-owner-scroll] input")).to_have_count(0)
        await expect(badge).to_have_attribute("data-waiting-badge", str(total))
        await expect(page.get_by_text("Demo data — not real customers")).to_be_visible()
        await page.get_by_role("button", name="Account and settings").click()
        await expect(page.locator("[data-owner-location]")).to_have_text("Account")
        await expect(badge).to_be_visible()
        await edge(page, "account")
        print(f"[{width}] ok 6: Ask says it is not in the demo; account link and banner work; badge on every screen")

        # Zero is visible without tapping.
        await page.goto(BASE + "/app/demo?screen=today&day=empty", wait_until="domcontentloaded")
        await expect(page.locator('[data-waiting-badge="0"]')).to_be_visible()
        await expect(page.locator("[data-waiting-line]")).to_contain_text("Nothing waiting on you")
        await expect(page.locator("[data-today-waiting]")).to_have_text("Nothing waiting on you")
        await expect(page.locator("[data-headline]")).to_have_text("No jobstoday.")
        await page.locator("nav").screenshot(path=str(OUT / f"nav-clear-{width}.png"))
        print(f"[{width}] ok 7: with nothing waiting the tab reads 0")

        # Offline: the banner, and actions off.
        await page.goto(BASE + "/app/demo?screen=today", wait_until="domcontentloaded")
        await tab(page, "Waiting")
        await expect(page.locator('[data-waiting="confirm"]').first).to_be_visible()
        await ctx.set_offline(True)
        r = page.locator('[data-waiting="confirm"]').first
        await r.locator("> button").click()
        await expect(r.get_by_role("button", name=re.compile("appointment")).first).to_be_disabled()
        await ctx.set_offline(False)
        print(f"[{width}] ok 8: offline switches the actions off (the demo strip keeps its demo wording)")
        assert not errors, errors
    except Exception:
        print("URL:", page.url)
        print(await page.locator("body").aria_snapshot())
        await page.screenshot(path=str(OUT / f"failure-{width}.png"))
        raise
    finally:
        await b.close()

async def main():
    async with async_playwright() as p:
        for width in (390, 430):
            await run(p, width)
    print("all ok")

asyncio.run(main())
