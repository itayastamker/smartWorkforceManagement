// What the home page says about today, and the notes of who is away in the calendar.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { openAccountDatabase } from '../../src/account-db.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')

test('the home page counts who is away today and a dot in the calendar tells who, when and why',{timeout:120000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'workforce-large-')),database=join(directory,'test.sqlite')
  const server=spawn(process.execPath,['src/account-server.mjs'],{env:{...process.env,ACCOUNT_DB:database,ACCOUNT_PORT:'0'},stdio:['ignore','pipe','inherit']})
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
  const page=await (await browser.newContext({viewport:{width:1280,height:630}})).newPage()
  page.setDefaultTimeout(20000)
  const problems=[]
  page.on('console',message=>{if(message.type()==='error')problems.push(message.text())})
  page.on('pageerror',error=>problems.push(error.message))
  await page.goto(origin+'/register')
  for(const [name,value] of Object.entries({firstName:'Owner',lastName:'Synthetic',email:'owner@example.test',password:'synthetic-test-password'}))await page.fill(`[name=${name}]`,value)
  await page.click('button.primary')
  await page.waitForURL(origin+'/overview')

  const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}),day=n=>parts.format(Date.now()+n*86400000)
  const db=openAccountDatabase(database)
  try{
    db.exec("INSERT INTO workspace_owner SELECT 1,id FROM accounts;INSERT INTO account_teams VALUES (1,'צוות עם שם ארוך במיוחד'),(2,'צוות בלי משימות')")
    const row=db.prepare('SELECT * FROM accounts').get(),columns=Object.keys(row)
    const leave=db.prepare('INSERT INTO account_requests(id,account_id,team_id,start_date,end_date,reason,status) VALUES (?,?,1,?,?,?,?)')
    const times=db.prepare('INSERT INTO account_request_times VALUES (?,?,?,?,?)')
    for(let index=1;index<=8;index++){
      const id='W-'+String(index).padStart(16,'0')
      db.prepare(`INSERT INTO accounts(${columns}) VALUES (${columns.map(()=>'?')})`).run(...columns.map(key=>({...row,id,first_name:'חייל '+index,last_name:'אברהם־רוזנפלד',email:id+'@example.test'})[key]))
      db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
      if(index>4)continue
      // One is away today. The others still wait for an answer, for next week.
      const [from,to]=index===1?[day(-1),day(1)]:[day(7),day(8)]
      leave.run(index,id,from,to,'סיבה לדוגמה '+index,index===1?'approved':'final')
      times.run(index,from+'T08:00',to+'T16:00',from+'T08:00',to+'T16:00')
      db.prepare("INSERT INTO account_request_history(request_id,actor_id,action) VALUES (?,?,'final')").run(index,id)
    }
    // The team of this one has no shifts.
    db.prepare(`INSERT INTO accounts(${columns}) VALUES (${columns.map(()=>'?')})`).run(...columns.map(key=>({...row,id:'W-apart',first_name:'נועה',last_name:'דגן',email:'apart@example.test'})[key]))
    db.prepare("INSERT INTO account_memberships VALUES ('W-apart',2,'employee')").run()
    db.prepare("INSERT INTO account_requests(id,account_id,team_id,start_date,end_date,reason,status) VALUES (20,'W-apart',2,?,?,'x','approved')").run(day(0),day(2))
    times.run(20,day(0)+'T00:00',day(2)+'T16:00',day(0)+'T00:00',day(2)+'T16:00')
  }finally{db.close()}

  await page.goto(origin+'/tasks')
  const status=await page.evaluate(async fields=>(await fetch('/tasks',{method:'POST',body:new URLSearchParams(fields)})).status,
    {title:'שער',team:1,mode:'continuous',start:day(0),end:day(1),fromTime:'00:00',toTime:'23:59',headcount:1,durationMode:'preferred',shiftHours:4})
  assert.equal(status,200)

  await page.goto(origin+'/overview')
  const today=new Intl.DateTimeFormat('he-IL',{dateStyle:'full',timeZone:'UTC'}).format(new Date(day(0)+'T12:00Z'))
  assert.ok((await page.locator('.today-line').innerText()).includes(today))
  assert.equal(await page.locator('.stat',{hasText:'נעדרים היום'}).locator('strong').innerText(),'2')
  assert.equal(await page.locator('.stat',{hasText:'זמינים כל היום'}).locator('strong').innerText(),'7')

  await page.goto(origin+'/calendar?mode=day')
  const note=page.locator('.away-note:popover-open'),dot=page.locator('.away-dot').first()
  await dot.hover()
  await note.waitFor()
  assert.match(await note.innerText(),/חייל 1 אברהם־רוזנפלד[\s\S]*יציאה[\s\S]*08:00[\s\S]*חזרה[\s\S]*16:00[\s\S]*סיבה לדוגמה 1/)
  await page.mouse.move(2,2)
  await note.waitFor({state:'hidden'})
  assert.match(await page.locator('.line-title .away-chip').innerText(),/נועה דגן בהיעדרות/)
  assert.equal(await page.locator('.line-extra',{hasText:'היעדרויות'}).count(),0)
  // A tap keeps the note open until the next one.
  await dot.click()
  await note.waitFor()
  await page.mouse.move(2,2)
  await page.locator('h1').click()
  await note.waitFor({state:'hidden'})

  // The week table marks the same shifts as the days below it, with the same notes.
  await page.goto(origin+'/calendar')
  const blocks=page.locator('.week-bars [data-away]')
  assert.ok(await blocks.count()>0)
  assert.equal(await blocks.count(),await page.locator('.away-dot').count())
  await blocks.first().hover()
  await note.waitFor()
  assert.match(await note.innerText(),/סיבה לדוגמה 1/)
  await page.mouse.move(2,2)
  await note.waitFor({state:'hidden'})

  // A shift of one hour is too short for names, so it says how many people are in it.
  await page.evaluate(async fields=>{await fetch('/tasks',{method:'POST',body:new URLSearchParams(fields)})},
    {title:'קצרה',team:1,mode:'daily',start:day(1),end:day(1),fromTime:'10:00',toTime:'11:00',headcount:2,durationMode:'automatic'})
  await page.goto(origin+'/calendar?mode=day&date='+day(1))
  const brief=page.locator('.line-row',{hasText:'קצרה'}).locator('.workspace-shift-link')
  assert.equal(await brief.locator('.line-few').isVisible(),true)
  assert.equal(await brief.locator('.line-few').innerText(),'2')
  assert.match(await brief.getAttribute('title'),/אברהם־רוזנפלד/)

  // Nothing in a request may run past its card, in a window of a laptop and on a phone.
  // 1508 and 1257 are a full screen that Windows enlarges to 125% and 150%. The last size has large text as well.
  for(const [width,text] of [[1508],[1280],[1257],[1024],[390],[1257,'22px']]){
    await page.setViewportSize({width,height:630})
    await page.goto(origin+'/requests')
    if(text)await page.evaluate(size=>{document.documentElement.style.fontSize=size},text)
    assert.equal(await page.locator('.request-row').count()>=3,true)
    const cut=await page.evaluate(()=>[...document.querySelectorAll('.request-row')].flatMap(row=>{
      const card=row.closest('.request-list>li').getBoundingClientRect()
      return [...row.querySelectorAll('*')].filter(part=>{const box=part.getBoundingClientRect();return box.width&&(box.left<card.left||box.right>card.right)}).map(part=>part.className)
    }))
    assert.deepEqual(cut,[],`cut at ${width}px`)
  }

  // A team opens where it stands: the page does not move and the teams keep their order.
  await page.setViewportSize({width:1508,height:700})
  await page.goto(origin+'/people')
  const heads=page.locator('.org-team-head'),order=await heads.locator('strong').allInnerTexts()
  const place=()=>heads.nth(1).evaluate(head=>[window.scrollY,Math.round(head.getBoundingClientRect().top),Math.round(head.getBoundingClientRect().left)])
  const before=await place()
  await heads.nth(1).click()
  await page.locator('.org-team.is-open').waitFor()
  assert.deepEqual(await place(),before)
  assert.deepEqual(await heads.locator('strong').allInnerTexts(),order)

  // From the second letter the search offers people, with their team, and the keyboard opens one of them.
  const search=page.locator('.people-search input'),offers=page.locator('.people-search [role=option]')
  const asked=[]
  page.on('request',request=>{if(request.url().includes('/people/find'))asked.push(request.url())})
  await search.pressSequentially('ח')
  await page.waitForTimeout(300)
  assert.equal(await offers.count(),0)
  assert.deepEqual(asked,[])
  await search.pressSequentially('ייל 3')
  await offers.first().waitFor()
  assert.match(await offers.first().innerText(),/חייל 3 אברהם־רוזנפלד\s+צוות עם שם ארוך במיוחד/)
  await search.press('ArrowDown')
  await search.press('Enter')
  await page.waitForURL(/\/profile\?id=W-0000000000000003$/)
  // The workload search keeps the dates and opens the team of the person.
  await page.goto(origin+'/workload?mode=daily')
  const loads=page.locator('.wl-search input[type=search]')
  await loads.fill('נועה')
  await page.locator('.wl-search [role=option]').click()
  await page.waitForURL(/mode=daily&open=2&member=/)
  assert.match(await page.locator('.wl-table tbody').first().innerText(),/נועה דגן/)

  // The assistant is connected one step at a time, and the settings fold away once it has asked something.
  await page.goto(origin+'/assistant')
  const current=page.locator('.assistant-steps [aria-current]')
  assert.match(await current.innerText(),/התקנה/)
  await page.getByRole('link',{name:'התקנתי, אפשר להמשיך'}).click()
  await page.getByRole('button',{name:'יצירת מפתח'}).click()
  await page.getByRole('button',{name:'העתקת המפתח'}).waitFor()
  const key=await page.locator('[data-invite-code]').inputValue()
  await page.getByRole('link',{name:'הדבקתי, אפשר להמשיך'}).click()
  assert.match(await current.innerText(),/שאלה ראשונה/)
  // A key that was never used proves nothing, so the page starts again from the first step, and every step can be opened.
  await page.goto(origin+'/assistant')
  assert.match(await current.innerText(),/התקנה/)
  await page.locator('.assistant-steps a',{hasText:'מפתח'}).click()
  await page.getByText('כבר יש לך מפתח').waitFor()
  await page.locator('.assistant-steps a',{hasText:'שאלה ראשונה'}).click()
  const answer=await fetch(origin+'/mcp',{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',authorization:'Bearer '+key},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})})
  assert.equal(answer.status,200)
  await page.getByRole('link',{name:'שאלתי, לבדוק שוב'}).click()
  await page.getByText('אין הצעות שמחכות לך').waitFor()
  assert.equal(await page.locator('.assistant-steps').count(),0)
  assert.equal(await page.locator('#connect').getAttribute('open'),null)
  assert.deepEqual(problems,[])
})
