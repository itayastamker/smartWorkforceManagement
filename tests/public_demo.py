"""Check the browser-only public build and isolation between two visitors."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from browser_workflow import test_workflow

if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 3000), partial(SimpleHTTPRequestHandler, directory="demo")) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                page = browser.new_page()
                page.goto('http://127.0.0.1:3000')
                expect(page.get_by_role('heading', name='לוח שבועי')).to_be_visible()
                page.get_by_label('תצוגת הדגמה').select_option('1')
                page.get_by_role('button', name='+ משימה שבועית').click()
                page.get_by_label('שם המשימה המנהלתית').fill('תיאום הדרכה')
                page.get_by_role('button', name='הוספה ללוח').click()
                expect(page.get_by_text('תיאום הדרכה', exact=True)).to_have_count(7)
                page.get_by_role('link', name='דמו קודם · בקשות היעדרות').click()
                expect(page.locator('html')).to_have_attribute('dir', 'rtl')
                expect(page.get_by_role('heading', name='לוח משמרות שבועי')).to_be_visible()
                page.get_by_role('link', name='English').click()
                test_workflow(page, page.url)
                page.reload()
                expect(page.get_by_text("Alex Lee · Approved", exact=True)).to_be_visible()
                second = browser.new_page()
                second.goto("http://127.0.0.1:3000/requests.html")
                expect(second.get_by_text("אין בקשות להצגה.")).to_be_visible()
                browser.close()
        finally:
            server.shutdown()
