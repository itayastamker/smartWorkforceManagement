// Interface behaviour that depends on layout, which the HTTP tests cannot see.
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
const pages=['/overview','/calendar','/calendar?mode=day','/calendar?mode=month','/calendar?mode=range','/tasks','/tasks?new=1','/requests','/people','/workload','/events','/notifications','/account','/assistant']

test('pages fit every screen, phone navigation opens and the chosen theme is kept',{timeout:120000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'workforce-interface-'))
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
  const page=await (await browser.newContext()).newPage()
  page.setDefaultTimeout(20000)
  const problems=[]
  page.on('console',message=>{if(message.type()==='error')problems.push(message.text())})
  page.on('pageerror',error=>problems.push(error.message))

  await page.goto(origin)
  assert.equal(page.url(),origin+'/login')
  await page.click('.auth-tabs a[href="/register"]')
  await page.waitForURL(origin+'/register')
  const [form,brand]=await Promise.all(['.pilot-form','.auth-side'].map(part=>page.locator(part).boundingBox()))
  assert.ok(form.x>=brand.x+brand.width,'the form should be to the right of the brand panel')
  assert.equal(await page.locator('main a[href="/login"]').first().isVisible(),true)
  for(const [name,value] of Object.entries({teamName:'צוות קבלה',firstName:'interface',lastName:'owner',email:'interface@example.test',password:'synthetic-pilot-pass'}))
    await page.fill(`[name=${name}]`,value)
  await page.click('button.primary')
  await page.waitForURL(origin+'/overview')

  for(const width of [360,820,1280]){
    await page.setViewportSize({width,height:800})
    for(const path of pages){
      await page.goto(origin+path)
      const extra=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
      assert.ok(extra<=0,`${path} is ${extra}px too wide at ${width}px`)
    }
  }
  assert.ok(await page.evaluate(()=>document.fonts.check("16px 'Plex Hebrew'",'א')),'the Hebrew typeface did not load')

  await page.setViewportSize({width:390,height:800})
  await page.goto(origin+'/overview')
  const people=page.locator('nav a[href="/people"]')
  assert.equal(await people.isVisible(),false)
  await page.click('.nav-more')
  await people.click()
  await page.waitForURL(origin+'/people')

  await page.setViewportSize({width:1280,height:800})
  assert.equal(await people.isVisible(),true)
  await page.click('[data-theme-toggle]')
  await page.goto(origin+'/calendar')
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark')

  // A photo larger than the upload limit is shrunk in the browser, also in the pilot.
  const large=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=900;canvas.height=600
    const pen=canvas.getContext('2d'),noise=pen.createImageData(900,600)
    for(let i=0;i<noise.data.length;i++)noise.data[i]=i%4===3?255:Math.random()*256
    pen.putImageData(noise,0,0)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  assert.ok(large.length>400*1024)
  await page.goto(origin+'/account')
  await page.setInputFiles('[name=photo]',{name:'large.png',mimeType:'image/png',buffer:Buffer.from(large,'base64')})
  await page.locator('[name=removePhoto]').waitFor()
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.avatar img')].map(img=>[img.naturalWidth,img.naturalHeight])),[[480,480],[480,480]])
  await page.click('[name=removePhoto]')
  await page.locator('.avatar img').first().waitFor({state:'detached'})
  await page.goto(origin+'/calendar')

  // With twelve overlapping tasks the week stays on one screen, and the chosen day shows who works when.
  await page.goto(origin+'/tasks?new=1')
  const added=await page.evaluate(async()=>{
    const team=document.querySelector('.task-create-form [name=team]').value
    const day=offset=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10)
    const statuses=[]
    for(let i=0;i<12;i++){
      const hourly=i>9?{durationMode:'preferred',shiftHours:i===11?'1':'4'}:{durationMode:'automatic'}
      statuses.push((await fetch('/tasks',{method:'POST',body:new URLSearchParams({title:'עמדה '+i,team,mode:'continuous',
        start:day(0),end:day(9),fromTime:'00:00',toTime:'23:00',headcount:'2',...hourly})})).status)
    }
    return statuses
  })
  assert.ok(added.every(status=>status===200),String(added))
  const nextWeek=new Date(Date.now()+7*86400000).toISOString().slice(0,10)
  const shown=page.locator('.day-line:not([hidden])')
  for(const width of [1280,1024,390]){
    await page.setViewportSize({width,height:800})
    await page.goto(`${origin}/calendar?date=${nextWeek}`)
    const overview=page.locator('.week-overview')
    assert.ok((await overview.boundingBox()).height<=320)
    assert.equal(await overview.evaluate(element=>element.scrollWidth-element.clientWidth),0,`the week should fit at ${width}px`)
    assert.equal(await overview.locator('tbody th',{hasText:'עמדה'}).count(),12)
    if(width>800)assert.ok((await shown.locator('.line-board').boundingBox()).height<=800,`the day should fit the screen at ${width}px`)
    assert.equal(await shown.count(),1)
    assert.equal(await shown.getAttribute('data-day-line'),nextWeek)
  }
  await page.setViewportSize({width:1280,height:800})
  await page.goto(`${origin}/calendar?date=${nextWeek}`)
  assert.equal(await shown.locator('.line-names').evaluateAll(all=>all.filter(names=>names.scrollHeight>names.clientHeight+1).length),0,'names should not be cut')
  // The reasons for open places open over the calendar, which does not move.
  const boardTop=async()=>(await page.locator('.week-overview').boundingBox()).y,before=await boardTop()
  await page.click('.gap-advice a')
  await page.locator('#gaps').waitFor()
  assert.equal(await boardTop(),before)
  await page.keyboard.press('Escape')
  await page.waitForURL(url=>!url.searchParams.has('why'))
  assert.equal(await page.locator('#gaps').count(),0)
  // Tasks that run at the same hours line up, one above the other.
  const starts=await shown.locator('.line-row',{hasText:/עמדה [01](?!\d)/}).locator('.line-lane>li:first-child').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().right))
  assert.equal(starts.length,2)
  assert.ok(Math.abs(starts[0]-starts[1])<1)
  assert.match(await shown.locator('.line-names').allInnerTexts().then(texts=>texts.join('')),/\p{L}/u)
  // Choosing another day swaps the names in place and keeps the choice in the address.
  const other=page.locator('.week-overview thead th:not(.is-shown)').first(),otherDay=await other.getAttribute('data-day')
  await other.locator('a').click()
  assert.equal(await shown.getAttribute('data-day-line'),otherDay)
  assert.equal(new URL(page.url()).searchParams.get('date'),otherDay)
  await shown.locator('.has-gap .workspace-shift-link').first().click()
  await page.locator('#shift-editor').waitFor()

  // A person's hours in each task stay hidden until the row is pressed.
  await page.goto(`${origin}/workload?date=${nextWeek}&scope=team-1`)
  assert.match(await page.locator('.workspace-hours thead').first().innerText(),/23:00–06:00/)
  const breakdown=page.locator('.wl-breakdown').first()
  assert.equal(await breakdown.isVisible(),false)
  await page.locator('.wl-person').first().click()
  assert.equal(await breakdown.isVisible(),true)
  await page.goto(origin+'/calendar')

  // Choosing a board applies at once, without the button.
  await page.selectOption('[name=scope]','personal')
  await page.waitForURL(/scope=personal/)
  assert.deepEqual(problems,[])
})
