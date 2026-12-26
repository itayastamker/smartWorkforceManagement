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
const pages=['/overview','/calendar','/calendar?mode=day','/calendar?mode=month','/calendar?mode=range','/tasks','/tasks?new=1','/requests','/people','/workload','/events','/notifications','/account']

test('pages fit every screen, phone navigation opens and the chosen theme is kept',{timeout:60000},async t=>{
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
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(8000)})
  lines.close()
  const origin=new URL(line.split(' ').at(-1)).origin
  browser=await chromium.launch()
  const page=await (await browser.newContext()).newPage()
  page.setDefaultTimeout(8000)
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

  // Choosing a board applies at once, without the button.
  await page.selectOption('[name=scope]','personal')
  await page.waitForURL(/scope=personal/)
  assert.deepEqual(problems,[])
})
