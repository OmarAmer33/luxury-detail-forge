"""Browser check (python3 tests/browser/attention.py demo|owner|stranger).
demo:     cards say opened / not opened without getting taller, a tap on a card
          control marks it, and the sent record shows a text to the owner.
owner:    signed in as a draft test owner (run `lovable auth-session --json --user <id>`
          first): opening the app is recorded, an item open can be written once and
          never changed, and the texts-to-him record is read-only.
stranger: signed in as someone not on the owner list: reads nothing, writes nothing.
The booking endpoint is blocked, and every server call that would read the CRM
is aborted, so nothing here touches a customer or the CRM."""
import asyncio, json, os, re, sys, urllib.request, urllib.error
from pathlib import Path
from playwright.async_api import async_playwright, expect
BASE = "http://localhost:8080"
SHOTS = Path("/tmp/browser/attention/screenshots"); SHOTS.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=15_000)
MODE = sys.argv[1] if len(sys.argv) > 1 else "demo"
API = os.environ.get("SUPABASE_URL", "http://127.0.0.1:8001")

def rest(token, method, path, body=None, prefer=None):
    req = urllib.request.Request(f"{API}/rest/v1/{path}", method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"apikey": os.environ["SUPABASE_PUBLISHABLE_KEY"], "Authorization": f"Bearer {token}",
                 "Content-Type": "application/json", **({"Prefer": prefer} if prefer else {})})
    try:
        with urllib.request.urlopen(req) as r:
            text = r.read().decode()
            return r.status, (json.loads(text) if text else None)
    except urllib.error.HTTPError as e:
        return e.code, None

async def block(ctx):
    await ctx.route("**/api/public/send-booking-email**", lambda r: r.abort())
    crm = re.compile(r"_serverFn.*(requests|inbox|calendar|quotes|wave)", re.I)
    await ctx.route(crm, lambda r: r.abort())

async def demo(b):
    ctx = await b.new_context(viewport={"width": 390, "height": 844})
    await block(ctx)
    page = await ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/app/demo?screen=today", wait_until="domcontentloaded")
    cards = page.locator("article[data-need]")
    await expect(cards.first).to_be_visible()
    await expect(page.locator('article[data-need="demo-2"]')).to_have_attribute("data-attention", "opened")
    await expect(page.locator('article[data-need="demo-2"]').get_by_text("· opened")).to_be_visible()
    target = page.locator('article[data-need][data-attention="never_opened"]').first
    need = await target.get_attribute("data-need")
    card = page.locator(f'article[data-need="{need}"]')
    await expect(card.get_by_text("· not opened")).to_be_visible()
    # The marker sits on the existing top row: one line, no extra height, no sideways scroll.
    rows = await page.evaluate("""() => [...document.querySelectorAll('article[data-need] > div.grid')].map(d => d.getBoundingClientRect().height)""")
    assert rows and max(rows) <= 34, f"top row wrapped: {rows}"
    wide = await page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert wide <= 0, f"sideways scroll: {wide}px"
    height = await page.evaluate("() => document.querySelector('[data-owner-scroll]')?.scrollHeight ?? document.documentElement.scrollHeight")
    await card.screenshot(path=str(SHOTS / "1_not_opened.png"))
    print(f"ok 1: cards carry opened / not opened on the existing row (tallest row {max(rows):.0f}px); Today is {height}px tall")

    # Scrolling past changes nothing.
    await page.mouse.wheel(0, 3000)
    await expect(card).to_have_attribute("data-attention", "never_opened")
    # Tapping a control on the card is what counts.
    await card.get_by_role("button", name="Confirm appointment").click()
    dialog = page.get_by_role("dialog")
    await expect(dialog).to_be_visible()
    await page.keyboard.press("Escape")
    if await dialog.count():
        await dialog.get_by_role("button", name=re.compile("^(Close|Cancel|Not now|Keep)")).first.click()
    await expect(card).to_have_attribute("data-attention", "opened")
    await expect(card.get_by_text("· opened")).to_be_visible()
    print("ok 2: scrolling past leaves it not opened; tapping into it marks it opened")

    work = page.locator('article[data-work][data-attention="never_opened"]').first
    await expect(work.get_by_text("· not opened")).to_be_visible()
    print("ok 3: messages and quote work carry the same marker")

    await page.goto(BASE + "/app/demo?screen=sent", wait_until="domcontentloaded")
    mine = page.locator('li[data-sent-kind="nudge"]')
    await expect(mine).to_have_count(1)
    await expect(mine.get_by_text("To you, about Priya Castellano")).to_be_visible()
    await expect(mine.get_by_text("and has not been confirmed. Confirm or decline in the shop app.")).to_be_visible()
    await mine.screenshot(path=str(SHOTS / "2_sent_to_you.png"))
    wide = await page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert wide <= 0
    assert not errors, errors
    print("ok 4: the sent record shows a text to him beside the customer ones")

async def token_of(page):
    return await page.evaluate("""() => { for (const k of Object.keys(localStorage)) if (k.endsWith('-auth-token')) { try { return JSON.parse(localStorage.getItem(k)).access_token } catch { } } return null }""")

async def owner(b):
    from lovable_playwright_defaults import signed_in_context
    ctx = await signed_in_context(b)
    await block(ctx)
    page = await ctx.new_page()
    await page.set_viewport_size({"width": 390, "height": 844})
    await page.goto(BASE + "/app/account", wait_until="domcontentloaded")
    await expect(page.get_by_text("rls-owner@example.com")).to_be_visible()
    await expect(page.get_by_role("button", name="Sign out")).to_be_visible()
    tok = await token_of(page)
    assert tok, "no session"
    key = "request:browser-check-1"
    up = "owner_item_opens?on_conflict=owner_id,item_key"
    s, _ = rest(tok, "POST", up, {"item_key": key}, "resolution=ignore-duplicates")
    assert s in (200, 201), s
    s, _ = rest(tok, "POST", up, {"item_key": key}, "resolution=ignore-duplicates")
    assert s in (200, 201), s
    s, rows = rest(tok, "GET", f"owner_item_opens?item_key=eq.{key}&select=item_key,support")
    assert s == 200 and rows == [{"item_key": key, "support": False}], rows
    print("ok 5: an item open is written once (a second tap adds nothing) and is not a support open")
    # Whatever the answer code, the row must be exactly as it was.
    _, before = rest(tok, "GET", f"owner_item_opens?item_key=eq.{key}&select=first_opened_at")
    rest(tok, "PATCH", f"owner_item_opens?item_key=eq.{key}", {"first_opened_at": "2020-01-01T00:00:00Z"})
    rest(tok, "DELETE", f"owner_item_opens?item_key=eq.{key}")
    _, after = rest(tok, "GET", f"owner_item_opens?item_key=eq.{key}&select=first_opened_at")
    assert before and after == before, (before, after)
    s, _ = rest(tok, "POST", "owner_item_opens", {"item_key": "request:fake-support", "support": True})
    assert s in (401, 403), s
    print("ok 6: an open can't be changed, removed, or passed off as someone else's kind")
    s, rows = rest(tok, "GET", "owner_nudges?select=about_name")
    assert s == 200, s
    for path, body in [("owner_nudges", {"item_key": "x", "rule": "message_waiting", "dedupe_key": "x", "about_name": "x", "body": "x"}),
                       ("scheduled_runs", {"gap_minutes": 5})]:
        s, _ = rest(tok, "POST", path, body)
        assert s in (401, 403), (path, s)
    rest(tok, "PATCH", "owner_nudges?id=not.is.null", {"body": "edited"})
    rest(tok, "DELETE", "owner_nudges?id=not.is.null")
    _, still = rest(tok, "GET", "owner_nudges?select=body")
    assert still is not None and len(still) == len(rows) and all(r["body"] != "edited" for r in still), still
    print("ok 7: the record of texts to him and the run log are read-only for an owner")
    await page.goto(BASE + "/app/sent", wait_until="domcontentloaded")
    await expect(page.get_by_role("heading", name="Sent to customers")).to_be_visible()
    if "--expect-nudge" in sys.argv:
        mine = page.locator('li[data-sent-kind="nudge"]')
        await expect(mine.get_by_text("To you, about Browser Check")).to_be_visible()
        await expect(page.locator('li[data-sent-kind="gap"]')).to_contain_text("The app wasn't checking from")
        await page.screenshot(path=str(SHOTS / "3_real_sent.png"))
        print("ok 8: the real sent screen shows a stored text to him and a stored gap")

async def stranger(b):
    from lovable_playwright_defaults import signed_in_context
    ctx = await signed_in_context(b)
    await block(ctx)
    page = await ctx.new_page()
    await page.goto(BASE + "/app/login", wait_until="domcontentloaded")
    await expect(page.locator("body")).to_be_visible()
    tok = await token_of(page)
    assert tok, "no session"
    for t in ["owner_item_opens", "owner_app_opens", "owner_nudges", "scheduled_runs"]:
        s, rows = rest(tok, "GET", f"{t}?select=*")
        assert s == 200 and rows == [], (t, s, rows)
    s, _ = rest(tok, "POST", "owner_item_opens", {"item_key": "request:stranger"})
    assert s in (401, 403), s
    s, _ = rest(tok, "POST", "owner_app_opens", {})
    assert s in (401, 403), s
    print("ok 9: a signed-in person who is not an owner reads nothing and writes nothing")

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        try:
            await {"demo": demo, "owner": owner, "stranger": stranger}[MODE](b)
            print("PASS", MODE)
        finally:
            await b.close()

asyncio.run(main())
