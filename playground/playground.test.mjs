// Opens the built page the way a visitor does: node --test playground/playground.test.mjs (after npm run build)
// PLAYGROUND_BROWSERS="chromium webkit firefox" checks more browsers. WebKit is the engine of every browser on an iPhone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'

const playwright=createRequire(import.meta.url)('playwright')
const base='/smartWorkforceManagement/'
const page=await readFile(new URL('./dist/index.html',import.meta.url))
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64')
const inDays=days=>new Date(Date.now()+days*86400000).toLocaleDateString('en-GB',{timeZone:'Asia/Jerusalem'})

for(const name of (process.env.PLAYGROUND_BROWSERS||'chromium').split(' '))for(const [size,options] of Object.entries({
  computer:{viewport:{width:1440,height:900}},
  phone:{viewport:{width:390,height:844},hasTouch:true,...name==='firefox'?{}:{isMobile:true}}
}))test(`a visitor uses everything without signing in: ${name}, ${size}`,{timeout:240000},async t=>{
  const asked=[],problems=[]
  const host=http.createServer((req,res)=>{asked.push(req.url);res.setHeader('content-type','text/html').writeHead(req.url===base?200:404).end(req.url===base?page:'')}).listen(0,'127.0.0.1')
  await once(host,'listening')
  const browser=await playwright[name].launch()
  t.after(async()=>{await browser.close();host.close()})
  const visitor=await (await browser.newContext(options)).newPage()
  visitor.setDefaultTimeout(30000)
  visitor.on('pageerror',error=>problems.push(String(error)))
  visitor.on('console',message=>{if(message.type()==='error')problems.push(message.text())})
  const site=visitor.frameLocator('#stage iframe:not(.coming)')
  const quiet=()=>visitor.waitForFunction(()=>document.getElementById('progress').hidden&&document.querySelectorAll('#stage iframe').length===1)
  // Presses something that opens a page, and waits until the page is there.
  const press=async button=>{
    await visitor.locator('#stage iframe').evaluate(frame=>{frame.dataset.old='1'})
    await button.click()
    await visitor.waitForFunction(()=>!document.querySelector('#stage [data-old]'))
    await quiet()
  }
  const at=async path=>{
    await visitor.waitForFunction(path=>history.state?.path===path,path)
    await quiet()
  }
  const as=async role=>{
    await visitor.click(`[data-role=${role}]`)
    await visitor.locator(`[data-role=${role}][aria-pressed=true]`).waitFor()
    await at('/overview')
  }
  const menu=async view=>{
    const link=site.locator(`nav a[href="/${view}"]`)
    if(!await link.isVisible())await site.locator('.nav-more').click()
    await link.click()
    await at('/'+view)
  }

  const started=Date.now()
  await visitor.goto(`http://127.0.0.1:${host.address().port}${base}`)
  await site.getByRole('heading',{name:'תמונת מצב'}).waitFor()
  t.diagnostic(`open after ${Date.now()-started} ms`)
  await quiet()
  assert.equal(await visitor.locator('#notice').isVisible(),false)
  assert.equal(await site.locator('input[type=password]').count(),0)
  assert.equal(await site.locator('a[href^="/assistant"]').count(),0,'nothing offers a connection to the computer of the visitor')
  await site.locator('.workspace-main').evaluate(main=>document.fonts.ready.then(()=>{
    if(!getComputedStyle(main).fontFamily.includes('Plex')||![...document.fonts].some(font=>font.status==='loaded'))throw Error('The fonts did not load')
  }))

  // A request passes from the soldier to the team manager and to the main manager, each with one press.
  await as('soldier')
  await menu('requests')
  await site.locator('[name=start]').evaluate(input=>{for(let part=input.closest('details');part;part=part.parentElement.closest('details'))part.open=true})
  const reason='בדיקת מבקר'
  for(const [field,value] of Object.entries({start:inDays(6),fromTime:'10:00',end:inDays(6),toTime:'18:00',reason}))await site.locator(`form[action="/requests"] [name=${field}]`).fill(value)
  await press(site.getByRole('button',{name:'הגשת בקשה'}))
  await site.locator('.request',{hasText:reason}).waitFor({state:'attached'})
  const request=async(role,label,text=reason)=>{
    await as(role)
    await menu('requests')
    const card=site.locator('.request',{hasText:text})
    await card.waitFor({state:'attached'})
    await card.evaluate(row=>{for(let part=row.querySelector('.request-card');part;part=part.parentElement?.closest('details'))part.open=true})
    await visitor.waitForFunction(text=>{
      const rows=[...document.querySelector('#stage iframe:not(.coming)').contentDocument.querySelectorAll('.request')]
      return !rows.find(row=>row.textContent.includes(text)).querySelector('[data-waiting]')
    },text)
    const button=card.locator(`button[value=${label}]`).last()
    // An absence that leaves a place open is approved from a fold with a warning.
    if(!await button.isVisible())await card.locator('details:not([open])',{has:site.locator(`button[value=${label}]`)}).last().locator('summary').first().click()
    await press(button)
  }
  await request('manager','forward')
  await request('owner','approve')
  // This one always leaves shifts open, so it always takes the warning.
  await request('owner','approve','הילה מור')
  assert.equal(await site.locator('.request',{hasText:'הילה מור'}).locator('button[value=approve]').count(),0)
  await as('soldier')
  await menu('requests')
  assert.match(await site.locator('.request',{hasText:reason}).textContent(),/אושר/)

  // A photo is a form with a file, and it comes back as a picture.
  await menu('account')
  await site.locator('[name=photo]').evaluate(input=>{for(let part=input.closest('details');part;part=part.parentElement.closest('details'))part.open=true})
  await site.locator('[name=photo]').setInputFiles({name:'me.png',mimeType:'image/png',buffer:pixel})
  await visitor.waitForFunction(()=>[...document.querySelector('#stage iframe:not(.coming)')?.contentDocument.images||[]].some(image=>image.src.startsWith('data:image')&&image.naturalWidth))
  await quiet()

  // The calendar opens a shift, and going back closes it.
  await as('owner')
  await menu('calendar')
  const before=await visitor.evaluate(()=>history.state.path)
  await site.locator('a[href*="starts="]:visible').first().click()
  await visitor.waitForFunction(()=>history.state.path.includes('starts='))
  await quiet()
  await site.locator('.shift-dialog').waitFor()
  await visitor.goBack()
  await at(before)
  assert.equal(await site.locator('.shift-dialog').count(),0)
  await visitor.goBack()
  await at('/overview')

  // Lists that change without a new page.
  await menu('people')
  await site.locator('.org-team-head').first().click()
  await visitor.waitForFunction(()=>history.state.path.startsWith('/people?'))
  await site.locator('.org-members').first().waitFor()

  // Signing out is possible, and coming back takes one press.
  await menu('account')
  await site.getByRole('button',{name:'התנתקות'}).click()
  await at('/login')
  await site.locator('.demo-accounts button').first().click()
  await at('/overview')

  // Starting again brings the first data back, also in this window only.
  await visitor.click('[data-reset]:visible')
  await visitor.locator('#notice').waitFor({state:'hidden'})
  await menu('requests')
  assert.equal(await site.locator('.request',{hasText:reason}).count(),0)

  assert.deepEqual(problems,[])
  assert.deepEqual([...new Set(asked)],[base],'the page asks its host for nothing but itself')
})
