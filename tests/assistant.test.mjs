// The AI assistant: what a key can reach, that nothing changes before the commander approves on the site, and marking
// someone as unavailable. Everything runs on the made-up data of the demo.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { answerMessage } from '../src/assistant-protocol.mjs'
import { demoAccounts } from '../src/demo-accounts.mjs'
import { addDemoData } from '../src/demo-data.mjs'

const root=fileURLToPath(new URL('..',import.meta.url)),hour=3600000
const at=ms=>new Date(ms).toISOString().slice(0,16)

// Undoes in the opposite order. Windows does not delete a file that is still open, and a hook that fails stops the others.
const undoing=new WeakMap()
function finallyDo(t,step) {
  if(!undoing.has(t)){
    const steps=[]
    undoing.set(t,steps)
    t.after(async()=>{while(steps.length)await steps.pop()()})
  }
  undoing.get(t).push(step)
}

async function startServer(t,env,directory) {
  const server=spawn(process.execPath,['src/account-server.mjs'],{cwd:root,env:{...process.env,ACCOUNT_PORT:'0',ACCOUNT_PUBLIC_ORIGIN:'',RAILWAY_ENVIRONMENT_ID:'',...env},stdio:['ignore','pipe','inherit']})
  const exited=once(server,'exit')
  finallyDo(t,async()=>{
    server.kill()
    await exited
    await rm(directory,{recursive:true,force:true})
  })
  const lines=createInterface({input:server.stdout}),[line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  lines.close()
  const origin=new URL(line.split(' ').at(-1)).origin
  const request=async(path,cookie='',fields)=>{
    const response=await fetch(origin+path,{redirect:'manual',headers:{origin,cookie},...fields?{method:'POST',body:new URLSearchParams(fields)}:{}})
    return {status:response.status,location:response.headers.get('location'),cookie:response.headers.get('set-cookie')?.split(';')[0],html:await response.text()}
  }
  const mcp=(key,message,headers={})=>fetch(origin+'/mcp',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key,...headers},body:JSON.stringify(message)})
  // Calls a tool and returns its answer, or {refused} with the text of the refusal.
  const call=async(key,name,args={})=>{
    const response=await mcp(key,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})
    assert.equal(response.status,200)
    const {result,error}=await response.json()
    if(error)return {unknown:true}
    return result.isError?{refused:result.content[0].text}:JSON.parse(result.content[0].text)
  }
  const connect=async(cookie,scope='prepare')=>/value="(wf_[^"]+)"/.exec((await request('/assistant/keys',cookie,{label:'Claude',scope})).html)?.[1]
  return {origin,request,mcp,call,connect}
}
async function fixture(t) {
  const directory=await mkdtemp(join(tmpdir(),'workforce-assistant-')),database=join(directory,'test.sqlite')
  const source=openAccountDatabase(':memory:')
  addDemoData(source)
  source.prepare('VACUUM INTO ?').run(database)
  source.close()
  const site=await startServer(t,{ACCOUNT_DB:database,ACCOUNT_PILOT_DIR:''},directory),cookies={}
  for(const {key,email,password} of demoAccounts)cookies[key]=(await site.request('/login','',{identifier:email,password})).cookie
  const db=openAccountDatabase(database)
  finallyDo(t,()=>db.close())
  const shifts=()=>JSON.stringify(db.prepare('SELECT task_id,starts,stops,people,missing FROM saved_shifts ORDER BY task_id,starts').all())
  const approve=async(cookie,id)=>{
    const digest=new RegExp(`name="change" value="${id}"><input type="hidden" name="digest" value="(\\w+)"`).exec((await site.request('/assistant',cookie)).html)?.[1]
    return site.request('/assistant/approve',cookie,{change:id,digest})
  }
  return {...site,cookies,db,shifts,approve}
}
const nextShift=async(site,key)=>(await site.call(key,'get_schedule')).shifts.find(shift=>!shift.started&&shift.people.length)

test('a prepared change waits for the commander, is made once, and does what was shown',{timeout:90000},async t=>{
  const site=await fixture(t),{call,request,shifts,approve,cookies,db}=site
  const key=await site.connect(cookies.manager),before=shifts()
  const shift=await nextShift(site,key),who=shift.people[0],until=at(Date.parse(shift.to+'Z')+20*hour)
  const trial=await call(key,'what_if_unavailable',{person:who.name,until})
  assert.equal(trial.nothing_changed,true)
  assert.ok(trial.effect.changes.some(row=>row.out.includes(who.name)))
  const change=await call(key,'prepare_unavailable',{person:who.id,until})
  assert.match(change.approve_at,/\/assistant#change-\d+$/)
  assert.equal(shifts(),before)
  assert.equal(db.prepare('SELECT count(*) AS n FROM urgent_absences').get().n,0)
  assert.match((await request('/activity-alerts',cookies.manager)).html,/שינוי אחד שהעוזר הכין/)
  // Another account cannot see it, approve it or reject it.
  assert.doesNotMatch((await request('/assistant',cookies.owner)).html,/לא זמין ·/)
  const {digest}=db.prepare('SELECT digest FROM assistant_changes WHERE id=?').get(change.change_id)
  assert.equal((await request('/assistant/approve',cookies.owner,{change:change.change_id,digest})).status,409)
  assert.equal((await request('/assistant/approve',cookies.soldier,{change:change.change_id,digest})).status,403)
  await request('/assistant/reject',cookies.owner,{change:change.change_id})
  assert.equal((await call(key,'get_change',{change_id:change.change_id})).state,'waiting for the approval of the commander on the site')
  // Two clicks at the same moment make it once.
  const clicks=await Promise.all([1,2].map(()=>request('/assistant/approve',cookies.manager,{change:change.change_id,digest})))
  assert.deepEqual(clicks.map(answer=>answer.status).sort(),[303,409])
  assert.equal(db.prepare('SELECT count(*) AS n FROM urgent_absences').get().n,1)
  assert.equal((await call(key,'get_change',{change_id:change.change_id})).state,'approved')
  const now=await call(key,'get_schedule',{to:until.slice(0,10)})
  for(const row of now.shifts)if(!row.started&&row.from<until)assert.ok(!row.people.some(person=>person.id===who.id))
  assert.ok(now.away.some(row=>row.person===who.name))
  // The person is available again after the commander ends it on the site.
  const absence=db.prepare('SELECT id FROM urgent_absences').get().id
  assert.equal((await request('/assistant/back',cookies.manager,{absence})).location,'/assistant?done=back')
  assert.deepEqual((await call(key,'find_problems')).marked_unavailable,[])
  assert.equal((await approve(cookies.manager,change.change_id)).status,409)
})

test('a proposal that no longer does what was shown is not saved, and is worked out again',{timeout:90000},async t=>{
  const site=await fixture(t),{call,request,shifts,approve,cookies}=site
  const key=await site.connect(cookies.manager),shift=await nextShift(site,key),until=at(Date.parse(shift.to+'Z')+20*hour)
  const away=await call(key,'prepare_unavailable',{person:shift.people[0].id,until})
  // Meanwhile the same shift goes to someone else.
  const free=(await call(key,'find_replacements',{shift_id:shift.id})).can_take_it.at(-1)
  const swap=await call(key,'prepare_shift_people',{shift_id:shift.id,people:[free.id]})
  assert.equal((await approve(cookies.manager,swap.change_id)).status,303)
  const saved=shifts(),stale=await approve(cookies.manager,away.change_id)
  assert.equal(stale.status,409)
  assert.match(stale.html,/שום דבר לא נשמר/)
  assert.equal(shifts(),saved)
  assert.equal((await approve(cookies.manager,away.change_id)).status,303)
  assert.notEqual(shifts(),saved)
  // A rejected one can never be made.
  const task=await call(key,'prepare_task',{title:'<b>עמדה</b>',from:at(Date.parse(shift.to+'Z')+48*hour),to:at(Date.parse(shift.to+'Z')+52*hour),people_at_a_time:1})
  const page=(await request('/assistant',cookies.manager)).html
  assert.ok(page.includes('&lt;b&gt;עמדה&lt;/b&gt;')&&!page.includes('<b>עמדה</b>'))
  const digest=/name="digest" value="(\w+)"/.exec(page)[1]
  await request('/assistant/reject',cookies.manager,{change:task.change_id})
  assert.equal((await request('/assistant/approve',cookies.manager,{change:task.change_id,digest})).status,409)
  assert.equal((await call(key,'get_change',{change_id:task.change_id})).state,'rejected by the commander')
})

test('a key reaches only what its commander may see and do',{timeout:90000},async t=>{
  const site=await fixture(t),{call,request,mcp,shifts,cookies,db}=site
  const before=shifts(),key=await site.connect(cookies.manager),reader=await site.connect(cookies.manager,'read')
  // Another team stays out of reach, by name, by id and through every kind of answer.
  const other=db.prepare("SELECT t.id,t.name FROM account_teams t WHERE t.name<>'צוות אלון' LIMIT 1").get()
  const stranger=db.prepare('SELECT a.id,a.first_name,a.last_name FROM account_memberships m JOIN accounts a ON a.id=m.account_id WHERE m.team_id=? LIMIT 1').get(other.id)
  const foreign=db.prepare('SELECT task_id,starts,stops FROM saved_shifts WHERE team_id=? AND starts>? ORDER BY starts LIMIT 1').get(other.id,Date.now()+4*hour)
  const until=at(Date.now()+30*hour)
  for(const [name,args] of [['get_schedule',{team:other.name}],['get_schedule',{team:String(other.id)}],['get_workload',{person:stranger.id}],['what_if_unavailable',{person:stranger.id,until}],
    ['prepare_unavailable',{person:stranger.id,until}],['find_replacements',{shift_id:`${foreign.task_id}:${foreign.starts}:${foreign.stops}`}],
    ['prepare_shift_people',{shift_id:`${foreign.task_id}:${foreign.starts}:${foreign.stops}`,people:[]}],['prepare_task_removal',{task_id:foreign.task_id}],['prepare_new_plan',{team:other.name}]])
    assert.ok((await call(key,name,args)).refused,`${name} ${JSON.stringify(args)}`)
  const seen=JSON.stringify([await call(key,'get_schedule'),await call(key,'list_people'),await call(key,'get_workload'),await call(key,'find_problems'),await call(key,'list_leave_requests')])
  assert.ok(!seen.includes(stranger.id)&&!seen.includes(other.name))
  // Final approval of a leave belongs to the main manager, and this right cannot be gained by asking.
  const request_id=(await call(key,'list_leave_requests')).requests.find(row=>row.waits_for_you).id
  assert.ok((await call(key,'prepare_leave_decision',{request_id,decision:'approve'})).refused)
  // Reasons and contact details are not sent, also to the main manager.
  const chief=await site.connect(cookies.owner),wide=JSON.stringify([await call(chief,'list_leave_requests'),await call(chief,'list_people'),await call(chief,'find_problems')])
  const reasons=db.prepare("SELECT reason FROM account_requests WHERE reason<>''").all()
  assert.ok(reasons.length)
  for(const {reason} of reasons)assert.ok(!wide.includes(reason),reason)
  assert.doesNotMatch(wide,/@example\.test/)
  // A key for questions has no tools that prepare, also when it names one.
  const tools=(await (await mcp(reader,{jsonrpc:'2.0',id:1,method:'tools/list'})).json()).result.tools
  assert.ok(tools.length&&!tools.some(tool=>tool.name.startsWith('prepare')))
  const refused=await call(reader,'prepare_unavailable',{person:'x',until})
  assert.ok(refused.unknown||refused.refused)
  // Soldiers have no assistant.
  assert.equal((await request('/assistant',cookies.soldier)).location,'/overview')
  assert.equal((await request('/assistant/keys',cookies.soldier,{label:'x',scope:'prepare'})).status,403)
  assert.doesNotMatch((await request('/overview',cookies.soldier)).html,/href="\/assistant"/)
  // Web pages, unknown keys and other methods get nothing.
  const status={jsonrpc:'2.0',id:1,method:'tools/list'}
  assert.equal((await mcp(key,status,{origin:site.origin})).status,403)
  assert.equal((await mcp('wf_'+'a'.repeat(43),status)).status,401)
  assert.equal((await fetch(site.origin+'/mcp',{headers:{authorization:'Bearer '+key}})).status,405)
  // The key itself is not kept, and it ends when it expires or is revoked.
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM assistant_keys').all()).includes(key.slice(3)))
  const manager=db.prepare("SELECT id FROM accounts WHERE email='manager@example.test'").get().id
  const [readerRow,keyRow]=db.prepare('SELECT id FROM assistant_keys WHERE account_id=? ORDER BY id DESC').all(manager)
  await request('/assistant/keys/revoke',cookies.owner,{key:keyRow.id})
  assert.equal((await mcp(key,status)).status,200)
  await request('/assistant/keys/revoke',cookies.manager,{key:readerRow.id})
  assert.equal((await mcp(reader,status)).status,401)
  // A right that is taken away stops at once, and so does the whole key when its holder is no longer a commander.
  const change=await call(key,'prepare_unavailable',{person:(await nextShift(site,key)).people[0].id,until})
  const {digest}=db.prepare('SELECT digest FROM assistant_changes WHERE id=?').get(change.change_id)
  db.prepare("UPDATE account_memberships SET role='employee' WHERE account_id=?").run(manager)
  assert.ok((await call(key,'get_status')).refused)
  assert.equal((await request('/assistant/approve',cookies.manager,{change:change.change_id,digest})).status,403)
  db.prepare("UPDATE account_memberships SET role='manager' WHERE account_id=?").run(manager)
  db.prepare('UPDATE assistant_keys SET expires_at=1 WHERE id=?').run(keyRow.id)
  assert.equal((await mcp(key,status)).status,401)
  assert.equal(shifts(),before)
})

test('the main manager cannot take a key for an account that is only being looked at',{timeout:60000},async t=>{
  const {request,connect,cookies,db}=await fixture(t)
  const manager=db.prepare("SELECT id FROM accounts WHERE email='manager@example.test'").get().id
  const marker=(await request('/people/preview',cookies.owner,{accountId:manager})).cookie
  assert.ok(marker)
  assert.equal(await connect(cookies.owner+'; '+marker),undefined)
  assert.equal(db.prepare('SELECT count(*) AS n FROM assistant_keys').get().n,0)
  for(let index=0;index<5;index++)assert.ok(await connect(cookies.owner))
  assert.equal(await connect(cookies.owner),undefined)
})

test('a commander marks someone as unavailable for a short time, only with the right to',()=>{
  const db=openAccountDatabase(':memory:')
  addDemoData(db)
  const workspace=accountWorkspace(db),manager=db.prepare("SELECT id FROM accounts WHERE email='manager@example.test'").get().id,soldier=db.prepare("SELECT id FROM accounts WHERE email='soldier@example.test'").get().id
  const now=Date.parse(workspace.moment()+'Z'),context=workspace.context(manager)
  const busy=workspace.savedShifts(context,{from:at(now).slice(0,10),end:at(now+48*hour).slice(0,10)}).find(shift=>!shift.locked&&shift.people.length&&shift.people[0].id!==manager)
  const person=busy.people[0].id,mark=(actor,fields)=>workspace.markAway(actor,workspace.context(actor),new URLSearchParams(fields))
  assert.match(mark(soldier,{person,from:at(now),until:at(now+hour)}),/אין הרשאה/)
  assert.match(mark(manager,{person:manager,from:at(now),until:at(now+hour)}),/אדם מהצוות/)
  assert.match(mark(manager,{person,from:at(now),until:at(now+73*hour)}),/עד 3 ימים/)
  assert.match(mark(manager,{person,from:at(now-9*hour),until:at(now-hour)}),/אחרי/)
  assert.match(mark(manager,{person,from:'x',until:'y'}),/יש להזין/)
  assert.equal(workspace.urgentAbsences(context).length,0)
  const until=at(busy.stop+hour),error=mark(manager,{person,from:at(now),until})
  assert.ok(error===undefined||typeof error==='number'||error.warning,String(error))
  if(error?.warning)assert.notEqual(typeof mark(manager,{person,from:at(now),until,confirmed:error.warning.token}),'string')
  assert.equal(workspace.urgentAbsences(context).length,1)
  const inShifts=()=>workspace.savedShifts(context,{person,from:at(now).slice(0,10),end:until.slice(0,10)}).filter(shift=>!shift.locked&&shift.start<busy.stop)
  assert.equal(inShifts().length,0)
  assert.match(mark(manager,{person,from:at(now),until}),/כבר בהיעדרות/)
  const back=workspace.endAway(manager,context,new URLSearchParams({absence:workspace.urgentAbsences(context)[0].id}))
  assert.notEqual(typeof back,'string')
  assert.equal(workspace.urgentAbsences(context).length,0)
  db.close()
})

test('a hosted sample space has its own keys',{timeout:60000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'workforce-assistant-pilot-')),site=await startServer(t,{ACCOUNT_DB:'',ACCOUNT_PILOT_DIR:directory},directory)
  const lead=async username=>(await site.request('/register','',{username,teamName:username+'-team',password:'synthetic-pilot-pass',samples:'on'})).cookie
  const [first,second]=[await lead('lead1'),await lead('lead2')],key=await site.connect(first),other=await site.connect(second)
  assert.match(key,/^wf_[0-9a-f]{32}_/)
  assert.equal((await site.call(key,'get_status')).teams[0].name,'lead1-team')
  // The secret of one space does not open another.
  assert.equal((await site.mcp(other.slice(0,36)+key.slice(36),{jsonrpc:'2.0',id:1,method:'tools/list'})).status,401)
  assert.equal((await site.mcp('wf_'+key.slice(36),{jsonrpc:'2.0',id:1,method:'tools/list'})).status,401)
})

test('current and earlier versions of the protocol are answered',async()=>{
  const tools={list:()=>[{name:'one'}],call:async name=>name==='one'?{content:[]}:null}
  const send=(message,headers={})=>answerMessage({jsonrpc:'2.0',id:1,...message},headers,{instructions:'x',tools})
  const meta=version=>({_meta:{'io.modelcontextprotocol/protocolVersion':version}}),now='2026-07-28'
  assert.equal((await send({method:'initialize',params:{protocolVersion:'2025-06-18'}})).body.result.protocolVersion,'2025-06-18')
  assert.equal((await send({method:'initialize',params:{protocolVersion:'1999-01-01'}})).body.result.protocolVersion,'2025-11-25')
  assert.equal((await send({id:undefined,method:'notifications/initialized'})).status,202)
  const discover=await send({method:'server/discover',params:meta(now)},{'mcp-protocol-version':now,'mcp-method':'server/discover'})
  assert.equal(discover.body.result.resultType,'complete')
  assert.ok(discover.body.result.supportedVersions.includes(now))
  assert.equal((await send({method:'tools/list',params:meta(now)},{'mcp-protocol-version':now,'mcp-method':'tools/call'})).body.error.code,-32020)
  assert.equal((await send({method:'tools/list',params:meta('2030-01-01')},{'mcp-protocol-version':'2030-01-01','mcp-method':'tools/list'})).body.error.code,-32022)
  assert.equal((await send({method:'other',params:meta(now)},{'mcp-protocol-version':now,'mcp-method':'other'})).status,404)
  assert.equal((await send({method:'tools/call',params:{name:'two'}})).body.error.code,-32602)
  assert.equal((await answerMessage([],{},{instructions:'',tools})).status,400)
})

test('the extension that the site offers connects an app to it',{timeout:60000},async t=>{
  const {origin,connect,cookies}=await fixture(t),key=await connect(cookies.manager)
  const zip=Buffer.from(await (await fetch(origin+'/assistant/workforce.mcpb',{headers:{cookie:cookies.manager}})).arrayBuffer()),files={}
  let place=zip.readUInt32LE(zip.length-6)
  for(let left=zip.readUInt16LE(zip.length-12);left>0;left--){
    const [method,size]=[zip.readUInt16LE(place+10),zip.readUInt32LE(place+20)],[name,extra,note]=[28,30,32].map(offset=>zip.readUInt16LE(place+offset)),local=zip.readUInt32LE(place+42)
    const from=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28),data=zip.subarray(from,from+size)
    files[zip.toString('utf8',place+46,place+46+name)]=String(method===8?inflateRawSync(data):data)
    place+=46+name+extra+note
  }
  const manifest=JSON.parse(files['manifest.json'])
  assert.ok(Object.values(manifest.user_config).some(field=>field.sensitive))
  assert.ok(!JSON.stringify(files).includes(key))
  const directory=await mkdtemp(join(tmpdir(),'workforce-bridge-')),file=join(directory,'index.mjs')
  finallyDo(t,()=>rm(directory,{recursive:true,force:true}))
  await writeFile(file,files[manifest.server.entry_point])
  const bridge=(url,secret)=>{
    const app=spawn(process.execPath,[file],{env:{...process.env,WORKFORCE_URL:url,WORKFORCE_KEY:secret,WORKFORCE_WAIT_MS:'0'},stdio:['pipe','pipe','inherit']})
    const lines=createInterface({input:app.stdout})[Symbol.asyncIterator](),exited=once(app,'exit')
    finallyDo(t,async()=>{app.kill();await exited})
    return async message=>{app.stdin.write(JSON.stringify({jsonrpc:'2.0',id:7,...message})+'\n');return JSON.parse((await lines.next()).value)}
  }
  const send=bridge(origin,key),status={method:'tools/call',params:{name:'get_status',arguments:{}}}
  assert.equal((await send({method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}}})).result.protocolVersion,'2025-06-18')
  assert.match((await send(status)).result.content[0].text,/team manager/)
  const wrong=await bridge(origin,'wf_'+'a'.repeat(43))(status)
  assert.ok(wrong.result.isError&&/המפתח לא תקף/.test(wrong.result.content[0].text))
  const nobody=createServer().listen(0,'127.0.0.1')
  await once(nobody,'listening')
  const {port}=nobody.address()
  await new Promise(resolve=>nobody.close(resolve))
  assert.match((await bridge('http://127.0.0.1:'+port,key)(status)).result.content[0].text,/האתר לא פועל/)
})
