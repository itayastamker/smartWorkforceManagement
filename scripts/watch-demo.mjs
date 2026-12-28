// Opens the public demo as a visitor would: node scripts/watch-demo.mjs [address]
import { createRequire } from 'node:module'

const {chromium}=createRequire(import.meta.url)('playwright')
const address=process.argv[2]||'https://itayastamker.github.io/smartWorkforceManagement/'
const browser=await chromium.launch(process.env.HTTPS_PROXY?{proxy:{server:process.env.HTTPS_PROXY}}:{})
try{
  const page=await browser.newPage(),problems=[],began=Date.now()
  page.on('pageerror',error=>problems.push(String(error)))
  await page.goto(address,{timeout:60000})
  await page.frameLocator('#stage iframe:not(.coming)').getByRole('heading',{name:'תמונת מצב'}).waitFor({timeout:60000})
  if(problems.length)throw Error(problems.join('\n'))
  console.log(`The demo opened after ${Date.now()-began} ms`)
}finally{await browser.close()}
