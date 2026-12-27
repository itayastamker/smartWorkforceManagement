// A team of 1,000 stays on the screen, and its people are found by name.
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

test('a team of 1,000 keeps one height and opening another team keeps the place',{timeout:120000},async t=>{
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
  const page=await (await browser.newContext({viewport:{width:1280,height:800}})).newPage()
  page.setDefaultTimeout(20000)
  const problems=[]
  page.on('console',message=>{if(message.type()==='error')problems.push(message.text())})
  page.on('pageerror',error=>problems.push(error.message))
  await page.goto(origin+'/register')
  for(const [name,value] of Object.entries({firstName:'Owner',lastName:'Synthetic',email:'owner@example.test',password:'synthetic-test-password'}))await page.fill(`[name=${name}]`,value)
  await page.click('button.primary')
  await page.waitForURL(origin+'/overview')

  const db=openAccountDatabase(database)
  try{
    db.exec("INSERT INTO workspace_owner SELECT 1,id FROM accounts;INSERT INTO account_teams VALUES (1,'גדול'),(2,'קטן')")
    const row=db.prepare('SELECT * FROM accounts').get(),columns=Object.keys(row)
    const insert=db.prepare(`INSERT INTO accounts(${columns}) VALUES (${columns.map(()=>'?')})`)
    db.exec('BEGIN')
    for(let index=1;index<=1025;index++){
      const id='W-'+String(index).padStart(16,'0')
      insert.run(...columns.map(key=>({...row,id,first_name:'חייל',last_name:String(index).padStart(4,'0'),email:id+'@example.test'})[key]))
      db.prepare("INSERT INTO account_memberships VALUES (?,?,'employee')").run(id,index>1000?2:1)
    }
    db.exec('COMMIT')
  }finally{db.close()}

  const head=name=>page.locator('.org-team-head',{hasText:name}),members=page.locator('.is-open .org-members')
  const height=async()=>(await page.locator('.org-team.is-open').boundingBox()).height
  await page.goto(origin+'/people')
  await head('גדול').click()
  await members.waitFor()
  assert.equal(await members.locator('li').count(),20)
  const large=await height()
  await page.click('[data-step=next]')
  await page.locator('.list-pager',{hasText:'עמוד 2 מתוך 50'}).waitFor()
  assert.equal(await height(),large)
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.step),'next')
  // Typing filters in place and is never lost while results load.
  await page.locator('[name=member]').pressSequentially('0777',{delay:60})
  await page.locator('.list-count',{hasText:'אדם אחד'}).waitFor()
  assert.equal(await page.inputValue('[name=member]'),'0777')
  assert.equal(await members.locator('li').count(),1)
  assert.equal(await page.evaluate(()=>document.activeElement.name),'member')

  // The deputy is chosen by searching, and text that matches nobody is not sent.
  await page.click('.deputy-control summary')
  const field=page.locator('.deputy-control [role=combobox]')
  await field.fill('0999')
  assert.equal(await field.evaluate(input=>input.checkValidity()),false)
  await page.locator('.deputy-control [role=option]',{hasText:'חייל 0999'}).waitFor()
  await field.press('ArrowDown')
  await field.press('Enter')
  assert.equal(await field.evaluate(input=>input.checkValidity()),true)
  await page.click('.deputy-control form button')
  await head('סגן · חייל 0999').waitFor()

  // Opening the next team closes this one, and the pressed row stays under the pointer.
  await page.setViewportSize({width:390,height:800})
  await head('קטן').scrollIntoViewIfNeeded()
  const before=(await head('קטן').boundingBox()).y
  await page.evaluate(()=>[...document.querySelectorAll('.org-team-head')].find(link=>link.textContent.includes('קטן')).click())
  await page.locator('.is-open .org-team-head',{hasText:'קטן'}).waitFor()
  assert.equal(await page.locator('.is-open').count(),1)
  assert.ok(Math.abs((await head('קטן').boundingBox()).y-before)<2,'the pressed team should not move')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.goBack()
  await page.locator('.is-open .org-team-head',{hasText:'גדול'}).waitFor()

  await page.goto(origin+'/workload?open=1')
  assert.equal(await page.locator('.workload-team tbody th').count()>=20,true)
  assert.equal(await page.locator('.wl-table.is-long tbody').count(),20)
  await page.locator('#exceptions',{hasText:'אין חריגים'}).waitFor()

  // Thirty people with far more night hours than the rest show as a short list that opens page by page.
  const saved=openAccountDatabase(database)
  try{
    const today=Date.parse(new Date().toISOString().slice(0,10)+'T00:00Z'),day=86400000
    saved.prepare("INSERT INTO account_tasks(team_id,title,start_date,end_date,start_time,end_time,created_by) SELECT 1,'לילה',?,?,'00:00','08:00',account_id FROM workspace_owner")
      .run(new Date(today-5*day).toISOString().slice(0,10),new Date(today-3*day).toISOString().slice(0,10))
    const ids=Array.from({length:30},(_,n)=>'W-'+String(n+1).padStart(16,'0'))
    for(const ago of [5,4,3])saved.prepare("INSERT INTO saved_shifts SELECT max(id),?,?,?,1,'לילה',0,0,30,0,0,0,? FROM account_tasks")
      .run(new Date(today-ago*day).toISOString().slice(0,10),today-ago*day,today-ago*day+day/3,JSON.stringify(ids))
  }finally{saved.close()}
  await page.goto(origin+'/workload')
  const listed=page.locator('#exceptions li')
  assert.equal(await listed.count(),5)
  await page.locator('#exceptions>a').click()
  await page.locator('#exceptions .list-pager',{hasText:'עמוד 1 מתוך 2'}).waitFor()
  assert.equal(await listed.count(),20)
  await page.click('#exceptions [data-step=next]')
  await page.locator('#exceptions .list-pager',{hasText:'עמוד 2 מתוך 2'}).waitFor()
  assert.equal(await listed.count(),10)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  // Shifts that are over cannot be moved, and the page says so instead of offering something.
  await listed.first().locator('a.primary').click()
  // The page shows the answers before its script has opened them as a dialog that Escape closes.
  await page.locator('#solutions:modal',{hasText:'לא נמצאה החלפה'}).waitFor()
  await page.keyboard.press('Escape')
  await page.waitForURL(url=>!url.searchParams.has('solve'))
  // The numbers in the detail are the ones in the list.
  await listed.first().locator('a:not(.primary)').click()
  await page.locator('.workload-team tbody',{hasText:'24'}).first().waitFor()
  assert.equal(await page.locator('.wl-table tbody .wl-expand').count(),1)
  assert.deepEqual(problems,[])
})
