// Situations found by running thousands of random changes and many people at once.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scryptSync } from 'node:crypto'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { openStore } from '../src/data/store.mjs'
import { assistantChanges } from '../src/assistant-changes.mjs'
import { checkLeaves } from '../src/leave-check.mjs'
import { localNow } from '../src/saved-shifts.mjs'
import { planShifts } from '../src/shift-optimizer.mjs'

const password='under-pressure',hour=3600000
const data=values=>{
  const form=new URLSearchParams()
  for(const [key,value] of Object.entries(values))for(const one of [value].flat())form.append(key,one)
  return form
}
function team(t,{people,path=':memory:',clock}) {
  const db=openAccountDatabase(path),verifier=scryptSync(password,'aa',64).toString('hex')
  const add=id=>db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,`${id}@example.test`,id,'Sample','aa',verifier)
  db.exec('BEGIN')
  add('owner')
  add('manager')
  db.exec("INSERT INTO workspace_owner VALUES (1,'owner');INSERT INTO account_teams VALUES(1,'Guards');INSERT INTO account_memberships VALUES('manager',1,'manager')")
  const crew=Array.from({length:people},(_,n)=>'crew'+String(n).padStart(4,'0'))
  for(const id of crew){
    add(id)
    db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  }
  db.exec('COMMIT')
  return {db,crew,w:accountWorkspace(db,clock)}
}
const day=ahead=>new Date(localNow()+ahead*24*hour).toISOString().slice(0,10)
const rotation=(w,start,end)=>{
  const task={team:1,mode:'continuous',start,end,fromTime:'07:00',toTime:'07:00',durationMode:'preferred',shiftHours:4}
  const create=more=>assert.equal(w.createTask('owner',w.context('owner'),data({...task,...more})),undefined)
  create({title:'Patrol',headcount:3})
  create({title:'Standby A',headcount:4,standby:1,sleep:1,follows:1})
  create({title:'Standby B',headcount:4,standby:1,sleep:1,follows:2})
}
function leave(w,id,start,end,times={}) {
  assert.equal(w.submitRequest(id,w.context(id),data({start,end,reason:'Test',...times})),undefined)
  return w.requests(id,w.context(id))[0].id
}

test('a shift for which the whole team is away stays open, and the change is still saved',t=>{
  const clock=Date.parse('2090-04-01T06:00:00Z'),{db,w,crew}=team(t,{people:3,clock:()=>clock}),owner=()=>w.context('owner')
  t.after(()=>db.close())
  const task={team:1,mode:'continuous',start:'2090-04-02',end:'2090-04-05',fromTime:'08:00',toTime:'08:00',durationMode:'preferred',shiftHours:4,headcount:1}
  assert.equal(w.createTask('owner',owner(),data({...task,title:'Gate'})),undefined)
  assert.equal(w.createTask('owner',owner(),data({...task,title:'Standby',standby:1,sleep:1,follows:1})),undefined)
  for(const id of crew){
    const request=leave(w,id,'2090-04-03','2090-04-03')
    db.prepare("UPDATE account_requests SET status='final' WHERE id=?").run(request)
    const effect=w.leaveEffect('owner',owner(),w.requests('owner',owner()).find(row=>row.id===request))
    assert.equal(w.decide('owner',owner(),data({requestId:request,decision:'approve',confirmed:effect.token})),undefined)
  }
  const during=w.savedShifts(owner(),{from:'2090-04-03',end:'2090-04-03'})
  assert.ok(during.length&&during.every(shift=>shift.missing===1&&!shift.people.length))
  assert.ok(w.savedShifts(owner(),{from:'2090-04-05'}).some(shift=>shift.people.length))
})

test('a request whose time passed without a decision does not break the check of another one',t=>{
  let clock=Date.parse('2090-04-02T05:00:00Z')
  const {db,w,crew}=team(t,{people:6,clock:()=>clock}),owner=()=>w.context('owner')
  t.after(()=>db.close())
  leave(w,crew[0],'2090-04-02','2090-04-02')
  const open=leave(w,crew[1],'2090-04-02','2090-04-04')
  db.exec("UPDATE account_requests SET status='final'")
  clock+=24*hour
  assert.deepEqual(w.missingChecks().map(job=>job.ids),[[open]])
  const effect=w.leaveEffect('owner',owner(),w.requests('owner',owner()).find(row=>row.id===open))
  assert.equal(effect.others,0)
  assert.equal(effect.unsure,undefined)
})

test('a shift that started stays as it was when the clock goes back an hour',t=>{
  // On 25 October 2026 the clock in Israel goes from 02:00 back to 01:00.
  let clock=Date.parse('2026-10-24T20:00:00Z')
  const {db,w,crew}=team(t,{people:4,clock:()=>clock}),owner=()=>w.context('owner')
  t.after(()=>db.close())
  assert.equal(w.createTask('owner',owner(),data({team:1,title:'Night',mode:'daily',start:'2026-10-25',end:'2026-10-26',fromTime:'01:30',toTime:'04:30',headcount:1,durationMode:'preferred',shiftHours:3})),undefined)
  clock=Date.parse('2026-10-24T22:45:00Z')
  const [started]=w.savedShifts(owner())
  assert.ok(started.locked)
  let last=0
  for(let at=clock;at<clock+3*hour;at+=10*60000){
    assert.ok(localNow(at)>=last)
    last=localNow(at)
  }
  clock=Date.parse('2026-10-24T23:10:00Z')
  assert.ok(w.savedShifts(owner())[0].locked)
  assert.equal(w.moment(),'2026-10-25T01:59')
  clock=Date.parse('2026-10-25T00:00:00Z')
  assert.equal(w.moment(),'2026-10-25T02:00')
  assert.ok(crew.includes(started.people[0].id))
})

test('a busy computer makes the same plan, so an approval matches its warning',t=>{
  // Too few people for these tasks, so the planner compares many shift lengths.
  const tasks=[1,2].map(id=>({id,team_id:1,title:'Task '+id,start_date:'2090-04-02',end_date:'2090-04-06',start_time:'00:00',end_time:'22:00',headcount:id,ceiling_minutes:480}))
  const people=Array.from({length:7},(_,n)=>({id:'crew'+n,role:'employee',team_id:1}))
  const away=['crew3','crew4'].map(account_id=>({account_id,start_date:'2090-04-03',end_date:'2090-04-05'}))
  const plan=()=>planShifts(tasks,people,away,'2090-04-06').map(shift=>[shift.task.id,shift.start,shift.stop,shift.people.map(({id})=>id).join()].join(':'))
  const quiet=plan()
  // Every look at the clock finds that another ten seconds have passed.
  let now=performance.now()
  const clock=t.mock.method(performance,'now',()=>now+=10000),busy=plan()
  clock.mock.restore()
  assert.deepEqual(busy,quiet)
})

// A site on a database in a file, with people signed in.
async function site(t,people) {
  const folder=mkdtempSync(join(tmpdir(),'under-pressure-')),path=join(folder,'accounts.sqlite'),{db,w,crew}=team(t,{people,path})
  let server,errors=''
  t.after(async()=>{
    if(server){const end=once(server,'exit');server.kill();await end}
    db.close()
    rmSync(folder,{recursive:true,force:true,maxRetries:20,retryDelay:100})
  })
  async function open() {
    const port=20000+Math.floor(Math.random()*20000),origin=`http://127.0.0.1:${port}`
    server=spawn(process.execPath,['src/account-server.mjs'],{env:{...process.env,ACCOUNT_DB:path,ACCOUNT_PORT:String(port),ACCOUNT_LOG_LEVEL:'error'},stdio:['ignore','ignore','pipe']})
    server.stderr.on('data',text=>errors+=text)
    for(let tries=0;;tries++){
      try{await fetch(origin+'/healthz');break}
      catch(error){if(tries>100)throw Error(errors||error.message);await new Promise(resolve=>setTimeout(resolve,100))}
    }
    return async id=>{
      const send=(url,fields,cookie='')=>fetch(origin+url,{method:'POST',redirect:'manual',headers:{origin,cookie,'content-type':'application/x-www-form-urlencoded'},body:data(fields)})
      const cookie=(await send('/login',{identifier:`${id}@example.test`,password})).headers.getSetCookie()[0].split(';')[0]
      return {post:(url,fields)=>send(url,fields,cookie),get:async url=>(await fetch(origin+url,{headers:{cookie}})).text()}
    }
  }
  return {db,w,crew,path,open,errors:()=>errors}
}

test('many changes in one team at once are all saved while pages keep opening',{timeout:120000},async t=>{
  const {db,w,crew,open,errors}=await site(t,14)
  rotation(w,day(1),day(8))
  for(const [n,id] of crew.slice(0,3).entries())assert.equal(w.createEvent('manager',w.context('manager'),
    data({team:1,title:'Drill '+n,start:day(12),end:day(12),fromTime:'10:00',toTime:'11:00',audience:'selected',participant:id})),undefined)
  const signIn=await open(),manager=await signIn('manager'),owner=await signIn('owner'),soldiers=[]
  for(const id of crew.slice(0,3))soldiers.push(await signIn(id))
  await manager.get('/calendar')
  const invites=db.prepare('SELECT event_id FROM event_participants ORDER BY event_id').all().map(row=>row.event_id)
  let done=false,slowest=0
  const changes=Promise.all([
    manager.post('/workload/replan',{team:1}),
    owner.post('/tasks/staffing',{taskId:1,headcount:2}),
    owner.post('/tasks',{team:1,title:'Desk',mode:'daily',start:day(3),end:day(4),fromTime:'09:00',toTime:'11:00',headcount:1,durationMode:'preferred',shiftHours:2}),
    ...soldiers.map((soldier,n)=>soldier.post('/notifications/reply',{eventId:invites[n],answer:'accepted'}))
  ]).finally(()=>{done=true})
  while(!done){
    const start=performance.now()
    await soldiers[0].get('/calendar')
    slowest=Math.max(slowest,performance.now()-start)
  }
  assert.deepEqual((await changes).map(answer=>answer.status),Array(6).fill(303))
  assert.equal(db.prepare("SELECT count(*) AS n FROM event_replies WHERE status='accepted'").get().n,3)
  assert.equal(db.prepare('SELECT headcount FROM account_task_staffing WHERE task_id=1').get().headcount,2)
  assert.ok(w.savedShifts({role:'owner'}).some(shift=>shift.task.title==='Desk'))
  assert.ok(slowest<1500,`a page waited ${Math.round(slowest)} ms`)
  assert.equal(errors(),'')
})

test('an activity can name a whole team of 1,000, and a visitor without an account cannot send that much',{timeout:120000},async t=>{
  const {db,crew,open}=await site(t,1000),signIn=await open(),owner=await signIn('owner')
  const activity={team:1,title:'Parade',start:day(3),end:day(3),fromTime:'10:00',toTime:'11:00',audience:'selected',participant:crew,mandatory:crew}
  assert.equal((await owner.post('/events',activity)).status,303)
  assert.equal(db.prepare('SELECT count(*) AS n FROM event_participants').get().n,1000)
  const form=await fetch((await owner.post('/events',activity)).url.replace('/events','/login'),{method:'POST',redirect:'manual',
    headers:{origin:new URL((await owner.post('/logout',{})).url).origin,'content-type':'application/x-www-form-urlencoded'},body:'password='+'a'.repeat(9000)})
  assert.equal(form.status,413)
})

test('stopping an outdated check does not stop the work that comes after it',async t=>{
  const {w,crew,path}=await site(t,14)
  rotation(w,day(1),day(8))
  const request=leave(w,crew[0],day(3),day(4))
  // More checks than threads, so that some wait for the first one to end.
  const stop=new AbortController(),outdated=Array.from({length:3},()=>checkLeaves(path,[request],Date.now(),{signal:stop.signal}).catch(()=>null))
  const wanted=Array.from({length:4},()=>checkLeaves(path,[request],Date.now()))
  await new Promise(resolve=>setTimeout(resolve,200))
  // The first ones finish while this thread is busy, so the stop comes when their answers are already on the way.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2500)
  stop.abort()
  for(const answer of await Promise.all(wanted))assert.ok(answer.effect)
  await Promise.all(outdated)
})

test('team 2 comes before team 10, also in the list of people',t=>{
  const {db,w}=team(t,{people:1})
  for(const [id,name] of [[2,'צוות 10'],[3,'צוות 2'],[4,'צוות 1']]){
    db.prepare('INSERT INTO account_teams VALUES (?,?)').run(id,name)
    db.prepare("INSERT INTO accounts VALUES (?,?,?,'Sample','aa','bb')").run('of'+id,`of${id}@example.test`,'of'+id)
    db.prepare("INSERT INTO account_memberships VALUES (?,?,'employee')").run('of'+id,id)
  }
  const order=['צוות 1','צוות 2','צוות 10']
  assert.deepEqual(w.teams().map(row=>row.name).filter(name=>name!=='Guards'),order)
  assert.deepEqual(w.roster({role:'owner'}).map(row=>row.team_name).filter(name=>name!=='Guards'),order)
  db.close()
})

test('changes that an assistant prepares at the same moment do not pass the limit of what may wait',async t=>{
  const {db,w}=team(t,{people:1}),changes=assistantChanges(openStore(db),w,async()=>{
    await new Promise(resolve=>setImmediate(resolve))
    return {fields:[],effect:{},digest:'x'}
  })
  const made=await Promise.all(Array.from({length:30},(_,index)=>changes.prepare('owner','createTask','T'+index,[])))
  assert.equal(made.filter(change=>change.error).length,10)
  assert.equal(changes.waiting('owner'),20)
  db.close()
})
