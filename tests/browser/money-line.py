"""Browser check (python3 tests/browser/money-line.py demo|owner).
Money must not total bookkeeping states, must say where it starts counting, and
must fit a 390px phone. owner: run `lovable auth-session --json --create-test-user`
first and allow-list that address. Only the Wave read is let through (read-only);
appointment, message and calendar reads are aborted, and the booking endpoint is blocked."""
import asyncio, re, subprocess, sys
from pathlib import Path
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
OUT = Path("/tmp/browser/money"); OUT.mkdir(parents=True, exist_ok=True)
MODE = sys.argv[1] if len(sys.argv) > 1 else "demo"
expect.set_options(timeout=30_000)
GONE = ["not invoiced", "Invoice these next", "Expired", "Where your money is", "Lapsed"]

def seen_at():
    return subprocess.run(["psql", "-Atc", "select p.welcome_seen_at from owner_preferences p join auth.users u on u.id=p.owner_id where u.email like 'agent-test+1b365e93%'"], capture_output=True, text=True).stdout.strip()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        if MODE == "owner":
            from lovable_playwright_defaults import signed_in_context
            ctx = await signed_in_context(b, viewport={"width": 390, "height": 844})
        else:
            ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
        if MODE == "owner":
            await ctx.route(re.compile(r"_serverFn.*(requests|inbox|calendar)", re.I), lambda r: r.abort())
        google = []
        ctx.on("request", lambda r: google.append(r.url) if re.search(r"googletagmanager|google-analytics|doubleclick|google\.com/(rmkt|pagead)", r.url) else None)
        page = await ctx.new_page()
        page.on("pageerror", lambda e: print("PAGEERROR:", e))
        try:
            await page.goto(BASE + ("/app/money" if MODE == "owner" else "/app/demo?screen=money"), wait_until="domcontentloaded")
            if MODE == "owner":
                # A new owner meets the first-run screen; the tap is what starts the count.
                await page.get_by_role("button", name="Show me").click()
            await expect(page.get_by_role("heading", name="Money", exact=True)).to_be_visible()
            await expect(page.get_by_role("heading", name="Collected")).to_be_visible()
            main_el = page.locator("main").first
            text = await main_el.inner_text()
            for g in GONE:
                assert g not in text, g
            assert "Since you started using this app:" in text
            assert "Quotes still out" in text and "This is not money owed to you." in text
            assert "Nothing from before you started using this app is counted here." in text
            for name in ["Show quotes: Open quotes", "Show quotes: Gone quiet — chase"]:
                await expect(page.get_by_role("button", name=name, exact=True)).to_be_visible()
            await expect(page.get_by_role("button", name=re.compile("Show quotes: (Accepted|Expired)"))).to_have_count(0)
            sideways = await page.evaluate("document.documentElement.scrollWidth - innerWidth")
            assert sideways <= 0, sideways
            print(f"--- {MODE} Money at 390x844 (sideways {sideways}px) ---")
            print(text)
            await page.screenshot(path=str(OUT / f"{MODE}-top.png"))
            if MODE == "owner":
                first = seen_at()
                assert first, "start day not recorded"
                await page.goto(BASE + "/app/welcome", wait_until="domcontentloaded")
                await page.get_by_role("button", name="Show me").click()
                await expect(page.get_by_role("button", name="Show me")).to_have_count(0)
                assert seen_at() == first, (first, seen_at())
                print("start day unchanged by a second Show me:", first)
            assert not google, google
            print("PASS", MODE)
        except Exception:
            print("FAILED at", page.url)
            print(await page.locator("body").aria_snapshot())
            await page.screenshot(path=str(OUT / "failure.png"))
            raise
        await b.close()
asyncio.run(main())
