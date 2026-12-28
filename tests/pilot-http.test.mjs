import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { backupPilot } from '../src/backup-pilot.mjs'
import { accountConfig } from '../src/account-config.mjs'

const password='synthetic-pilot-pass'
const person=name=>({firstName:name,lastName:'Sample',email:name.toLowerCase()+'@example.test'})

test('the original database stays local and a hosted pilot requires HTTPS and a matching mount',()=>{
  const local=accountConfig({PORT:'8888',ACCOUNT_DB:'local.sqlite'})
  assert.equal(local.host,'127.0.0.1')
  assert.equal(local.port,3014)
  assert.equal(accountConfig({ACCOUNT_PILOT_REVIEW:'1',ACCOUNT_PILOT_DIR:'test'}).host,'::1')
  assert.equal(accountConfig({ACCOUNT_PILOT_REVIEW:'1'}).host,'127.0.0.1')
  const hosted={PORT:'8090',RAILWAY_ENVIRONMENT_ID:'synthetic',RAILWAY_PUBLIC_DOMAIN:'pilot.example.test',
    ACCOUNT_PILOT_DIR:'/data',RAILWAY_VOLUME_MOUNT_PATH:'/data'}
  const config=accountConfig(hosted)
  assert.equal(config.origin.origin,'https://pilot.example.test')
  assert.equal(config.host,'0.0.0.0')
  assert.equal(accountConfig({...hosted,ACCOUNT_PILOT_REVIEW:'1'}).host,'0.0.0.0')
  assert.equal(config.port,8090)
  for(const override of [{RAILWAY_VOLUME_MOUNT_PATH:''},{RAILWAY_PUBLIC_DOMAIN:''},{ACCOUNT_DB:'local.sqlite'},
    {ACCOUNT_PUBLIC_ORIGIN:'http://pilot.example.test'},{ACCOUNT_PUBLIC_ORIGIN:'https://pilot.example.test/login'}])
    assert.throws(()=>accountConfig({...hosted,...override}))
  assert.throws(()=>accountConfig({ACCOUNT_PUBLIC_ORIGIN:'https://pilot.example.test'}))
})

async function fixture(t, max=4, env={}) {
  const directory=await mkdtemp(join(tmpdir(),'workforce-pilot-'))
  let server, exited, origin
  async function stop(){
    if(server){server.kill();await exited;server=null}
  }
  t.after(async()=>{
    await stop()
    await rm(directory,{recursive:true,force:true})
  })
  async function start(storage=directory){
    await stop()
    server=spawn(process.execPath,['src/account-server.mjs'],{
      env:{...process.env,ACCOUNT_PORT:'0',ACCOUNT_DB:'',ACCOUNT_PUBLIC_ORIGIN:'',RAILWAY_ENVIRONMENT_ID:'',
        ACCOUNT_PILOT_DIR:storage,ACCOUNT_PILOT_LIMIT:String(max),...env},stdio:['ignore','pipe','inherit']
    })
    exited=once(server,'exit')
    const lines=createInterface({input:server.stdout})
    const [line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
    lines.close()
    origin=new URL(line.split(' ').at(-1)).origin
  }
  await start()
  async function request(path,cookie='',data,headers={}){
    const response=await fetch(origin+path,{redirect:'manual',headers:{origin,cookie,...headers},
      ...(data?{method:'POST',body:new URLSearchParams(data)}:{})})
    return {status:response.status,location:response.headers.get('location'),html:await response.text(),
      cookie:response.headers.get('set-cookie')?.split(';')[0],headers:response.headers}
  }
  async function register(username,teamName,extra={}){
    const result=await request('/register','',{...person(username),teamName,password,...extra})
    assert.equal(result.status,303)
    assert.equal(result.location,'/overview')
    return result.cookie
  }
  async function invite(owner,team=1,extra={}){
    const result=await request('/people/invite',owner,{team,...extra})
    assert.equal(result.status,200)
    const code=/data-invite-code dir="ltr" readonly value="([A-Za-z0-9_-]{22})"/.exec(result.html)?.[1]
    assert.ok(code)
    return code
  }
  async function addPerson(owner,username){
    const {status,cookie}=await request('/join','',{...person(username),password,code:await invite(owner)})
    assert.equal(status,303)
    return {cookie,id:await accountId(cookie)}
  }
  const accountId=async cookie=>(await request('/account',cookie)).html.match(/W-[0-9A-F]{16}/)[0]
  return {directory,request,register,invite,addPerson,accountId,restart:start}
}

test('a first-time owner can correct an unavailable alias without adding samples by mistake',async t=>{
  const {request,register}=await fixture(t)
  const login=await request('/login')
  for(const action of ['/register','/join']){
    assert.ok(login.html.includes('href="'+action+'"'))
    const page=await request(action)
    assert.match(page.html,/<html lang="he" dir="rtl">/)
    assert.ok(page.html.includes('method="post" action="'+action+'"'))
  }
  await register('testlead','Example')
  const retry=await request('/register','',{...person('testlead'),teamName:'Reception & Services',password})
  assert.equal(retry.status,400)
  assert.match(retry.html,/role="alert"/)
  assert.ok(!retry.html.includes(password))
  assert.ok(retry.html.includes('value="Reception &amp; Services"'),'team name lost on retry')
  assert.doesNotMatch(retry.html,/name="samples"[^>]*checked/)
  const owner=await register('testlead2','Reception & Services')
  assert.doesNotMatch((await request('/calendar',owner)).html,/משמרת קבלה/)
  assert.match((await request('/overview',owner)).html,/href="\/invite"/)
})

test('four live sessions reflect each appointment, work queue, delegation and revocation',async t=>{
  const {request,register,invite}=await fixture(t)
  const owner=await register('chief','Reception')
  async function add(username){
    const response=await request('/join','',{...person(username),password,code:await invite(owner)})
    assert.equal(response.status,303)
    const {cookie}=response
    const profile=await request('/account',cookie)
    assert.match(profile.html,/עובד/)
    return {cookie,id:profile.html.match(/W-[0-9A-F]{16}/)[0]}
  }
  const manager=await add('lead'),deputy=await add('assistant'),worker=await add('employee')
  const people=(await request('/people',owner)).html
  assert.match(people,/action="\/people\/manager"/)
  assert.match(people,/action="\/people\/deputy"/)
  assert.equal((await request('/people/manager',owner,{team:1,accountId:manager.id,previousManager:''})).status,303)
  assert.equal((await request('/people/deputy',owner,{team:1,accountId:deputy.id})).status,303)
  assert.match((await request('/account',manager.cookie)).html,/מנהל צוות/)
  const profile=(await request('/account',deputy.cookie)).html
  assert.ok(profile.includes('סגן מנהל הצוות'),'deputy account still says employee')
  assert.match((await request('/profile?id='+deputy.id,owner)).html,/סגן מנהל הצוות/)
  const postRequest=async(user,date)=>request('/requests',user.cookie,{start:date,end:date,reason:'Synthetic workshop'})
  const decide=async(user,requestId)=>request('/requests/review',user.cookie,{requestId,decision:'approve'})
  const setRights=async right=>request('/people/permissions',manager.cookie,{team:1,target:'deputy',accountId:deputy.id,...(right?{right}:{})})
  const queue=async user=>{
    const {html}=await request('/overview',user.cookie)
    return Number(html.match(/בקשות לטיפול<\/small><strong>(\d+)<\/strong>/)?.[1])
  }
  assert.equal((await postRequest(worker,'2090-05-11')).status,303)
  assert.equal(await queue(manager),1)
  assert.equal(await queue(deputy),0)
  assert.doesNotMatch((await request('/requests',deputy.cookie)).html,/Synthetic workshop/)
  assert.equal((await decide(deputy,1)).status,400)
  assert.equal((await setRights('approve')).status,400)
  assert.equal((await request('/people/approval',owner,{team:1,accountId:manager.id,enabled:1})).status,303)
  assert.equal((await setRights('approve')).status,303)
  assert.equal(await queue(deputy),1)
  assert.match((await request('/requests',deputy.cookie)).html,/אישור סופי</)
  assert.equal((await postRequest(deputy,'2090-05-13')).status,303)
  assert.equal(await queue(deputy),1)
  assert.equal((await decide(deputy,2)).status,400)
  assert.equal((await decide(deputy,1)).status,303)
  assert.equal(await queue(deputy),0)
  assert.match((await request('/requests',worker.cookie)).html,/מאושרת/)
  assert.equal((await postRequest(worker,'2090-05-15')).status,303)
  assert.equal(await queue(deputy),1)
  assert.equal((await setRights('')).status,303)
  assert.equal(await queue(deputy),0)
  assert.equal((await decide(deputy,3)).status,400)
  assert.equal((await decide(manager,3)).status,303)
  assert.equal((await request('/people/deputy',owner,{team:1,accountId:''})).status,303)
  assert.doesNotMatch((await request('/account',deputy.cookie)).html,/סגן מנהל הצוות/)
})

test('restore reopens both workspaces without reactivating sessions or invitation codes',async t=>{
  const {request,register,restart,directory,invite}=await fixture(t)
  const first=await register('backupone','First team',{samples:'on'})
  await register('backuptwo','Second team')
  const code=await invite(first)
  const snapshot=join(directory,'snapshot')
  assert.equal(await backupPilot(directory,snapshot),2)
  await assert.rejects(backupPilot(directory,snapshot),{code:'EEXIST'})
  await restart(join(snapshot,'verified'))
  assert.equal((await request('/overview',first)).location,'/login')
  assert.equal((await request('/join','',{...person('testuser'),password,code})).status,400)
  for(const [identifier,name] of [['backupone','First team'],['backuptwo','Second team']]){
    const session=await request('/login','',{identifier:identifier+'@example.test',password})
    const result=await request('/people',session.cookie)
    assert.ok(result.html.includes(name))
    if(identifier==='backupone')assert.match((await request('/calendar',session.cookie)).html,/משמרת קבלה/)
  }
})

test('pilot opens from login, creates a private sample roster and persists across restart',async t=>{
  const {request,register,restart,directory}=await fixture(t)
  assert.equal((await request('/')).location,'/login')
  assert.equal((await request('/overview')).location,'/login')
  const login=await request('/login')
  assert.match(login.html,/lang="he" dir="rtl"/)
  assert.match(login.html,/href="\/join"/)
  assert.match(login.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.equal(login.headers.get('cache-control'),'no-store')
  assert.equal(login.headers.get('referrer-policy'),'same-origin')
  assert.equal((await request('/healthz')).html,'ok')
  for(const path of ['/src/account-server.mjs','/directory.sqlite','/workforce-accounts.sqlite','/.git/config','/README.md'])
    assert.equal((await request(path)).status,404)
  const owner=await register('lead1','Workshop',{samples:'on'})
  assert.match((await request('/overview',owner)).html,/מנהל ראשי/)
  const people=(await request('/people',owner)).html
  assert.match(people,/4 חברי צוות/)
  assert.doesNotMatch(people,/people\/preview/)
  assert.match((await request('/calendar',owner)).html,/משמרת קבלה/)
  const account=(await request('/account',owner)).html
  assert.doesNotMatch(account,/identityNumber|personalNumber/)
  const id=account.match(/W-[0-9A-F]{16}/)[0]
  assert.equal((await request('/people/preview',owner,{accountId:id})).status,403)
  assert.equal((await request('/account/profile',owner,{identityNumber:'test'})).status,403)
  assert.equal((await readdir(directory)).filter(name=>name.endsWith('.sqlite')).length,2)
  await restart()
  assert.match((await request('/people',owner)).html,/Workshop/)
  assert.equal((await request('/logout',owner,{})).location,'/login')
  assert.equal((await request('/people',owner)).location,'/login')
  assert.equal((await request('/login','',{identifier:'lead1@example.test',password:'incorrect'})).status,401)
  for(const identifier of [id,'LEAD1@example.test']){
    const session=await request('/login','',{identifier,password})
    assert.equal(session.location,'/overview')
    assert.match((await request('/people',session.cookie)).html,/Workshop/)
  }
})

test('invalid signups do not create files and login throttling does not lock every user',async t=>{
  const {request,register,directory}=await fixture(t)
  const invalid={teamName:'Team',...person('real'),email:'not-an-address',password}
  assert.equal((await request('/register','',invalid)).status,400)
  assert.equal((await request('/register','',{...invalid,...person('invalidpass'),password:'short'})).status,400)
  assert.equal((await request('/register','',{...invalid,...person('badteam'),teamName:''})).status,400)
  assert.deepEqual(await readdir(directory),['directory.sqlite'])
  for(let i=0;i<12;i++)assert.equal((await request('/register','',{...invalid,...person('limited'),password:''})).status,400)
  const blocked=await request('/login','',{identifier:'limited@example.test',password})
  assert.equal(blocked.status,429)
  assert.equal(blocked.headers.get('retry-after'),'60')
  const session=await register('another','<Workshop> & Friends')
  assert.match((await request('/people',session)).html,/&lt;Workshop&gt; &amp; Friends/)
  assert.equal((await request('/register','',{...invalid,firstName:'u'.repeat(8500)})).status,413)
})

test('concurrent workspaces with overlapping numeric IDs stay separate in reads and writes',async t=>{
  const {request,register,invite}=await fixture(t)
  const [a,b]=await Promise.all([register('leadA','FirstCo'),register('leadB','SecondCo')])
  const code=await invite(a)
  const member=await request('/join','',{code,password,...person('workerA'),team:99,role:'owner'})
  assert.equal(member.status,303)
  const memberId=(await request('/account',member.cookie)).html.match(/W-[0-9A-F]{16}/)[0]
  assert.match((await request('/account',member.cookie)).html,/עובד.*FirstCo/s)
  assert.equal((await request('/people/invite',member.cookie,{team:1})).status,403)
  assert.equal((await request('/people/teams',member.cookie,{name:'Blocked'})).status,403)
  assert.equal((await request('/profile?id='+memberId,b)).status,404)
  assert.equal((await request('/people/manager',b,{team:1,accountId:memberId,previousManager:''})).status,400)
  const task={team:1,title:'FirstCo service',mode:'daily',start:'2090-04-05',end:'2090-04-05',fromTime:'08:00',toTime:'12:00'}
  assert.equal((await request('/tasks',a,task)).status,303)
  assert.equal((await request('/tasks/cancel',b,{taskId:1})).status,400)
  const paths=['/people','/tasks','/calendar?date=2090-04-05','/workload?mode=day&date=2090-04-05']
  await Promise.all(Array.from({length:32},async(_,i)=>{
    const owner=i%2?a:b
    const page=await request(paths[(i>>1)%4],owner)
    assert.equal(page.status,200)
    if(owner===a)assert.match(page.html,/FirstCo/)
    else assert.doesNotMatch(page.html,/FirstCo|workera/i)
  }))
  assert.match((await request('/calendar?date=2090-04-05&scope=personal',member.cookie)).html,/FirstCo service/)
  assert.equal((await request('/people/teams',a,{name:'Wrong origin'},{origin:'https://elsewhere.example.test'})).status,403)
})

test('one-use invitations handle replacement, revocation, expiry, a simultaneous join and a full pilot',async t=>{
  const {request,register,invite,directory}=await fixture(t,1)
  const owner=await register('manager1','Pilot')
  const joinBy=(code,username='invitee')=>request('/join','',{code,...person(username),password})
  assert.equal((await request('/register','',{...person('manager2'),teamName:'Other',password})).status,400)
  assert.equal((await joinBy('')).status,400)
  assert.equal((await request('/people/invite',owner,{team:2})).status,400)
  const old=await invite(owner)
  const replaced=await invite(owner)
  assert.equal((await joinBy(old)).status,400)
  assert.equal((await request('/people/revoke',owner,{team:1})).status,303)
  assert.equal((await joinBy(replaced)).status,400)
  const expired=await invite(owner)
  const db=new DatabaseSync(join(directory,'directory.sqlite'))
  try{
    const row=db.prepare('SELECT digest,expires_at FROM invitations').get()
    assert.notEqual(row.digest,expired)
    assert.ok(Math.abs(row.expires_at-Date.now()/1000-86400)<10)
    db.exec('UPDATE invitations SET expires_at=0')
  }finally{db.close()}
  assert.equal((await joinBy(expired)).status,400)
  const archived=await invite(owner)
  assert.equal((await request('/people/teams/archive',owner,{teamId:1})).status,303)
  assert.equal((await request('/people/teams/restore',owner,{teamId:1})).status,303)
  assert.equal((await joinBy(archived)).status,400)
  const code=await invite(owner)
  assert.ok(!(await request('/people',owner)).html.includes(code))
  assert.equal((await joinBy(code,'manager1')).status,400)
  const pair=await Promise.all([joinBy(code,'worker1'),joinBy(code,'worker2')])
  assert.deepEqual(pair.map(r=>r.status).sort(),[303,400])
  assert.equal((await joinBy(code)).status,400)
  assert.match((await request('/people',owner)).html,/אדם אחד בצוות/)
})

test('a team code lets everyone in until it is cancelled, and shows who joined',async t=>{
  const {request,register,invite,directory}=await fixture(t,1)
  const owner=await register('manager1','Pilot',{samples:'on'})
  const joinBy=(code,username)=>request('/join','',{code,...person(username),password})
  const code=await invite(owner,1,{shared:'1'})
  assert.match((await request('/invite',owner)).html,/עדיין אף אחד לא הצטרף/)
  const names=Array.from({length:12},(_,n)=>'soldier'+n)
  const joined=await Promise.all(names.map(name=>joinBy(code,name)))
  assert.deepEqual(joined.map(r=>r.status),Array(12).fill(303))
  assert.equal((await joinBy(code,'soldier3')).status,400)
  const page=(await request('/invite',owner)).html
  assert.match(page,/12 אנשים הצטרפו/)
  for(const name of names)assert.ok(page.includes(`<bdi>${name} Sample</bdi>`))
  assert.ok(!page.includes(code))
  assert.match((await request('/people',owner)).html,/href="\/invite">הזמנה לצוות <span class="status">קוד פעיל/)
  assert.equal((await request('/invite',joined[0].cookie)).location,'/people')
  assert.equal((await request('/people/invite',joined[0].cookie,{team:1,shared:'1'})).status,403)
  // One person's code ends the team code, and the list stays.
  const single=await invite(owner)
  assert.equal((await joinBy(code,'late1')).status,400)
  assert.equal((await joinBy(single,'late1')).status,303)
  assert.equal((await joinBy(single,'late2')).status,400)
  assert.match((await request('/invite',owner)).html,/שבוטל[^]*12 אנשים הצטרפו/)
  const next=await invite(owner,1,{shared:'1'})
  assert.doesNotMatch((await request('/invite',owner)).html,/12 אנשים/)
  assert.equal((await joinBy(next,'late3')).status,303)
  const db=new DatabaseSync(join(directory,'directory.sqlite'))
  try{db.exec('UPDATE invitations SET expires_at=0; UPDATE team_codes SET expires_at=0')}
  finally{db.close()}
  assert.equal((await joinBy(next,'late4')).status,400)
  const fresh=await invite(owner,1,{shared:'1'})
  assert.equal((await request('/people/revoke',owner,{team:1})).location,'/invite')
  assert.equal((await joinBy(fresh,'late5')).status,400)
})

test('a code made before team codes existed still works, once',async t=>{
  const {request,register,invite,directory,restart}=await fixture(t)
  const code=await invite(await register('manager1','Pilot'))
  const db=new DatabaseSync(join(directory,'directory.sqlite'))
  try{db.exec('DROP TABLE team_code_joins; DROP TABLE team_codes')}
  finally{db.close()}
  await restart()
  assert.equal((await request('/join','',{code,...person('soldier'),password})).status,303)
  assert.equal((await request('/join','',{code,...person('soldier2'),password})).status,400)
})

test('a whole team that joins a busy rotation at once gets shifts while pages keep opening',{timeout:120000},async t=>{
  const {request,register,invite,directory}=await fixture(t)
  const owner=await register('chief','Guards',{samples:'on'})
  const day=ahead=>new Date(Date.now()+ahead*86400000).toISOString().slice(0,10)
  const task={team:1,mode:'continuous',start:day(1),end:day(8),fromTime:'07:00',toTime:'07:00',durationMode:'preferred',shiftHours:4}
  for(const more of [{title:'Patrol',headcount:3},{title:'Standby A',headcount:4,standby:1,sleep:1,follows:2},{title:'Standby B',headcount:4,standby:1,sleep:1,follows:3}])
    assert.equal((await request('/tasks',owner,{...task,...more})).status,303)
  const code=await invite(owner,1,{shared:'1'})
  let done=false,slowest=0
  const names=Array.from({length:15},(_,n)=>'soldier'+n)
  const joins=Promise.all(names.map(username=>request('/join','',{code,...person(username),password}))).finally(()=>{done=true})
  while(!done){
    const start=performance.now()
    assert.equal((await request('/calendar',owner)).status,200)
    slowest=Math.max(slowest,performance.now()-start)
  }
  assert.deepEqual((await joins).map(r=>r.status),Array(15).fill(303))
  const space=(await readdir(directory)).find(name=>/^[0-9a-f]{32}\.sqlite$/.test(name))
  const db=new DatabaseSync(join(directory,space),{readOnly:true,timeout:5000})
  // It waits while the site saves, and is closed before the folder is removed, as Windows requires.
  try{
    const ids=db.prepare("SELECT id FROM accounts WHERE first_name LIKE 'soldier%'").all().map(row=>row.id)
    const working=()=>new Set(db.prepare('SELECT people FROM saved_shifts').all().flatMap(row=>JSON.parse(row.people)))
    for(let tries=0;tries<300&&!ids.every(id=>working().has(id));tries++){
      const start=performance.now()
      await request('/calendar',owner)
      slowest=Math.max(slowest,performance.now()-start)
      await new Promise(resolve=>setTimeout(resolve,100))
    }
    assert.equal(ids.length,15)
    assert.ok(ids.every(id=>working().has(id)),'someone who joined has no shifts')
    assert.ok(slowest<2500,`a page waited ${Math.round(slowest)} ms`)
  }finally{db.close()}
})

test('a blank workspace can appoint a manager and complete the leave and event cycles',async t=>{
  const {request,register,invite}=await fixture(t)
  const owner=await register('chief','Workshop')
  const add=async username=>{
    const {cookie}=await request('/join','',{...person(username),password,code:await invite(owner)})
    const id=(await request('/account',cookie)).html.match(/W-[0-9A-F]{16}/)[0]
    return {cookie,id}
  }
  const lead=await add('leader'), employee=await add('worker')
  assert.equal((await request('/people/manager',owner,{accountId:lead.id,team:1,previousManager:''})).status,303)
  assert.equal((await request('/requests',employee.cookie,{start:'2090-04-05',end:'2090-04-06',reason:'Test course'})).status,303)
  assert.equal((await request('/requests/review',lead.cookie,{requestId:1,decision:'forward'})).status,303)
  assert.equal((await request('/requests/review',owner,{requestId:1,decision:'approve'})).status,303)
  assert.match((await request('/overview',owner)).html,/נעדרים היום<\/small><strong>0/)
  const ownerId=(await request('/account',owner)).html.match(/W-[0-9A-F]{16}/)[0]
  const event={team:1,title:'Workshop meeting',start:'2090-04-07',end:'2090-04-07',fromTime:'10:00',toTime:'12:00',audience:'selected',participant:employee.id,inviteOwner:ownerId,needed:2}
  assert.equal((await request('/events',lead.cookie,event)).status,303)
  for(const cookie of [owner,employee.cookie])assert.match((await request('/activity-alerts',cookie)).html,/זימונים שממתינים/)
  const reply=(cookie,answer)=>request('/notifications/reply',cookie,{eventId:1,answer})
  assert.equal((await reply(owner,'declined')).status,303)
  assert.equal((await reply(employee.cookie,'accepted')).status,303)
  assert.equal((await reply(employee.cookie,'declined')).status,400)
  assert.match((await request('/notifications',lead.cookie)).html,/אישור השתתפות.*worker/)
  const personal='/calendar?mode=day&date=2090-04-07&scope=personal'
  assert.doesNotMatch((await request(personal,owner)).html,/Workshop meeting/)
  assert.match((await request(personal,employee.cookie)).html,/Workshop meeting/)
  assert.match((await request('/workload?mode=day&date=2090-04-07',employee.cookie)).html,/פעילות חד־פעמית/)
})

test('simultaneous approve and reject cannot replace a committed decision',async t=>{
  const {register,invite,request}=await fixture(t)
  const owner=await register('officelead','Test office')
  const joinTeam=async username=>(await request('/join','',{...person(username),password,code:await invite(owner)})).cookie
  const manager=await joinTeam('manager')
  const employee=await joinTeam('employee')
  const accountId=(await request('/account',manager)).html.match(/W-[0-9A-F]{16}/)[0]
  assert.equal((await request('/people/manager',owner,{accountId,team:1,previousManager:''})).status,303)
  assert.equal((await request('/requests',employee,{start:'2090-05-05',end:'2090-05-06',reason:'Test course'})).status,303)
  assert.equal((await request('/requests/review',manager,{requestId:1,decision:'forward'})).status,303)
  const decisions=await Promise.all(['approve','reject'].map(decision=>request('/requests/review',owner,{requestId:1,decision})))
  assert.deepEqual(decisions.map(r=>r.status).sort(),[303,400])
  const result=await request('/requests',employee)
  assert.match(result.html,decisions[0].status===303?/מאושרת/:/נדחתה/)
})

test('a removed person loses access at once and an owner can restore them',async t=>{
  const {request,register,addPerson,accountId,invite}=await fixture(t)
  const owner=await register('chief','Office',{samples:'on'})
  const other=await register('stranger','Elsewhere')
  const worker=await addPerson(owner,'worker')
  const remove=(cookie,id)=>request('/people/remove',cookie,{accountId:id})
  assert.equal((await remove(worker.cookie,await accountId(owner))).status,403)
  assert.equal((await remove(other,worker.id)).status,400)
  assert.equal((await remove(owner,await accountId(owner))).status,400)
  assert.match((await request(`/profile?id=${worker.id}&confirm=remove`,owner)).html,/action="\/people\/remove"/)
  assert.equal((await remove(owner,worker.id)).status,303)

  assert.equal((await request('/overview',worker.cookie)).location,'/login')
  for(const identifier of ['worker@example.test',worker.id])
    assert.equal((await request('/login','',{identifier,password})).status,401)
  assert.match((await request('/people',owner)).html,/אנשים שהוסרו מהארגון.*worker/s)
  assert.match((await request('/profile?id='+worker.id,owner)).html,/האדם הוסר מהארגון/)
  assert.equal((await request('/people/assign',owner,{accountId:worker.id,team:1,role:'employee'})).status,400)
  assert.match((await request('/join','',{...person('worker'),password,code:await invite(owner)})).html,/לשחזר אותו/)

  assert.equal((await request('/people/restore',owner,{accountId:worker.id})).status,303)
  assert.equal((await request('/overview',worker.cookie)).location,'/login','an old session came back')
  assert.equal((await request('/login','',{identifier:'worker@example.test',password})).status,303)
  assert.equal((await request('/people/assign',owner,{accountId:worker.id,team:1,role:'employee'})).status,303)

  // The address is free for an account elsewhere. The old account can then no longer be restored.
  await remove(owner,worker.id)
  await register('worker','New place')
  assert.equal((await request('/people/restore',owner,{accountId:worker.id})).status,400)
})

test('owners can share the role, hand it over, and never leave the organization without one',async t=>{
  const {request,register,addPerson,accountId}=await fixture(t)
  const owner=await register('chief','Office',{samples:'on'}),ownerId=await accountId(owner)
  const second=await addPerson(owner,'second')
  const appoint=(cookie,id,extra={})=>request('/people/owners/appoint',cookie,{accountId:id,...extra})
  const release=(cookie,id)=>request('/people/owners/release',cookie,{accountId:id})
  assert.equal((await appoint(second.cookie,second.id)).status,403)
  assert.equal((await release(owner,ownerId)).status,400)
  // A sample employee has no login and could not run the organization.
  const people=(await request('/people',owner)).html
  assert.ok(people.split('id="owners"')[1].includes(second.id))
  const sample=[...people.matchAll(/profile\?id=(W-[0-9A-F]{16})/g)].map(match=>match[1]).find(id=>![ownerId,second.id].includes(id))
  assert.equal((await appoint(owner,sample)).status,400)
  assert.equal((await appoint(owner,second.id)).status,303)
  for(const cookie of [owner,second.cookie])assert.equal((await request('/people/teams',cookie,{name:'Team '+cookie.slice(-5)})).status,303)
  assert.equal((await request('/people/remove',second.cookie,{accountId:ownerId})).status,400)
  assert.equal((await release(second.cookie,ownerId)).status,303)
  assert.equal((await request('/people/teams',owner,{name:'Blocked'})).status,403)
  assert.equal((await appoint(second.cookie,ownerId,{transfer:'1'})).location,'/overview')
  assert.equal((await request('/people/teams',second.cookie,{name:'Blocked'})).status,403)
  assert.equal((await request('/people/teams',owner,{name:'Allowed'})).status,303)
})

test('without email delivery an owner can issue one password link and people can update their account',async t=>{
  const {request,register,addPerson,accountId}=await fixture(t)
  const owner=await register('chief','Office'),worker=await addPerson(owner,'worker'),other=await register('stranger','Elsewhere')
  assert.match((await request('/forgot')).html,/בקשו מהמנהל הראשי/)
  assert.equal((await request('/people/reset-link',other,{accountId:worker.id})).status,400)
  assert.equal((await request('/people/reset-link',owner,{accountId:await accountId(owner)})).status,400)
  const issued=await request('/people/reset-link',owner,{accountId:worker.id})
  const token=issued.html.match(/\/link\?token=([\w-]{43})/)[1]
  assert.ok(!(await request('/profile?id='+worker.id,owner)).html.includes(token))
  assert.match((await request('/link?token='+token)).html,/סיסמה חדשה/)
  assert.equal((await request('/link','',{token,password:'short'})).status,400)
  const changed=await request('/link','',{token,password:'another-synthetic-pass'})
  assert.equal(changed.location,'/overview')
  assert.equal((await request('/link','',{token,password:'third-synthetic-pass'})).status,400)
  assert.equal((await request('/overview',worker.cookie)).location,'/login')
  assert.equal((await request('/login','',{identifier:'worker@example.test',password})).status,401)

  let cookie=changed.cookie
  assert.equal((await request('/account/name',cookie,{firstName:'Dana',lastName:'<Levi>'})).status,303)
  assert.match((await request('/people',owner)).html,/Dana &lt;Levi&gt;/)
  const next={current:'another-synthetic-pass',password:'fourth-synthetic-pass'}
  assert.equal((await request('/account/password',cookie,{...next,current:'wrong'})).status,400)
  const renewed=await request('/account/password',cookie,next)
  assert.equal(renewed.location,'/account?saved=password')
  assert.equal((await request('/overview',cookie)).location,'/login')
  cookie=renewed.cookie
  const email=(address,current=next.password)=>request('/account/email',cookie,{email:address,current})
  assert.equal((await email('new@example.test','wrong')).status,400)
  assert.equal((await email('chief@example.test')).status,400)
  assert.equal((await email('new@example.test')).status,303)
  assert.equal((await request('/login','',{identifier:'new@example.test',password:next.password})).status,303)
  assert.equal((await request('/login','',{identifier:'worker@example.test',password:next.password})).status,401)
})

test('with email delivery an address is confirmed before the account exists and recovers the password',async t=>{
  const sent=[]
  let failing=false
  const provider=createServer(async(req,res)=>{
    let body=''
    for await(const chunk of req)body+=chunk
    if(!failing)sent.push({key:req.headers['api-key'],...JSON.parse(body)})
    res.writeHead(failing?500:201,{'content-type':'application/json'}).end('{}')
  }).listen(0,'127.0.0.1')
  await once(provider,'listening')
  t.after(()=>provider.close())
  const {request,invite,directory}=await fixture(t,4,{ACCOUNT_MAIL_KEY:'synthetic-key',ACCOUNT_MAIL_FROM:'sender@example.test',
    ACCOUNT_MAIL_ENDPOINT:`http://127.0.0.1:${provider.address().port}/`})
  const received=async count=>{
    for(let i=0;i<100&&sent.length<count;i++)await new Promise(done=>setTimeout(done,20))
    assert.equal(sent.length,count)
    return sent.at(-1)
  }
  const tokenIn=mail=>mail.htmlContent.match(/token=([\w-]{43})/)?.[1]
  const signup={...person('chief'),teamName:'Office',password}
  failing=true
  assert.equal((await request('/register','',signup)).status,502)
  failing=false
  const waiting=await request('/register','',signup)
  assert.equal(waiting.status,200)
  assert.equal(waiting.cookie,undefined)
  const mail=await received(1),token=tokenIn(mail)
  assert.equal(mail.key,'synthetic-key')
  assert.deepEqual(mail.to,[{email:'chief@example.test'}])
  assert.equal((await request('/login','',{identifier:'chief@example.test',password})).status,401)
  // Opening the link does nothing, so a mail scanner cannot use it up.
  for(let i=0;i<2;i++)assert.equal((await request('/link?token='+token)).status,200)
  assert.deepEqual((await readdir(directory)).filter(name=>name.endsWith('.sqlite')),['directory.sqlite'])
  const uses=await Promise.all([1,2].map(()=>request('/link','',{token})))
  assert.deepEqual(uses.map(r=>r.status).sort(),[303,400])
  const owner=uses.find(r=>r.status===303).cookie
  assert.match((await request('/account',owner)).html,/chief@example\.test<\/bdi> · מאומת/)

  // The page is the same for an address that already has an account.
  const again=await request('/register','',{...signup,teamName:'Copy'})
  assert.equal(again.html,waiting.html)
  assert.equal(tokenIn(await received(2)),undefined)

  const unknown=await request('/forgot','',{email:'nobody@example.test'})
  const known=await request('/forgot','',{email:'chief@example.test'})
  assert.equal(known.html,unknown.html)
  const reset=tokenIn(await received(3))
  // The limit for one address covers every kind of message.
  await request('/forgot','',{email:'chief@example.test'})
  await request('/forgot','',{email:'chief@example.test'})
  await new Promise(done=>setTimeout(done,200))
  assert.ok(sent.length<=4)
  assert.equal((await request('/link','',{token:reset,password:'another-synthetic-pass'})).status,303)
  assert.equal((await request('/overview',owner)).location,'/login')
  const session=(await request('/login','',{identifier:'chief@example.test',password:'another-synthetic-pass'})).cookie

  // An invited person joins only after confirming, and an owner cannot take over a verified account.
  const code=await invite(session)
  const before=sent.length
  assert.equal((await request('/join','',{...person('worker'),password,code})).status,200)
  const joined=await request('/link','',{token:tokenIn(await received(before+1))})
  assert.equal(joined.status,303)
  const id=(await request('/account',joined.cookie)).html.match(/W-[0-9A-F]{16}/)[0]
  assert.equal((await request('/people/reset-link',session,{accountId:id})).status,400)

  assert.equal((await request('/account/email',joined.cookie,{email:'moved@example.test',current:password})).location,'/account?saved=sent')
  assert.doesNotMatch((await request('/account',joined.cookie)).html,/<bdi>moved@/)
  assert.equal((await request('/link','',{token:tokenIn(await received(before+2))})).status,303)
  assert.match((await request('/account',joined.cookie)).html,/<bdi>moved@example\.test<\/bdi> · מאומת/)
})

test('accounts created before email sign-in keep their username, history and owner',async t=>{
  const {directory,request,register,restart,accountId}=await fixture(t)
  const owner=await register('chief','Office'),id=await accountId(owner)
  const file=(await readdir(directory)).find(name=>/^[0-9a-f]{32}\.sqlite$/.test(name))
  await restart()
  const old=new DatabaseSync(join(directory,'directory.sqlite')),space=new DatabaseSync(join(directory,file))
  try{
    old.exec(`UPDATE logins SET username='oldlead'; DROP TABLE account_links; DROP INDEX login_email;
      ALTER TABLE logins DROP COLUMN email; ALTER TABLE logins DROP COLUMN verified_at; ALTER TABLE logins DROP COLUMN removed_at`)
    space.exec(`DROP VIEW all_workspace_notices; DROP VIEW workspace_notices; DROP TABLE workspace_owner;
      CREATE TABLE workspace_owner (singleton INTEGER PRIMARY KEY CHECK(singleton=1), account_id TEXT UNIQUE NOT NULL REFERENCES accounts(id));
      INSERT INTO workspace_owner VALUES (1,'${id}')`)
  }finally{old.close();space.close()}
  await restart()
  const session=await request('/login','',{identifier:'OldLead',password})
  assert.equal(session.status,303)
  assert.match((await request('/account',session.cookie)).html,/oldlead.*לחשבון אין אימייל/s)
  assert.equal((await request('/people/teams',session.cookie,{name:'Second team'})).status,303)
  assert.equal((await request('/account/email',session.cookie,{email:'lead@example.test',current:password})).status,303)
  assert.equal((await request('/login','',{identifier:'lead@example.test',password})).status,303)
})

test('an owner opens a team of their own, appoints a deputy and approves its requests in one step',async t=>{
  const {request,register,invite}=await fixture(t)
  const owner=await register('chief','Reception')
  assert.match((await request('/people',owner)).html,/פתיחת צוות בניהולי/)
  assert.equal((await request('/people/teams',owner,{name:'Office',lead:'1'})).status,303)
  const page=(await request('/people',owner)).html
  assert.doesNotMatch(page,/פתיחת צוות בניהולי/)
  assert.match(page,/Office<\/strong><small>מנהל · chief/)
  assert.match((await request('/overview',owner)).html,/מנהל ראשי · Office/)
  const add=async username=>{
    const {cookie}=await request('/join','',{...person(username),password,code:await invite(owner,2)})
    return {cookie,id:(await request('/account',cookie)).html.match(/W-[0-9A-F]{16}/)[0]}
  }
  const aide=await add('aide'),clerk=await add('clerk')
  assert.equal((await request('/people/deputy',owner,{team:2,accountId:aide.id})).status,303)
  assert.match((await request('/people?panel=permissions',owner)).html,/בניהול ישיר של המנהל הראשי.*סגן · aide/s)
  assert.match((await request('/people',clerk.cookie)).html,/מנהל · chief/)
  assert.equal((await request('/requests',clerk.cookie,{start:'2090-05-05',end:'2090-05-06',reason:'Test course'})).status,303)
  assert.match((await request('/overview',owner)).html,/בקשות לטיפול<\/small><strong>1/)
  assert.match((await request('/requests',owner)).html,/value="approve">אישור<\/button>/)
  assert.equal((await request('/requests/review',owner,{requestId:1,decision:'approve'})).status,303)
  assert.match((await request('/requests',clerk.cookie)).html,/מאושרת/)
  for(const path of ['/calendar?scope=team-2','/tasks?new=1','/workload','/events','/profile?id='+clerk.id])assert.equal((await request(path,owner)).status,200)
})

test('a team larger than the limit on failed attempts joins with one code within a minute',{timeout:60000},async t=>{
  const {request,register,invite}=await fixture(t),code=await invite(await register('biglead','Big'),1,{shared:1})
  const waiting=Array.from({length:130},(_,index)=>'member'+index),statuses=[]
  // The count starts again every minute, so all of them have to fit in less than that.
  await Promise.all(Array.from({length:8},async()=>{
    for(let username=waiting.pop();username;username=waiting.pop())statuses.push((await request('/join','',{...person(username),code,password})).status)
  }))
  assert.equal(statuses.filter(status=>status===303).length,130)
  // Wrong passwords still run into the limit.
  const wrong=[]
  for(let index=0;index<13;index++)wrong.push((await request('/login','',{identifier:'member1',password:'not-the-password'})).status)
  assert.equal(wrong.at(-1),429)
})
