import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { backupPilot } from '../src/backup-pilot.mjs'
import { accountConfig } from '../src/account-config.mjs'

const password='synthetic-pilot-pass'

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

async function fixture(t, max=4) {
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
        ACCOUNT_PILOT_DIR:storage,ACCOUNT_PILOT_LIMIT:String(max)},stdio:['ignore','pipe','inherit']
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
    const result=await request('/register','',{username,teamName,password,...extra})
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
  return {directory,request,register,invite,restart:start}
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
  const retry=await request('/register','',{username:'testlead',teamName:'Reception & Services',password})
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
    const response=await request('/join','',{username,password,code:await invite(owner)})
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
  assert.equal((await request('/join','',{username:'testuser',password,code})).status,400)
  for(const [identifier,name] of [['backupone','First team'],['backuptwo','Second team']]){
    const session=await request('/login','',{identifier,password})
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
  assert.doesNotMatch(account,/identityNumber|personalNumber|@example.test/)
  const id=account.match(/W-[0-9A-F]{16}/)[0]
  assert.equal((await request('/people/preview',owner,{accountId:id})).status,403)
  assert.equal((await request('/account/profile',owner,{identityNumber:'test'})).status,403)
  assert.equal((await readdir(directory)).filter(name=>name.endsWith('.sqlite')).length,2)
  await restart()
  assert.match((await request('/people',owner)).html,/Workshop/)
  assert.equal((await request('/logout',owner,{})).location,'/login')
  assert.equal((await request('/people',owner)).location,'/login')
  assert.equal((await request('/login','',{identifier:'lead1',password:'incorrect'})).status,401)
  for(const identifier of [id,'LEAD1']){
    const session=await request('/login','',{identifier,password})
    assert.equal(session.location,'/overview')
    assert.match((await request('/people',session.cookie)).html,/Workshop/)
  }
})

test('invalid signups do not create files and login throttling does not lock every user',async t=>{
  const {request,register,directory}=await fixture(t)
  const invalid={teamName:'Team',username:'real@example.test',password}
  assert.equal((await request('/register','',invalid)).status,400)
  assert.equal((await request('/register','',{...invalid,username:'invalidpass',password:'short'})).status,400)
  assert.equal((await request('/register','',{...invalid,username:'badteam',teamName:''})).status,400)
  assert.deepEqual(await readdir(directory),['directory.sqlite'])
  for(let i=0;i<12;i++)assert.equal((await request('/register','',{...invalid,username:'limited',password:''})).status,400)
  const blocked=await request('/login','',{identifier:'limited',password})
  assert.equal(blocked.status,429)
  assert.equal(blocked.headers.get('retry-after'),'60')
  const session=await register('another','<Workshop> & Friends')
  assert.match((await request('/people',session)).html,/&lt;Workshop&gt; &amp; Friends/)
  assert.equal((await request('/register','',{...invalid,username:'u'.repeat(8500)})).status,413)
})

test('concurrent workspaces with overlapping numeric IDs stay separate in reads and writes',async t=>{
  const {request,register,invite}=await fixture(t)
  const [a,b]=await Promise.all([register('leadA','FirstCo'),register('leadB','SecondCo')])
  const code=await invite(a)
  const member=await request('/join','',{code,password,username:'workerA',team:99,role:'owner'})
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
  const joinBy=(code,username='invitee')=>request('/join','',{code,username,password})
  assert.equal((await request('/register','',{username:'manager2',teamName:'Other',password})).status,400)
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
  const joinBy=(code,username)=>request('/join','',{code,username,password})
  const code=await invite(owner,1,{shared:'1'})
  assert.match((await request('/invite',owner)).html,/עדיין אף אחד לא הצטרף/)
  const names=Array.from({length:12},(_,n)=>'soldier'+n)
  const joined=await Promise.all(names.map(name=>joinBy(code,name)))
  assert.deepEqual(joined.map(r=>r.status),Array(12).fill(303))
  assert.equal((await joinBy(code,'soldier3')).status,400)
  const page=(await request('/invite',owner)).html
  assert.match(page,/12 אנשים הצטרפו/)
  for(const name of names)assert.ok(page.includes(`<bdi>${name}</bdi>`))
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
  assert.equal((await request('/join','',{code,username:'soldier',password})).status,303)
  assert.equal((await request('/join','',{code,username:'soldier2',password})).status,400)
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
  const joins=Promise.all(names.map(username=>request('/join','',{code,username,password}))).finally(()=>{done=true})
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
    const {cookie}=await request('/join','',{username,password,code:await invite(owner)})
    const id=(await request('/account',cookie)).html.match(/W-[0-9A-F]{16}/)[0]
    return {cookie,id}
  }
  const lead=await add('leader'), employee=await add('worker')
  assert.equal((await request('/people/manager',owner,{accountId:lead.id,team:1,previousManager:''})).status,303)
  assert.equal((await request('/requests',employee.cookie,{start:'2090-04-05',end:'2090-04-06',reason:'Test course'})).status,303)
  assert.equal((await request('/requests/review',lead.cookie,{requestId:1,decision:'forward'})).status,303)
  assert.equal((await request('/requests/review',owner,{requestId:1,decision:'approve'})).status,303)
  assert.match((await request('/overview',owner)).html,/נעדרים היום<\/small><strong>0/)
  const event={team:1,title:'Workshop meeting',start:'2090-04-07',end:'2090-04-07',fromTime:'10:00',toTime:'12:00',audience:'selected',participant:employee.id,inviteOwner:'1',needed:2}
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
  const joinTeam=async username=>(await request('/join','',{username,password,code:await invite(owner)})).cookie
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
    const {cookie}=await request('/join','',{username,password,code:await invite(owner,2)})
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
    for(let username=waiting.pop();username;username=waiting.pop())statuses.push((await request('/join','',{username,code,password})).status)
  }))
  assert.equal(statuses.filter(status=>status===303).length,130)
  // Wrong passwords still run into the limit.
  const wrong=[]
  for(let index=0;index<13;index++)wrong.push((await request('/login','',{identifier:'member1',password:'not-the-password'})).status)
  assert.equal(wrong.at(-1),429)
})
