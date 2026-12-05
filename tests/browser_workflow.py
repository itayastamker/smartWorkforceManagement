"""Exercise the local demo as an employee and both reviewers in Chromium."""
import os
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def switch(page, name):
    page.get_by_label("Demo account").select_option(label=name)
    page.get_by_role("button", name="Switch", exact=True).click()
    expect(page.get_by_label("Demo account").locator("option:checked")).to_have_text(name)


def test_workflow(page, url="http://127.0.0.1:3000"):
    page.goto(url)
    expect(page.get_by_role("heading", name="Weekly schedule")).to_be_visible()
    expect(page.get_by_text("Visitor desk", exact=True).first).to_be_visible()
    page.get_by_label("From", exact=True).fill("2090-04-05T09:00")
    page.get_by_label("Until", exact=True).fill("2090-04-05T11:00")
    page.get_by_label("Reason", exact=True).fill("Training course")
    page.get_by_role("button", name="Submit request").click()
    expect(page.get_by_text("Alex Lee · Review", exact=True)).to_be_visible()

    switch(page, "Sam Lane")
    expect(page.get_by_text("Training course")).to_have_count(0)
    switch(page, "Casey Reed")
    page.get_by_label("Decision note").fill("Coverage is available")
    page.get_by_role("button", name="Forward").click()
    expect(page.get_by_text("Alex Lee · Final review", exact=True)).to_be_visible()

    switch(page, "Robin Blake")
    page.get_by_role("button", name="Approve", exact=True).click()
    switch(page, "Alex Lee")
    expect(page.get_by_text("Alex Lee · Approved", exact=True)).to_be_visible()
    page.get_by_text("Decision history", exact=True).click()
    expect(page.get_by_role("listitem").filter(has_text="Robin Blake")).to_contain_text("Approve")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        env = dict(os.environ, DEMO_DB=str(Path(directory) / "demo.sqlite"), PORT="3000")
        server = subprocess.Popen(["node", "src/server.mjs"], env=env, stdout=subprocess.PIPE, text=True)
        try:
            if not server.stdout.readline().startswith("Workforce demo:"):
                raise RuntimeError("Demo server failed to start")
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                try:
                    test_workflow(browser.new_page())
                finally:
                    browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
