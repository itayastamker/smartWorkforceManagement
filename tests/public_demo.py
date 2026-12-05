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
    page.locator("#themeToggle").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    page.reload()
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    page.locator("#role").select_option("1")
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    page.locator("#role").select_option("0")
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    page.locator('[data-page="people"]').click()
    expect(page.locator(".person")).to_have_count(24)
    page.locator('[data-page="workload"]').click()
    expect(page.get_by_role("heading", name="חלוקת עומסים", exact=True)).to_be_visible()
    expect(page.locator(".workload-row:not(.workload-head)")).to_have_count(24)
    page.locator('[data-page="calendar"]').click()
    page.locator("#toggleAgenda").click()
    expect(page.locator(".agenda-days > section")).to_have_count(7)
    page.locator("#toggleAgenda").click()
    page.locator("#role").select_option("1")
    page.locator('[data-page="people"]').click()
    expect(page.locator(".person")).to_have_count(12)
    page.locator('[data-page="tasks"]').click()
    page.locator("#new").click()
    page.locator("#taskName").fill("תיאום הדרכה")
    page.locator("#save").click()
    expect(page.get_by_role("heading", name="תיאום הדרכה", exact=True)).to_be_visible()
    page.locator('[data-page="calendar"]').click()
    expect(page.locator(".event .assignee").first).to_be_visible()
    page.locator("#toggleTemplates").click()
    expect(page.get_by_text("תיאום הדרכה", exact=True)).to_have_count(7)
    page.locator("#toggleTemplates").click()
    page.locator("#role").select_option("101")
    expect(page.locator('[data-page="people"]')).to_have_count(0)
    expect(page.locator(".event .assignee").first).to_have_text("חייל 01 · א׳")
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
    expect(page.locator(".request-impact summary")).to_be_visible()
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
    page.locator("#role").select_option("0")
    page.locator('[data-page="events"]').click()
    page.locator("#newEvent").click()
    dialog = page.locator("dialog[open]")
    dialog.locator('[name="from"]').fill("2090-04-05T09:00")
    dialog.locator('[name="to"]').fill("2090-04-06T12:00")
    dialog.locator('[name="count"]').fill("2")
    expect(dialog.locator('[name="agenda"]')).to_have_count(0)
    dialog.locator("button.primary").click()
    expect(page.get_by_role("heading", name="סדנה קהילתית")).to_be_visible()
    expect(page.locator(".event-agenda-line")).to_have_count(0)
    page.locator("[data-agenda-add]").click()
    dialog = page.locator("dialog[open]")
    dialog.locator('[name="kind"]').select_option("other")
    dialog.locator('[name="label"]').fill("Welcome")
    dialog.locator('[name="at"]').fill("2090-04-06T10:00")
    dialog.locator("button.primary").click()
    expect(page.get_by_text("Welcome", exact=True)).to_be_visible()
    page.locator("[data-agenda-add]").click()
    dialog = page.locator("dialog[open]")
    dialog.locator('[name="kind"]').select_option("workshop")
    dialog.locator('[name="at"]').fill("2090-04-05T10:00")
    dialog.locator("button.primary").click()
    expect(page.locator(".event-agenda-line").first).to_contain_text("סדנה")
    page.locator("[data-agenda-edit]").first.click()
    dialog = page.locator("dialog[open]")
    dialog.locator('[name="kind"]').select_option("break")
    dialog.locator("button.primary").click()
    expect(page.locator(".event-agenda-line").first).to_contain_text("הפסקה")
    page.once("dialog", lambda dialog: dialog.accept())
    page.locator("[data-agenda-delete]").first.click()
    expect(page.locator(".event-agenda-line")).to_have_count(1)
    page.locator("#role").select_option("2")
    page.locator('[data-page="events"]').click()
    expect(page.locator("[data-pick-event]")).to_have_count(0)
    page.locator("#role").select_option("1")
    page.locator('[data-page="events"]').click()
    page.locator("[data-pick-event]").click()
    dialog = page.locator("dialog[open]")
    expect(dialog.locator('[value="101"]')).to_be_disabled()
    dialog.locator('[value="102"]').check()
    dialog.locator('[value="103"]').check()
    expect(dialog.locator("#pickCount")).to_have_text("2 / 2")
    expect(dialog.locator('[value="104"]')).to_be_disabled()
    dialog.locator('[value="103"]').uncheck()
    expect(dialog.locator('[value="104"]')).to_be_enabled()
    expect(dialog.locator("button.primary")).to_be_disabled()
    dialog.locator('[value="103"]').check()
    dialog.locator("button.primary").click()
    expect(page.get_by_text("אושר", exact=True)).to_be_visible()
    page.locator("[data-edit-buffer]").click()
    dialog = page.locator("dialog[open]")
    dialog.locator('[name="before"]').fill("1")
    dialog.locator('[name="after"]').fill("2")
    dialog.locator("button.primary").click()
    expect(page.locator("dialog[open]")).to_have_count(0)
    expect(page.locator("section.panel .event-buffer")).to_be_visible()
    buffered = page.evaluate("""() => JSON.parse(localStorage.getItem('company.integrated.demo.v3')).events[0]""")
    assert buffered["beforeMinutes"] == 60 and buffered["afterMinutes"] == 120
    assert buffered["from"] == "2090-04-05T09:00" and buffered["to"] == "2090-04-06T12:00"
    assert buffered["changeHistory"][-1]["action"] == "buffer"
    page.locator("#role").select_option("0")
    page.locator('[data-page="events"]').click()
    page.locator("[data-edit-event]").click()
    dialog = page.locator("dialog[open]")
    dialog.locator('[name="to"]').fill("2090-04-06T13:00")
    dialog.locator("button.primary").click()
    revised = page.evaluate("""() => JSON.parse(localStorage.getItem('company.integrated.demo.v3')).events[0]""")
    assert revised["to"] == "2090-04-06T13:00"
    assert revised["people"] == buffered["people"]
    assert revised["changeHistory"][-1]["action"] == "details"
    page.locator("#role").select_option("102")
    page.locator('[data-page="events"]').click()
    expect(page.get_by_text("Welcome", exact=True)).to_be_visible()
    page.locator("#role").select_option("104")
    page.locator('[data-page="events"]').click()
    expect(page.get_by_role("heading", name="סדנה קהילתית")).to_have_count(0)
    # A separate fictional civilian weekly plan checks event conflicts and frozen history.
    scenario = browser.new_page()
    scenario.clock.install(time=__import__("datetime").datetime(2026, 12, 7, 8, 0))
    scenario.goto(URL)
    scenario.evaluate("""() => {
      const k='company.integrated.demo.v3', s=JSON.parse(localStorage.getItem(k));
      s.tasks=[{id:400,unit:1,name:'Community workshop fixture',days:[0,1,2,3,4],start:'09:00',end:'17:00'}];
      s.events=[]; s.requests=[]; s.weekPlans={}; localStorage.setItem(k,JSON.stringify(s));
    }""")
    scenario.reload()
    result = scenario.evaluate("""() => {
      const k='company.integrated.demo.v3',s=JSON.parse(localStorage.getItem(k));
      const plan=s.weekPlans['2026-12-06'].slots;
      const target=plan.find(x=>!x.locked);
      s.events.push({id:123456,unit:1,name:'Community event fixture',status:'confirmed',people:[target.assignee],count:1,from:target.from,to:target.to,agenda:[]});
      localStorage.setItem(k,JSON.stringify(s));
      return {plan,target};
    }""")
    scenario.reload()
    after = scenario.evaluate("""() => JSON.parse(localStorage.getItem('company.integrated.demo.v3')).weekPlans['2026-12-06'].slots""")
    assert len(after) == len(result["plan"])
    for before, updated in zip(result["plan"], after):
        if before.get("locked"):
            assert before == updated
        assert updated["assignee"] is not None
        target = result["target"]
        if not updated.get("locked") and updated["from"] < target["to"] and target["from"] < updated["to"]:
            assert updated["assignee"] != target["assignee"]
    scenario.locator('[data-page="calendar"]').click()
    expect(scenario.locator(".weekly-events").get_by_text("Community event fixture", exact=True)).to_be_visible()
    expect(scenario.locator(".event.shared-event").get_by_text("Community event fixture", exact=True)).to_be_visible()
    scenario.locator("#toggleAgenda").click()
    expect(scenario.locator(".agenda-row.shared-event").get_by_text("Community event fixture", exact=True)).to_be_visible()
    scenario.close()
    # Independent civilian archival fixture: preserve the original snapshot.
    page.evaluate("""() => {
      const k='company.integrated.demo.v3', s=JSON.parse(localStorage.getItem(k));
      s.events.push({id:987654321,name:'Community exhibition archive fixture',unit:1,
        from:'2020-01-01T09:00',to:'2020-01-01T10:00',count:1,people:[102],
        status:'confirmed',agenda:[{id:'fixture',kind:'other',label:'Exhibition',at:'2020-01-01T09:00',time:'09:00'}]});
      localStorage.setItem(k,JSON.stringify(s));
    }""")
    page.reload()
    page.locator("#role").select_option("0")
    page.locator('[data-page="events"]').click()
    fixture = page.locator("section.panel").filter(has=page.get_by_role("heading",name="Community exhibition archive fixture"))
    page.once("dialog", lambda dialog: dialog.accept())
    fixture.locator("[data-archive-event]").click()
    expect(fixture.locator("[data-agenda-add]")).to_have_count(0)
    expect(fixture.locator("[data-agenda-edit]")).to_have_count(0)
    expect(fixture.locator("[data-edit-event]")).to_have_count(0)
    page.locator('[data-page="archive"]').click()
    expect(page.get_by_text("Exhibition", exact=True)).to_be_visible()
    page.locator("[data-correction]").click()
    dialog = page.locator("dialog[open]")
    dialog.locator('[name="correction"]').fill("Civilian archive correction")
    dialog.locator("button.primary").click()
    expect(page.get_by_text("Civilian archive correction", exact=True)).to_be_visible()
    expect(page.get_by_text("Exhibition", exact=True)).to_be_visible()
    page.reload()
    page.locator('[data-page="archive"]').click()
    expect(page.get_by_text("Civilian archive correction", exact=True)).to_be_visible()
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
