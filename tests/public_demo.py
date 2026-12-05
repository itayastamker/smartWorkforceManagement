"""Browser tests for the integrated public demo and legacy workflow."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from browser_workflow import test_workflow

URL = "http://127.0.0.1:3000"

def integrated(browser):
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(URL)
    expect(page.locator("html")).to_have_attribute("dir", "rtl")
    expect(page.get_by_role("heading", name="תמונת מצב", exact=True)).to_be_visible()
    expect(page.locator("#role option")).to_have_count(27)
    page.locator('[data-page="people"]').click()
    expect(page.locator(".person")).to_have_count(24)
    page.locator("#role").select_option("1")
    page.locator('[data-page="people"]').click()
    expect(page.locator(".person")).to_have_count(12)
    page.locator('[data-page="tasks"]').click()
    page.locator("#new").click()
    page.locator("#taskName").fill("תיאום הדרכה")
    page.locator("#save").click()
    expect(page.get_by_role("heading", name="תיאום הדרכה", exact=True)).to_be_visible()
    page.locator('[data-page="calendar"]').click()
    expect(page.get_by_text("תיאום הדרכה", exact=True)).to_have_count(7)
    page.locator("#role").select_option("101")
    expect(page.locator('[data-page="people"]')).to_have_count(0)
    page.locator('[data-page="requests"]').click()
    page.locator("#request").click()
    dialog = page.locator("dialog[open]")
    dialog.locator('[name="from"]').fill("2090-04-05T09:00")
    dialog.locator('[name="to"]').fill("2090-04-05T13:00")
    dialog.locator('[name="reason"]').fill("אירוע דמה")
    dialog.locator('button.primary').click()
    expect(page.locator(".request .status")).to_have_text("ממתינה למ״מ")
    page.locator("#role").select_option("2")
    page.locator('[data-page="requests"]').click()
    expect(page.locator(".request")).to_have_count(0)
    page.locator("#role").select_option("1")
    page.locator('[data-page="requests"]').click()
    page.once("dialog", lambda dialog: dialog.accept("נימוק דמה"))
    page.locator('[data-action="essential"]').click()
    expect(page.locator(".request .status")).to_have_text("ממתינה למ״פ")
    page.locator("#role").select_option("0")
    page.locator('[data-page="requests"]').click()
    page.locator('[data-action="approved"]').click()
    expect(page.locator(".request .status")).to_have_text("מאושרת")
    page.locator("#role").select_option("101")
    page.locator('[data-page="requests"]').click()
    expect(page.locator(".request .status")).to_have_text("מאושרת")
    page.locator('[data-page="inbox"]').click()
    expect(page.get_by_text("מאושרת", exact=False).first).to_be_visible()
    page.reload()
    page.locator("#role").select_option("101")
    page.locator('[data-page="requests"]').click()
    expect(page.locator(".request .status")).to_have_text("מאושרת")
    assert not errors, errors
    page.close()
    mobile = browser.new_page(viewport={"width":390,"height":844})
    mobile.goto(URL)
    mobile.locator("#menuToggle").click()
    mobile.locator('[data-page="requests"]').click()
    expect(mobile.locator(".request")).to_have_count(0)
    expect(mobile.locator("#request")).to_be_visible()
    mobile.get_by_role("link", name="English").click()
    expect(mobile.locator("html")).to_have_attribute("dir","ltr")
    mobile.close()

if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 3000), partial(SimpleHTTPRequestHandler, directory="demo")) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                integrated(browser)
                page = browser.new_page()
                page.goto(URL + "/requests.html")
                expect(page.locator("html")).to_have_attribute("dir", "rtl")
                expect(page.get_by_role("heading", name="לוח משמרות שבועי")).to_be_visible()
                page.get_by_role("link", name="English").click()
                test_workflow(page, page.url)
                page.reload()
                expect(page.get_by_text("Alex Lee · Approved", exact=True)).to_be_visible()
                second = browser.new_page()
                second.goto(URL + "/requests.html")
                expect(second.get_by_text("אין בקשות להצגה.")).to_be_visible()
                browser.close()
        finally:
            server.shutdown()
