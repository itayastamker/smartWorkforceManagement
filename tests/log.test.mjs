import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { accountConfig, settings, unknownSettings } from '../src/account-config.mjs'
import { createLog, describeError } from '../src/log.mjs'
import { requestLog, slowMs } from '../src/request-log.mjs'

const clock=()=>Date.UTC(2026,0,2,3,4,5)
const collect=options=>{
  const lines=[]
  return {lines,log:createLog({clock,write:line=>lines.push(line),...options})}
}

test('a line has a time, a level and fields, as text or as JSON',()=>{
  const text=collect({}),json=collect({format:'json'})
  for(const {log} of [text,json])log.warn('Request refused',{path:'/login',status:401,note:'two words',nothing:undefined})
  assert.deepEqual(text.lines,['2026-01-02T03:04:05.000Z WARN  Request refused path=/login status=401 note="two words"'])
  assert.deepEqual(json.lines.map(line=>JSON.parse(line)),[{time:'2026-01-02T03:04:05.000Z',level:'warn',event:'Request refused',path:'/login',status:401,note:'two words'}])
})

test('only the chosen level and the ones above it are written',()=>{
  const {lines,log}=collect({level:'warn'})
  const all=()=>{for(const level of ['debug','info','warn','error'])log[level](level)}
  all()
  assert.equal(lines.length,2)
  log.configure({level:'silent',format:'text'})
  all()
  assert.equal(lines.length,2)
})

test('a value cannot start a line of its own',()=>{
  const {lines,log}=collect({})
  log.info('Request',{path:'/a\n2026 ERROR made up'})
  assert.equal(lines[0].split('\n').length,1)
})

test('an error is logged with its place in the code and without what people typed',()=>{
  const place=describeError(Error('Invalid workspace'))
  assert.equal(place.reason,'Invalid workspace')
  const inside=(()=>{try{accountConfig({ACCOUNT_PORT:'x'})}catch(error){return describeError(error)}})()
  assert.match(inside.at[0],/^accountConfig src\/account-config\.mjs:\d+$/)
  const reasons=[Error('No place for dana@example.test in "Team Name" W-0123456789ABCDEF 123456789'),Error('השם דנה לוי תפוס')]
  try{JSON.parse('Dana Levi')}catch(error){reasons.push(error)}
  const text=JSON.stringify(reasons.map(describeError))
  for(const secret of ['dana','Dana','Team Name','0123456789ABCDEF','123456789','דנה'])assert.ok(!text.includes(secret),secret)
  assert.doesNotMatch(JSON.stringify(place),/file:|home|Users/)
})

function answered(log,{method='GET',url='/overview',status=200,after=0,error,ended=true}) {
  let time=0
  const traffic=requestLog(log,{clock:()=>time}),res=Object.assign(new EventEmitter(),{statusCode:status,writableEnded:ended,setHeader(name,value){this[name]=value}})
  const request=traffic.follow({method,url},res)
  assert.equal(res['X-Request-Id'],request.id)
  if(error)request.failed(error)
  time=after
  res.emit('close')
  return traffic
}
test('a request is logged by what happened to it, and never with what follows the path',()=>{
  const line=given=>{const {lines,log}=collect({level:'debug'});answered(log,given);return lines[0]}
  assert.match(line({}),/ DEBUG Request .*path=\/overview status=200/)
  assert.match(line({method:'POST',url:'/requests',status:303}),/ INFO  Request /)
  assert.match(line({method:'POST',url:'/login',status:401}),/ WARN  Request refused /)
  assert.match(line({after:slowMs}),/ WARN  Slow request /)
  assert.match(line({ended:false}),/ INFO  Request cut off by the visitor /)
  assert.match(line({status:500,error:Error('disk full')}),/ ERROR Request failed .*status=500.*reason="disk full"/)
  assert.match(line({url:'/link?token=abc',status:200}),/path=\/link status/)
  assert.match(line({url:'/dana-levi',status:404}),/path="\(unknown\)"/)
})

test('the summary counts the traffic since the last one',()=>{
  const {lines,log}=collect({level:'info'})
  const traffic=answered(log,{status:429,after:slowMs})
  traffic.summarize()
  assert.match(lines.at(-1),/Traffic summary requests=1 failed=0 refused=1 slow=1 p95Ms=2000 memoryMb=\d+$/)
  const count=lines.length
  traffic.summarize()
  assert.equal(lines.length,count)
})

test('settings are checked when the server starts, and every one of them is documented',async()=>{
  assert.deepEqual(accountConfig({}).logging,{level:'info',format:'text'})
  assert.deepEqual(accountConfig({ACCOUNT_PILOT_DIR:'/data',ACCOUNT_PUBLIC_ORIGIN:'https://pilot.example.test'}).logging,{level:'info',format:'json'})
  assert.equal(accountConfig({ACCOUNT_DEMO:'1',ACCOUNT_DB:'demo.sqlite'}).logging.level,'warn')
  assert.throws(()=>accountConfig({ACCOUNT_LOG_LEVEL:'loud'}),/ACCOUNT_LOG_LEVEL must be one of: debug, info/)
  assert.throws(()=>accountConfig({ACCOUNT_LOG_FORMAT:'xml'}),/ACCOUNT_LOG_FORMAT/)
  assert.deepEqual(unknownSettings({ACCOUNT_PROT:'1',ACCOUNT_PORT:'1',PATH:''}),['ACCOUNT_PROT'])

  const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8')
  const files=['demo.mjs',...(await readdir(new URL('../src/',import.meta.url),{recursive:true})).filter(name=>name.endsWith('.mjs')).map(name=>'src/'+name.replaceAll('\\','/'))]
  const code=(await Promise.all(files.map(read))).join('\n')
  const used=new Set([...code.matchAll(/\benv\.([A-Z][A-Z_]+)/g),...code.matchAll(/choice\(env,'([A-Z_]+)'/g)].map(match=>match[1]))
  const [page,example]=await Promise.all([read('docs/CONFIGURATION.md'),read('.env.example')])
  for(const name of new Set([...used,...settings]))assert.ok(page.includes('`'+name+'`'),name+' is missing in docs/CONFIGURATION.md')
  for(const name of [...used].filter(name=>name.startsWith('ACCOUNT_')))assert.ok(settings.includes(name),name+' is missing in the list of settings')
  for(const [,name] of example.matchAll(/^#? ?([A-Z][A-Z_]+)=/gm))assert.ok(used.has(name),name+' in .env.example does nothing')
})

test('the running server logs refusals and failures without the details of anyone, and stops in order',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'workforce-log-')),database=join(folder,'site.sqlite')
  const server=spawn(process.execPath,['src/account-server.mjs'],{cwd:new URL('..',import.meta.url),stdio:['ignore','pipe','pipe'],
    env:{...process.env,ACCOUNT_DB:database,ACCOUNT_PORT:'0',ACCOUNT_PILOT_DIR:'',ACCOUNT_PUBLIC_ORIGIN:'',RAILWAY_ENVIRONMENT_ID:'',ACCOUNT_LOG_FORMAT:'json',ACCOUNT_PROT:'1'}})
  const exited=once(server,'exit')
  t.after(async()=>{server.kill();await exited;await rm(folder,{recursive:true,force:true})})
  let output=''
  server.stderr.setEncoding('utf8').on('data',text=>output+=text)
  const [line]=await once(createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(30000)})
  const {origin}=new URL(line.split(' ').at(-1))
  const events=()=>output.split('\n').filter(text=>text.startsWith('{')).map(text=>JSON.parse(text))
  async function logged(name) {
    for(let tries=0;tries<100;tries++){
      const found=events().find(({event})=>event===name)
      if(found)return found
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    assert.fail(name+' was not logged: '+output)
  }
  const signIn=()=>fetch(origin+'/login',{method:'POST',redirect:'manual',headers:{origin},body:new URLSearchParams({identifier:'dana@example.test',password:'secret-password'})})

  assert.equal(await (await fetch(origin+'/healthz')).text(),'ok')
  assert.equal((await logged('Unknown setting is ignored')).name,'ACCOUNT_PROT')
  assert.equal((await signIn()).status,401)
  const refused=await logged('Request refused')
  assert.deepEqual([refused.level,refused.path,refused.status],['warn','/login',401])

  // A database that lost a table breaks every request that needs it.
  const other=new DatabaseSync(database)
  other.exec('PRAGMA foreign_keys=OFF; ALTER TABLE accounts RENAME TO moved')
  other.close()
  const broken=await signIn(),id=broken.headers.get('x-request-id')
  assert.equal(broken.status,500)
  assert.ok((await broken.text()).endsWith(id))
  const failure=await logged('Request failed')
  assert.deepEqual([failure.request,failure.level,failure.path,failure.error],[id,'error','/login','ERR_SQLITE_ERROR'])
  assert.match(failure.reason,/no such table/)
  assert.match(failure.at[0],/src\/data\/accounts\.mjs:\d+$/)
  assert.equal((await fetch(origin+'/healthz')).status,503)

  server.kill('SIGTERM')
  const [code]=await exited
  // Windows has no such signal and ends the process at once.
  if(process.platform!=='win32'){
    assert.equal(code,0)
    await logged('Server stopping')
    await logged('Traffic summary')
  }
  for(const secret of ['dana','secret-password',folder])assert.ok(!output.includes(secret),secret)
})
