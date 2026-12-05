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
                test_workflow(page)
                page.reload()
                expect(page.get_by_text("Alex Lee · Approved", exact=True)).to_be_visible()
                second = browser.new_page()
                second.goto("http://127.0.0.1:3000")
                expect(second.get_by_text("No requests to display.")).to_be_visible()
                browser.close()
        finally:
            server.shutdown()
