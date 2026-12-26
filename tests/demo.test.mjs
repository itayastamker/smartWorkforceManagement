// Starts the demo the way a visitor does, with one command, and signs in with every account in the README.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { effectWarnings } from '../src/account-workspace.mjs'
import { accountConfig } from '../src/account-config.mjs'
import { openAccountDatabase } from '../src/account-db.mjs'
import { demoAccounts } from '../src/demo-accounts.mjs'
import { addDemoData } from '../src/demo-data.mjs'

const root=fileURLToPath(new URL('..',import.meta.url))

async function startDemo(t,env={}) {
  const demo=spawn(process.execPath,['demo.mjs'],{cwd:root,env:{...process.env,DEMO_PORT:'0',CODESPACE_NAME:'',...env},stdio:['ignore','pipe','inherit']})
  const exited=once(demo,'exit')
  t.after(async()=>{demo.kill();await exited})
  let output=''
  demo.stdout.setEncoding('utf8')
  await new Promise((resolve,reject)=>{
    demo.stdout.on('data',text=>{output+=text;if(output.includes('Press Ctrl+C'))resolve()})
    exited.then(()=>reject(Error('The demo stopped: '+output)))
  })
  return {demo,exited,output}
}
const portOf=output=>Number(/localhost:(\d+)\/login/.exec(output)[1])

// Unlike fetch, this can send any Host header, as a proxy does.
function send(port,path,headers,fields) {
  return new Promise((resolve,reject)=>{
    const req=httpRequest({host:'127.0.0.1',port,path,method:fields?'POST':'GET',
      headers:{...headers,...(fields?{'content-type':'application/x-www-form-urlencoded'}:{})}},res=>{
      let body=''
      res.setEncoding('utf8').on('data',text=>body+=text).on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}))
    })
    req.on('error',reject).end(fields?String(new URLSearchParams(fields)):undefined)
  })
}
async function signIn(port,headers,{email,password}) {
  const answer=await send(port,'/login',headers,{identifier:email,password})
  assert.equal(answer.status,303,`${email} could not sign in`)
  const cookie=answer.headers['set-cookie'][0].split(';')[0]
  return path=>send(port,path,{...headers,cookie})
}

test('one command starts the demo and every account in the README can sign in',{timeout:60000},async t=>{
  const {demo,exited,output}=await startDemo(t)
  const port=portOf(output),headers={host:'localhost:'+port,origin:'http://localhost:'+port}
  assert.ok(output.includes(`http://localhost:${port}/login`))
  const readme=await readFile(new URL('../README.md',import.meta.url),'utf8'),login=(await send(port,'/login',headers)).body
  const pages={}
  for(const account of demoAccounts){
    assert.ok(readme.includes(`| \`${account.email}\` | \`${account.password}\` |`),`README does not list ${account.email}`)
    assert.ok(login.includes(`name="password" value="${account.password}"`))
    const open=await signIn(port,headers,account)
    for(const path of ['/overview','/calendar','/requests','/people','/workload','/notifications','/account'])
      assert.equal((await open(path)).status,200,`${path} for ${account.email}`)
    assert.ok((await open('/overview')).body.includes(`${account.first} ${account.last}`))
    // The effect of a leave is worked out in the background, and the page asks again until it is there.
    for(let tries=0;tries<100;tries++){
      pages[account.key]=(await open('/requests')).body
      if(!/data-waiting|בודק אם/.test(pages[account.key]))break
      await new Promise(resolve=>setTimeout(resolve,200))
    }
  }
  for(const name of ['אלון','ברוש','דקל'])assert.ok((await (await signIn(port,headers,demoAccounts[0]))('/people')).body.includes('צוות '+name))
  assert.match(pages.owner,/אזהרה: האישור יגרום לחוסר/)
  assert.match(pages.manager,/מבחן באוניברסיטה/)
  assert.match(pages.manager,/בוטלה/)
  // Windows ends the process without a signal handler, so there the folder stays for the system to clean.
  if(process.platform!=='win32'){
    const before=readdirSync(tmpdir()).filter(name=>name.startsWith('workforce-demo-')).length
    demo.kill('SIGINT')
    assert.deepEqual(await exited,[0,null])
    assert.equal(readdirSync(tmpdir()).filter(name=>name.startsWith('workforce-demo-')).length,before-1)
  }
})

test('signing in works through the Codespaces address, whichever headers its proxy passes on',{timeout:60000},async t=>{
  // The name of the address includes the port, so this demo needs a known one.
  const port=38020,address=`fluffy-train-${port}.app.github.dev`
  const {output}=await startDemo(t,{DEMO_PORT:String(port),CODESPACE_NAME:'fluffy-train',GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:'app.github.dev'})
  assert.ok(output.includes(`https://${address}/login`))
  for(const host of [address,'localhost:'+port])for(const origin of ['https://'+address,'http://localhost:'+port]){
    const open=await signIn(port,{host,origin},demoAccounts[0])
    assert.equal((await open('/overview')).status,200)
  }
  assert.equal((await send(port,'/login',{host:address,origin:'https://elsewhere.app.github.dev'},{identifier:'x',password:'x'})).status,403)
  assert.equal((await send(port,'/login',{host:'elsewhere.app.github.dev'})).status,403)
})

test('the demo accounts exist only in the demo',()=>{
  const env={ACCOUNT_DEMO:'1',ACCOUNT_DB:'demo.sqlite'}
  assert.equal(accountConfig(env).demo,true)
  assert.equal(accountConfig({}).demo,false)
  assert.equal(accountConfig({CODESPACE_NAME:'a',GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:'b'}).forwarded,null)
  assert.throws(()=>accountConfig({...env,ACCOUNT_DB:''}))
  assert.throws(()=>accountConfig({...env,ACCOUNT_PILOT_DIR:'x'}))
  assert.throws(()=>accountConfig({...env,ACCOUNT_PUBLIC_ORIGIN:'https://example.test'}))
})

test('the demo data is complete on every day of the week',()=>{
  for(let days=0;days<7;days++){
    const now=Date.UTC(2027,0,3+days,3+3*days),db=openAccountDatabase(':memory:')
    try{
      const workspace=addDemoData(db,now)
      const [owner,manager]=demoAccounts.map(({email})=>workspace.context(db.prepare('SELECT id FROM accounts WHERE email=?').get(email).id))
      const shifts=workspace.savedShifts({role:'owner'},{})
      assert.equal(new Set(shifts.map(shift=>shift.date)).size>=21,true)
      assert.equal(shifts.filter(shift=>shift.missing).length,0,'the schedule starts without open places')
      const states=db.prepare(`SELECT DISTINCT CASE WHEN c.request_id IS NULL THEN status ELSE 'cancelled' END AS state FROM account_requests r
        LEFT JOIN account_request_cancellations c ON c.request_id=r.id`).all().map(row=>row.state).sort()
      assert.deepEqual(states,['approved','cancelled','final','rejected','rejected_initial','review'])
      const final=workspace.requests(owner.accountId,owner).find(request=>request.status==='final')
      assert.match(effectWarnings(workspace.leaveEffect(owner.accountId,owner,final)).join(' '),/חסר לוחם אחד/)
      assert.equal(workspace.requests(manager.accountId,manager).filter(request=>request.status==='review'&&!request.cancelled).length,1)
    }finally{db.close()}
  }
})
