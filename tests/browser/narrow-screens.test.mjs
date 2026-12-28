// Long names on a small phone, and short shifts with an open place.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { scryptSync } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { openAccountDatabase } from '../../src/account-db.mjs'
import { accountWorkspace } from '../../src/account-workspace.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const password='synthetic-test-password'

test('long names stay inside a small phone, and a short shift says how many are missing',{timeout:120000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'workforce-narrow-')),database=join(directory,'test.sqlite')
  const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}),day=n=>parts.format(Date.now()+n*86400000)
  const db=openAccountDatabase(database),verifier=scryptSync(password,'aa',64).toString('hex')
  const add=(id,first,last)=>db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,id+'@example.test',first,last,'aa',verifier)
  add('W-0000000000000001','נועה','ברק')
  db.exec("INSERT INTO workspace_owner VALUES (1,'W-0000000000000001');INSERT INTO account_teams VALUES (1,'פלוגת הסיור והתצפית המיוחדת של גזרת הצפון')")
  for(const [index,first] of ['ליאור','מאיה'].entries()){
    const id='W-000000000000001'+index
    add(id,first,'כהן')
    db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  }
  const workspace=accountWorkspace(db)
  const create=values=>assert.equal(workspace.createTask('W-0000000000000001',workspace.context('W-0000000000000001'),new URLSearchParams({team:1,mode:'daily',start:day(1),end:day(1),durationMode:'automatic',ceilingHours:8,...values})),undefined)
  create({title:'שמירה ממושכת בשער הדרומי עם שם ארוך במיוחד',fromTime:'14:00',toTime:'18:00',headcount:1,standby:1,sleep:1})
  // Three are needed for three hours, and the team has two.
  create({title:'מטבח',fromTime:'07:00',toTime:'10:00',headcount:3})
  db.close()

  const server=spawn(process.execPath,['src/account-server.mjs'],{env:{...process.env,ACCOUNT_DB:database,ACCOUNT_PORT:'0'},stdio:['ignore','pipe','inherit']}),exited=once(server,'exit')
  let browser
  t.after(async()=>{
    await browser?.close()
    server.kill()
    await exited
    await rm(directory,{recursive:true,force:true})
  })
  const lines=createInterface({input:server.stdout}),[line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  lines.close()
  const origin=new URL(line.split(' ').at(-1)).origin
  browser=await chromium.launch()
  const signIn=async options=>{
    const page=await (await browser.newContext(options)).newPage()
    page.setDefaultTimeout(20000)
    await page.goto(origin+'/login')
    await page.fill('[name=identifier]','W-0000000000000001')
    await page.fill('[name=password]',password)
    await page.click('button.primary')
    await page.waitForURL(origin+'/overview')
    return page
  }

  const phone=await signIn({viewport:{width:320,height:640},isMobile:true,hasTouch:true})
  for(const path of ['/overview','/calendar','/calendar?mode=month','/calendar?mode=day&date='+day(1),'/tasks','/requests','/people','/workload','/events']){
    await phone.goto(origin+path)
    assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=320),path+' is wider than the phone')
  }
  // A short name stays on one line beside its arrow.
  await phone.goto(origin+`/workload?mode=range&scope=team-1&from=${day(1)}&to=${day(1)}`)
  const heights=await phone.locator('.wl-person>th').evaluateAll(cells=>cells.map(cell=>cell.getBoundingClientRect().height))
  assert.equal(heights.length,2)
  assert.ok(Math.max(...heights)<60,'a name breaks over several lines: '+heights)

  const desk=await signIn({viewport:{width:1366,height:800}})
  await desk.goto(origin+'/calendar?mode=day&date='+day(1))
  const gap=desk.locator('.has-gap .line-gap')
  assert.equal(await gap.innerText(),'חסר 1')
  assert.ok(await gap.evaluate(node=>{
    const own=node.getBoundingClientRect(),head=node.parentElement.getBoundingClientRect()
    return own.bottom<=head.bottom+1
  }),'the number of missing people is cut off')
})
