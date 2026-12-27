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
import { plansAhead } from '../src/leave-check.mjs'
import { PlanMissing } from '../src/plan-check.mjs'

const data=values=>new URLSearchParams(values)
const password='planning-ahead'
const day=ahead=>new Date(Date.now()+ahead*86400000).toISOString().slice(0,10)

// A rotation with few people to spare, in a file that a worker can copy.
function fixture(t,before=[]) {
  const folder=mkdtempSync(join(tmpdir(),'planning-ahead-')),path=join(folder,'accounts.sqlite'),db=openAccountDatabase(path)
  // Windows removes the folder only after everyone has let go of the database.
  t.after(async()=>{for(const stop of before)await stop();db.close();rmSync(folder,{recursive:true,force:true,maxRetries:20,retryDelay:100})})
  const verifier=scryptSync(password,'aa',64).toString('hex')
  const add=id=>db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,`${id}@example.test`,id,'Sample','aa',verifier)
  for(const id of ['owner','manager','other','spare'])add(id)
  db.exec(`INSERT INTO workspace_owner VALUES (1,'owner');INSERT INTO account_teams VALUES(1,'Guards'),(2,'Kitchen');
    INSERT INTO account_memberships VALUES('manager',1,'manager'),('other',2,'manager')`)
  for(let n=0;n<14;n++){
    const id='crew'+String(n).padStart(2,'0')
    add(id)
    db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  }
  const w=accountWorkspace(db),task={team:1,mode:'continuous',start:day(1),end:day(8),fromTime:'07:00',toTime:'07:00',durationMode:'preferred',shiftHours:4}
  const create=more=>assert.equal(w.createTask('owner',w.context('owner'),data({...task,...more})),undefined)
  create({title:'Patrol',headcount:3})
  create({title:'Standby A',headcount:4,standby:1,sleep:1,follows:1})
  create({title:'Standby B',headcount:4,standby:1,sleep:1,follows:2})
  return {db,w,path,task}
}
// One person is missing from every shift of the first task on two days, so planning again has something to gain.
function leaveOpen(db) {
  for(const row of db.prepare('SELECT * FROM saved_shifts WHERE task_id=1 AND date IN (?,?)').all(day(4),day(5)))
    db.prepare('UPDATE saved_shifts SET people=?,missing=1 WHERE task_id=1 AND starts=?').run(JSON.stringify(JSON.parse(row.people).slice(1)),row.starts)
}
const schedule=w=>w.savedShifts({role:'owner'}).map(shift=>[shift.task.id,shift.start,shift.stop,shift.people.map(({id})=>id).join()].join(':'))

test('a change that needs a plan waits for one that was made on a copy, and then saves exactly that',async t=>{
  const {db,w,path,task}=fixture(t),owner=()=>w.context('owner')
  const first=w.savedShifts(owner()).find(shift=>shift.task.id===1)
  const changes=[
    ['createTask',()=>['owner',owner(),data({...task,title:'Desk',headcount:1,start:day(3),end:day(3),mode:'daily',fromTime:'08:00',toTime:'12:00'})]],
    ['editTask',()=>['owner',owner(),data({...task,taskId:1,title:'Patrol',headcount:2})]],
    ['changeMembership',()=>['owner',data({accountId:'spare',team:1,role:'employee',previousTeam:'',previousRole:''})]],
    ['setShiftStaffing',()=>['owner',owner(),data({staff:1,starts:first.start,stops:first.stop,shiftDate:first.date,person:first.people[0].id})]],
    ['replan',()=>['owner',owner(),data({team:1})]]
  ]
  for(const [name,args] of changes){
    const before=schedule(w)
    assert.throws(()=>w.withPlans([],()=>w[name](...args())),PlanMissing,name)
    assert.deepEqual(schedule(w),before,name)
    const plans=await plansAhead(path,{name,args:args()},Date.now())
    assert.ok(plans.length,name)
    assert.deepEqual(schedule(w),before,name)
    // The one plan is enough, so nothing is planned here.
    const answer=w.withPlans(plans,()=>w[name](...args()))
    assert.ok(answer===undefined||typeof answer==='number'||answer.warning,`${name}: ${JSON.stringify(answer)}`)
    // Plans for another schedule are of no use.
    if(name==='editTask')assert.throws(()=>w.withPlans(plans,()=>w.editTask('owner',owner(),data({...task,taskId:1,title:'Patrol',headcount:3}))),PlanMissing)
  }
  assert.ok(db.prepare("SELECT 1 FROM account_memberships WHERE account_id='spare'").get())
})

test('a plan stays good when only another team changes, and not when this team does',async t=>{
  const {db,w,path,task}=fixture(t),owner=()=>w.context('owner'),args=()=>['owner',owner(),data({team:1})]
  assert.equal(w.changeMembership('owner',data({accountId:'spare',team:2,role:'employee'})),undefined)
  // The other team's work goes on longer, and has a manual choice.
  const kitchen={...task,team:2,title:'Kitchen',mode:'daily',fromTime:'08:00',toTime:'16:00',shiftHours:8,headcount:1,end:day(12)}
  assert.equal(w.createTask('owner',owner(),data(kitchen)),undefined)
  const other=()=>w.savedShifts(owner()).filter(shift=>shift.task.team_id===2)
  leaveOpen(db)
  const state=w.teamState(1),plans=await plansAhead(path,{name:'replan',args:args()},Date.now())
  assert.ok(plans.length)
  const [shift]=other(),id=other().at(-1).task.id
  assert.equal(w.setShiftStaffing('owner',owner(),data({staff:id,starts:shift.start,stops:shift.stop,shiftDate:shift.date})),undefined)
  assert.equal(w.editTask('owner',owner(),data({...kitchen,taskId:id,end:day(14)})),undefined)
  assert.equal(w.teamState(1),state)
  const old=new Map(w.savedShifts(owner()).map(shift=>[[shift.task.id,shift.start,shift.stop].join(':'),shift.people.map(({id})=>id).sort().join()]))
  const count=w.withPlans(plans,()=>w.replan(...args()))
  assert.ok(count)
  // The number that the page shows is of the shifts that people knew.
  const now=new Map(w.savedShifts(owner()).map(shift=>[[shift.task.id,shift.start,shift.stop].join(':'),shift.people.map(({id})=>id).sort().join()]))
  assert.equal(count,[...old].filter(([key,people])=>now.get(key)!==people).length)
  const before=w.teamState(1)
  assert.equal(w.changeMembership('owner',data({accountId:'spare',team:1,role:'employee',previousTeam:2,previousRole:'employee'}),true),undefined)
  assert.notEqual(w.teamState(1),before)
})

test('planning a team again leaves the pages open, runs once and saves nothing over a change made meanwhile',async t=>{
  const before=[],{db,w,path}=fixture(t,before),port=20000+Math.floor(Math.random()*20000),origin=`http://127.0.0.1:${port}`
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  const server=spawn(process.execPath,['src/account-server.mjs'],{env:{...process.env,ACCOUNT_DB:path,ACCOUNT_PORT:String(port)},stdio:['ignore','pipe','pipe']})
  before.push(async()=>{const end=once(server,'exit');server.kill();await end})
  let errors=''
  server.stderr.on('data',text=>errors+=text)
  for(let tries=0;;tries++){
    try{await fetch(origin+'/login');break}
    catch(error){if(tries>80)throw Error(errors||error.message);await new Promise(resolve=>setTimeout(resolve,100))}
  }
  let cookie=''
  const post=(url,fields)=>fetch(origin+url,{method:'POST',redirect:'manual',headers:{origin,cookie,'content-type':'application/x-www-form-urlencoded'},body:data(fields)})
  const get=async url=>(await fetch(origin+url,{headers:{cookie}})).text()
  const login=async id=>{cookie='';cookie=(await post('/login',{identifier:`${id}@example.test`,password})).headers.getSetCookie()[0].split(';')[0]}
  await login('other')
  assert.equal((await post('/workload/replan',{team:1})).status,403)
  await login('manager')
  const finish=async location=>{
    const id=new URL(location,origin).searchParams.get('replan')
    for(let tries=0;tries<400;tries++){
      if(!(await (await fetch(origin+'/workload/replanning?id='+id,{headers:{cookie}})).json()).running)return get(location)
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw Error('The plan did not finish')
  }
  // Two presses at the same moment are one run, and pages open while it lasts.
  // The first page after a login is not part of the measure.
  await get('/workload')
  leaveOpen(db)
  let done=false,slowest=0
  const presses=Promise.all([post('/workload/replan',{team:1}),post('/workload/replan',{team:1})]).then(result=>{done=true;return result})
  while(!done){
    const start=performance.now()
    await get('/calendar')
    slowest=Math.max(slowest,performance.now()-start)
  }
  const [one,two]=await presses
  assert.equal(one.status,303)
  assert.equal(one.headers.get('location'),two.headers.get('location'))
  assert.match(await finish(one.headers.get('location')),/התכנון מחדש הסתיים/)
  assert.ok(slowest<1500,`a page waited ${Math.round(slowest)} ms`)
  // The schedule changes from another place while the plan is being made.
  leaveOpen(db)
  const press=post('/workload/replan',{team:1})
  while(!(await get('/workload')).includes('רץ עכשיו'))await new Promise(resolve=>setTimeout(resolve,10))
  const shift=db.prepare('SELECT * FROM saved_shifts WHERE starts>? ORDER BY starts LIMIT 1').get(Date.now()+86400000)
  db.prepare('UPDATE saved_shifts SET people=?,missing=required WHERE task_id=? AND starts=?').run('[]',shift.task_id,shift.starts)
  const saved=schedule(w),page=await finish((await press).headers.get('location'))
  assert.match(page,/הלוח השתנה בזמן התכנון/)
  assert.deepEqual(schedule(w),saved)
})
