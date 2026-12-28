// HTTP tests set the Origin header themselves. These tests let a real browser send it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)('playwright')
const password='synthetic-pilot-pass'
const details=name=>({firstName:name,lastName:'Sample',email:name+'@example.test'})

test('sign-up, invitation, leave approval and notices work through real browser forms',{timeout:120000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'workforce-browser-'))
  const server=spawn(process.execPath,['src/account-server.mjs'],{
    env:{...process.env,ACCOUNT_PORT:'0',ACCOUNT_DB:'',ACCOUNT_PUBLIC_ORIGIN:'',RAILWAY_ENVIRONMENT_ID:'',
      ACCOUNT_PILOT_DIR:directory},stdio:['ignore','pipe','inherit']
  })
  const exited=once(server,'exit')
  let browser
  t.after(async()=>{
    await browser?.close()
    server.kill()
    await exited
    await rm(directory,{recursive:true,force:true})
  })
  const lines=createInterface({input:server.stdout})
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  lines.close()
  const origin=new URL(line.split(' ').at(-1)).origin
  browser=await chromium.launch()

  async function visitor(path,fields){
    const page=await (await browser.newContext()).newPage()
    page.setDefaultTimeout(20000)
    await page.goto(origin+path)
    for(const [name,value] of Object.entries({...fields,password}))await page.fill(`[name=${name}]`,value)
    await page.click('button.primary')
    await page.waitForURL(origin+'/overview')
    return page
  }
  async function invited(firstName){
    await owner.goto(origin+'/people')
    await owner.click('.authority-bar a[href="/invite"]')
    await owner.click('#invite button.primary')
    const code=await owner.inputValue('[data-invite-code]')
    // Refreshing the page keeps the code, once the page has taken an address of its own.
    await owner.waitForURL(origin+'/invite')
    await owner.reload()
    await owner.locator('.invite-code',{hasText:'קוד פעיל לצוות שלם'}).waitFor()
    return visitor('/join',{code,...details(firstName)})
  }
  const owner=await visitor('/register',{teamName:'צוות קבלה',...details('browser-owner')})
  const manager=await invited('browser-manager')
  const employee=await invited('browser-employee')

  await owner.goto(origin+'/people?openTeam=1')
  await owner.click('.lead-control summary')
  const choice=owner.locator('.lead-control option',{hasText:'browser-manager'})
  await owner.locator('.lead-control select').selectOption(await choice.getAttribute('value'))
  await owner.click('.lead-control button.primary')
  await owner.locator('.org-team-head',{hasText:'מנהל · browser-manager'}).waitFor()
  await owner.goto(origin+'/people?openTeam=1')
  await owner.getByRole('button',{name:'האצלת אישור סופי'}).click()
  await owner.locator('.final-say',{hasText:'מואצל למנהל הצוות'}).waitFor()

  await employee.goto(origin+'/requests?new=1')
  await employee.fill('[name=start]','05/04/2090')
  await employee.fill('[name=fromTime]','08:00')
  // The return date is picked from the calendar and its time from the clock.
  const picker=name=>employee.locator('.workspace-picker',{has:employee.locator(`[name=${name}]`)})
  await employee.fill('[name=end]','05/04/2090')
  await picker('end').locator('[data-picker-open]').click()
  await picker('end').locator('[data-day="2090-04-06"]').click()
  assert.equal(await employee.inputValue('[name=end]'),'06/04/2090')
  await picker('toTime').locator('[data-picker-open]').click()
  await picker('toTime').locator('[data-clock="16"]').click()
  await picker('toTime').locator('[data-clock="30"]').click()
  assert.equal(await employee.inputValue('[name=toTime]'),'16:30')
  await employee.fill('[name=reason]','חופשה לדוגמה')
  await employee.locator('form[action="/requests"] button.primary').click()
  await employee.locator('article.request').waitFor()
  assert.match(await employee.locator('article.request').innerText(),/יציאה[\s\S]*08:00[\s\S]*חזרה[\s\S]*16:30/)

  await manager.goto(origin+'/requests')
  await manager.click('button[value=approve]')
  // The approved request leaves the ones that wait, and is kept behind a fold.
  await manager.locator('.request-none').waitFor()
  await manager.locator('.request-past>summary',{hasText:'מאושרות'}).click()
  await manager.locator('article.request .status.approved').waitFor()

  // Opening notifications marks the new items for this visit only.
  await employee.goto(origin+'/overview')
  await employee.locator('nav a[href="/notifications"]').click()
  assert.match(await employee.textContent('main'),/חדשה/)
  // Opening the page already clears the count, and the next visit has nothing new.
  await employee.locator('nav a[href="/notifications"] em').waitFor({state:'detached'})
  assert.equal(await employee.locator('.header-bell em').count(),0)
  assert.equal(await employee.locator('.notice-list a[href="/requests#request-1"]').first().innerText(),'לבקשה')
  await employee.reload()
  await employee.locator('nav a[href="/notifications"] em').waitFor({state:'detached'})
  assert.doesNotMatch(await employee.textContent('main'),/חדשה/)

  // A new notice brings the count back, also on a page that stays open, and counts only what arrived since.
  await employee.goto(origin+'/requests?new=1')
  for(const [name,value] of [['start','08/04/2090'],['fromTime','08:00'],['end','08/04/2090'],['toTime','12:00'],['reason','בדיקה']])
    await employee.fill(`[name=${name}]`,value)
  await employee.locator('form[action="/requests"] button.primary').click()
  await employee.locator('article.request').nth(1).waitFor()
  await manager.goto(origin+'/requests')
  await manager.locator('.reject-request summary').click()
  await manager.click('button[value=reject]')
  await manager.locator('.request-past>summary',{hasText:'נדחו'}).click()
  await manager.locator('article.request .status.rejected').waitFor()
  await employee.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
  await employee.locator('nav a[href="/notifications"] em',{hasText:/^1$/}).waitFor()
  assert.equal(await employee.innerText('.header-bell em'),'1')

  // An approval that leaves a place open shows a warning first, and goes through only after a second confirmation.
  const ahead=days=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem'}).format(Date.now()+days*86400000)
  await owner.goto(origin+'/people?openTeam=1')
  const everyone=await owner.locator('.org-members li',{hasNotText:'מנהל צוות'}).count()
  await owner.goto(origin+'/tasks?new=1')
  const duty=owner.locator('form[action="/tasks"]')
  await duty.locator('[name=mode]').selectOption('daily')
  for(const [name,value] of [['title','כוננות כללית'],['start',ahead(3)],['fromTime','18:00'],['end',ahead(5)],['toTime','20:00'],['headcount',String(everyone)],['shiftHours','2']])
    await duty.locator(`[name=${name}]`).fill(value)
  await duty.locator('button.primary').click()
  await owner.locator('main',{hasText:'כוננות כללית'}).waitFor()
  // With several open requests, each one is checked by itself while the page is open.
  for(const [index,days] of [3,5].entries()){
    await employee.goto(origin+'/requests?new=1')
    for(const [name,value] of [['start',ahead(days)],['fromTime','00:00'],['end',ahead(days)],['toTime','23:59'],['reason','יום יציאה']])
      await employee.fill(`[name=${name}]`,value)
    await employee.locator('form[action="/requests"] button.primary').click()
    await employee.locator('article.request').nth(index+2).waitFor({state:'attached'})
  }
  await manager.goto(origin+'/requests')
  // The rows stay short: each one says whether approving leaves a gap, and the full warning opens with the row.
  const risky=manager.locator('article.request',{has:manager.locator('.leave-effect.has-warning')}).first()
  await risky.locator('.request-effect').waitFor()
  await risky.locator('.request-row').click()
  assert.match(await risky.innerText(),/חסר/)
  assert.equal(await risky.locator('button.primary[value=approve]').count(),0)
  await risky.locator('.risky-approval summary').click()
  await risky.getByRole('button',{name:'כן, לאשר בכל זאת'}).click()
  await manager.locator('.request-past>summary',{hasText:/מאושרות.* · 2$/}).click()
  await manager.locator('article.request .status.approved').nth(1).waitFor()

  // The commander takes one of them back, and sees the shifts that the person has again.
  const approved=manager.locator('article.request',{has:manager.locator('.status.approved')}).filter({hasText:'יום יציאה'})
  await approved.locator('.request-row').click()
  await approved.locator('.cancel-leave summary').click()
  await approved.locator('[name=why]').fill('היציאה נדחתה')
  await approved.locator('.cancel-leave button').click()
  await manager.waitForURL(/done=cancelled/)
  const taken=manager.locator('article.request',{has:manager.locator('[role=status]')})
  assert.match(await taken.innerText(),/היציאה בוטלה והלוח עודכן[^]*כוננות כללית[^]*סיבת הביטול: היציאה נדחתה/)
  await employee.goto(origin+'/notifications')
  assert.match(await employee.textContent('main'),/היציאה שלך .* בוטלה על ידי .* סיבה: היציאה נדחתה/)

  // Taking someone off a shift for an urgent activity needs an explicit approval of the replacement.
  const tomorrow=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem'}).format(Date.now()+86400000)
  await owner.goto(origin+'/events')
  await owner.locator('summary',{hasText:'פעילות חדשה'}).click()
  await owner.fill('form[action="/events"] [name=title]','פעילות דחופה')
  for(const [name,value] of [['start',tomorrow],['fromTime','09:00'],['end',tomorrow],['toTime','10:00']])
    await owner.fill(`form[action="/events"] [name=${name}]`,value)
  const busy=owner.locator('.candidate',{hasText:/חפיפה.*אפשר עם החלפה/}).first()
  const person=(await busy.locator('label').first().innerText()).trim()
  await busy.locator('[name=participant]').check()
  await owner.click('[data-publish]')
  const proposal=owner.locator('#replacements')
  await proposal.waitFor()
  assert.match(await proposal.innerText(),new RegExp(`יוצא מהמשמרת: ${person} · מחליף: `))
  assert.equal(await owner.locator('article.panel',{hasText:'פעילות דחופה'}).count(),0)
  await proposal.locator('button.primary').click()
  await owner.locator('article.panel',{hasText:'פעילות דחופה'}).waitFor()
  await owner.goto(`${origin}/calendar?mode=day&date=${tomorrow}`)
  assert.doesNotMatch(await owner.locator('.workspace-shift-card').first().innerText(),new RegExp(person))

  // A new task asks for the shift length. Automatic length is a choice, with a ceiling per person.
  await owner.goto(origin+'/tasks?new=1')
  const editor=owner.locator('#task-editor')
  assert.equal(await editor.locator('[name=durationMode]').inputValue(),'preferred')
  assert.equal(await editor.locator('[name=ceilingHours]').isVisible(),false)
  await editor.locator('[name=title]').fill('שמירה')
  await editor.locator('[name=mode]').selectOption('daily')
  for(const [name,value] of [['start','05/04/2090'],['fromTime','07:00'],['end','05/04/2090'],['toTime','22:00']])
    await editor.locator(`[name=${name}]`).fill(value)
  await editor.locator('button.primary').click()
  assert.equal(await editor.locator('[name=shiftHours]').evaluate(input=>input.validity.valueMissing),true)
  await editor.locator('[name=durationMode]').selectOption('automatic')
  assert.equal(await editor.locator('[name=shiftHours]').isVisible(),false)
  const ceiling=editor.locator('[name=ceilingHours]')
  assert.equal(await ceiling.inputValue(),'4')
  await ceiling.fill('')
  await editor.locator('button.primary').click()
  assert.equal(await ceiling.evaluate(input=>input.validity.valueMissing),true)
  await ceiling.fill('4')
  await editor.locator('button.primary').click()
  await owner.waitForURL(/\/calendar/)
  assert.equal(await owner.locator('.workspace-shift-card').count(),4)
  await owner.goto(origin+'/tasks')
  await owner.locator('.task-card',{hasText:/שמירה[^]*עד 4 שעות לאדם/}).waitFor()

  // A standby task can take its people straight from another task, and then changes shifts together with it.
  await owner.goto(origin+'/tasks?new=1')
  assert.equal(await editor.locator('[name=follows]').isVisible(),false)
  await editor.locator('[name=standby]').check()
  await editor.locator('[name=follows]').selectOption({label:'שמירה'})
  await editor.locator('[name=sleep]').check()
  assert.equal(await editor.locator('[name=durationMode]').isVisible(),false)
  await editor.locator('[name=title]').fill('כוננות ערב')
  await editor.locator('[name=mode]').selectOption('daily')
  for(const [name,value] of [['start','05/04/2090'],['fromTime','10:45'],['end','05/04/2090'],['toTime','22:00']])
    await editor.locator(`[name=${name}]`).fill(value)
  await editor.locator('button.primary').click()
  await owner.waitForURL(/\/calendar/)
  await owner.goto(origin+'/tasks')
  const standbyTask=owner.locator('.task-card',{hasText:'עוברים אליה ישר מ״שמירה״'})
  await standbyTask.locator('a.btn').click()
  assert.equal(await editor.locator('[name=standby]').isChecked(),true)
  assert.equal(await editor.locator('[name=sleep]').isChecked(),true)
  assert.equal(await editor.locator('[name=follows] option:checked').innerText(),'שמירה')
  // The workload counts standby with sleep in the total and shows it in its own color.
  await owner.goto(origin+'/workload?mode=day&date=2090-04-05')
  assert.equal(await owner.locator('.workload-legend .sleep').innerText(),'כוננות עם שינה')
  assert.ok(await owner.locator('.workload-team .wl-person .sleep:not([style="width:0%"])').count()>0)

  // The owner removes a person, who is signed out at once, and then hands over the role.
  await owner.goto(origin+'/people?openTeam=1')
  await owner.locator('.org-person-actions summary',{hasText:'browser-employee'}).first().click()
  await owner.locator('.org-person-actions[open]',{hasText:'browser-employee'}).getByRole('link',{name:'הסרה מהארגון'}).click()
  await owner.getByRole('button',{name:'אישור הסרה'}).click()
  await owner.waitForURL(origin+'/people')
  await employee.goto(origin+'/calendar')
  assert.equal(employee.url(),origin+'/login')
  await owner.locator('#owners > summary').click()
  await owner.locator('#owners select').selectOption({label:'browser-manager Sample · צוות קבלה'})
  await owner.check('#owners [name=transfer]')
  await owner.locator('#owners button.primary').click()
  await owner.waitForURL(origin+'/overview')
  await manager.goto(origin+'/people')
  await manager.locator('#owners').waitFor()
})
