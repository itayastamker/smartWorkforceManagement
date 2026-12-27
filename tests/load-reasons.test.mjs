import test from 'node:test'
import assert from 'node:assert/strict'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { loadReasons } from '../src/load-reasons.mjs'
import { shortDays } from '../src/workspace-ui.mjs'

const at=text=>Date.parse(text+'Z')

function fixture(t) {
  const db=openAccountDatabase(':memory:')
  t.after(()=>db.close())
  const add=db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)')
  for(const id of ['owner','manager','ann','ben','cat','dan'])add.run(id,`${id}@example.test`,id,'Guards','','')
  db.exec(`INSERT INTO workspace_owner VALUES (1,'owner');INSERT INTO account_teams VALUES(1,'Guards');
    INSERT INTO account_memberships VALUES('manager',1,'manager'),('ann',1,'employee'),('ben',1,'employee'),('cat',1,'employee'),('dan',1,'employee')`)
  const w=accountWorkspace(db,()=>Date.parse('2090-04-04T09:00Z')),owner=w.context('owner')
  assert.equal(w.createTask('owner',owner,new URLSearchParams({team:1,title:'Gate',start:'2090-04-05',end:'2090-04-08',mode:'daily',
    fromTime:'08:00',toTime:'12:00',headcount:2,durationMode:'preferred',shiftHours:4})),undefined)
  db.exec('DELETE FROM saved_shifts;DELETE FROM shift_changes')
  const days=[['2090-04-05','ann','ben'],['2090-04-06','ben','cat'],['2090-04-07','ben','cat'],['2090-04-08','ann','dan']]
  for(const [date,...people] of days)db.prepare('INSERT INTO saved_shifts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(1,date,at(date+'T08:00'),at(date+'T12:00'),1,'Gate',0,0,2,0,0,0,JSON.stringify(people))
  const leave=(id,start,end)=>db.prepare("INSERT INTO account_requests(account_id,team_id,start_date,end_date,reason,status) VALUES (?,1,?,?,'A wedding','approved')").run(id,start,end)
  const change=(date,before,after)=>db.prepare("INSERT INTO shift_changes(actor_id,action,team_id,task_id,starts,stops,before,after) VALUES ('owner','leave',1,1,?,?,?,?)")
    .run(at(date+'T08:00'),at(date+'T12:00'),JSON.stringify(before),JSON.stringify(after))
  const people=new Map(w.roster(owner).map(person=>[person.id,person]))
  const why=(id,hours,usual=8,more={},context=owner)=>
    loadReasons(w,{id:context.accountId??'owner'},context,'2090-04-05','2090-04-08',1)({person:people.get(id),hours,usual,...more})
  return {db,w,owner,why,leave,change}
}

test('days are written short, and days in a row as one range',()=>{
  assert.equal(shortDays(['2090-04-06']),'6.4')
  assert.equal(shortDays(['2090-04-07','2090-04-06','2090-04-06','2090-04-09']),'6–7.4, 9.4')
  assert.equal(shortDays(['2090-04-30','2090-05-01']),'30.4–1.5')
})

test('leave explains few hours and a replacement explains many, without what the leave is for',t=>{
  const {why,leave,change}=fixture(t)
  assert.equal(why('ann',4),'')
  leave('ann','2090-04-06','2090-04-07')
  assert.equal(why('ann',4),'ביציאה 6–7.4')
  // More hours than usual are not caused by the person's own leave.
  assert.equal(why('ann',12),'')
  assert.equal(why('ben',12),'')
  change('2090-04-06',['ann','cat'],['ben','cat'])
  assert.equal(why('ben',12),'במקום ann ב־6.4')
  assert.equal(why('cat',12),'')
})

test('a cause that is too small or uncertain is not named',t=>{
  const {db,why,leave,change}=fixture(t)
  leave('ann','2090-04-06','2090-04-06')
  db.prepare("INSERT INTO account_request_times SELECT id,'2090-04-06T13:00','2090-04-06T15:00','2090-04-06T13:00','2090-04-06T15:00' FROM account_requests").run()
  assert.equal(why('ann',4),'')
  // Two people changed at once, so nobody can say who replaced whom.
  change('2090-04-06',['ann','dan'],['ben','cat'])
  assert.equal(why('ben',12),'')
  // A later change brought this person in place of someone who was not away.
  change('2090-04-07',['ann','cat'],['dan','cat'])
  change('2090-04-07',['dan','cat'],['ben','cat'])
  assert.equal(why('ben',12),'')
})

test('someone who joined during the period, and hours of a one-off activity, are explained',t=>{
  const {db,why}=fixture(t)
  db.exec(`INSERT INTO account_membership_history(account_id,actor_id,to_team,to_role,created_at) VALUES ('dan','owner',1,'employee','2090-04-07 09:00:00')`)
  assert.equal(why('dan',4),'בצוות מ־7.4')
  db.exec(`INSERT INTO account_events(id,team_id,title,start_at,end_at,created_by) VALUES (1,1,'Visit','2090-04-05T14:00','2090-04-05T18:00','owner');
    INSERT INTO event_participants(event_id,account_id) VALUES (1,'cat')`)
  assert.equal(why('cat',12),'כולל פעילות חד־פעמית')
  assert.equal(why('cat',12,8,{measure:'night'}),'')
})

test('a deputy does not learn from the workload who is on leave',t=>{
  const {w,why,leave,change}=fixture(t)
  leave('ann','2090-04-06','2090-04-07')
  change('2090-04-06',['ann','cat'],['ben','cat'])
  const manager=w.context('manager')
  assert.equal(why('ann',4,8,{},manager),'ביציאה 6–7.4')
  const deputy={...w.context('dan'),deputy:true,role:'manager'}
  assert.equal(why('ann',4,8,{},deputy),'')
  assert.equal(why('ben',12,8,{},deputy),'')
})
