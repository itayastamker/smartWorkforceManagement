import test from 'node:test'
import assert from 'node:assert/strict'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { limitBreaks, loadOutliers, newBreaks } from '../src/workload-exceptions.mjs'

const hour=3600000
const at=text=>Date.parse(text+'Z')
const data=values=>new URLSearchParams(values)

function fixture(t,people=5) {
  const db=openAccountDatabase(':memory:')
  t.after(()=>db.close())
  const add=db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)')
  for(const id of ['owner','manager','other'])add.run(id,`${id}@example.test`,id,'Sample','','')
  db.exec(`INSERT INTO workspace_owner VALUES (1,'owner');INSERT INTO account_teams VALUES(1,'Guards'),(2,'Kitchen');
    INSERT INTO account_memberships VALUES('manager',1,'manager'),('other',2,'manager')`)
  for(let n=0;n<people;n++){
    const id='crew'+String(n).padStart(2,'0')
    add.run(id,`${id}@example.test`,id,'Sample','','')
    db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  }
  // Noon on the local schedule.
  const clock={now:Date.parse('2090-04-07T09:00Z')},w=accountWorkspace(db,()=>clock.now)
  const owner=w.context('owner')
  const create=more=>assert.equal(w.createTask('owner',owner,data({team:1,start:'2090-04-05',end:'2090-04-12',mode:'daily',
    headcount:1,durationMode:'preferred',...more})),undefined)
  // Replaces what is saved, the way an older version or a correction may have left it.
  const assign=(task,shifts)=>{
    db.prepare('DELETE FROM saved_shifts WHERE task_id=?').run(task)
    const title=db.prepare('SELECT title FROM account_tasks WHERE id=?').get(task).title
    const slots=Map.groupBy(shifts,([start,stop])=>start+stop)
    for(const rows of slots.values()){
      const [[start,stop]]=rows,ids=rows.flatMap(([,,...people])=>people)
      db.prepare('INSERT INTO saved_shifts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(task,start.slice(0,10),at(start),at(stop),1,title,0,0,ids.length,0,0,0,JSON.stringify(ids))
    }
  }
  return {db,w,owner,clock,create,assign}
}
const alerts=(db,id)=>db.prepare('SELECT message FROM activity_alerts WHERE account_id=?').all(id).map(row=>row.message)

test('a long stretch and a short rest are listed from now on, and only for that team',t=>{
  const {w,owner,create,assign}=fixture(t,15)
  create({title:'Patrol',mode:'continuous',fromTime:'00:00',toTime:'00:00',shiftHours:6})
  create({title:'Standby',mode:'continuous',fromTime:'00:00',toTime:'00:00',shiftHours:6,standby:1,sleep:1,follows:1})
  assert.deepEqual(limitBreaks(w,owner),[])
  assign(1,[['2090-04-05T00:00','2090-04-05T06:00','crew01'],['2090-04-05T08:00','2090-04-05T14:00','crew01'],
    ['2090-04-08T00:00','2090-04-08T06:00','crew00'],
    ['2090-04-09T00:00','2090-04-09T06:00','crew02'],['2090-04-09T09:00','2090-04-09T15:00','crew02'],
    ['2090-04-10T00:00','2090-04-10T06:00','crew03'],['2090-04-10T14:00','2090-04-10T20:00','crew03']])
  assign(2,[['2090-04-08T06:00','2090-04-08T20:00','crew00'],['2090-04-10T06:00','2090-04-10T12:00','crew04']])
  // The past pair is history, and eight hours of rest are enough.
  assert.deepEqual(limitBreaks(w,owner).map(({kind,person,length})=>[kind,person.id,length/hour]),[['stretch','crew00',20],['rest','crew02',3]])
  assert.equal(limitBreaks(w,w.context('manager')).length,2)
  assert.deepEqual(limitBreaks(w,w.context('other')),[])
  assert.deepEqual(limitBreaks(w,owner,2),[])
})

test('only a new or a worse break counts as news',()=>{
  const item=(kind,start,stop,length)=>({kind,person:{id:'a'},start,stop,length})
  const old=item('stretch',0,19,19)
  assert.deepEqual(newBreaks([old],[old]),[])
  assert.equal(newBreaks([old],[item('stretch',0,20,20)]).length,1)
  assert.equal(newBreaks([old],[item('stretch',40,59,19)]).length,1)
  assert.equal(newBreaks([item('rest',0,6,6)],[item('rest',0,3,3)]).length,1)
  assert.equal(newBreaks([item('rest',0,3,3)],[item('rest',0,6,6)]).length,0)
})

test('people far above the middle of their team are found, and standby with sleep is not active work',t=>{
  const {w,owner,create,assign}=fixture(t)
  create({title:'Guard',fromTime:'08:00',toTime:'20:00',shiftHours:4})
  create({title:'Standby',mode:'continuous',fromTime:'00:00',toTime:'00:00',shiftHours:6,standby:1,sleep:1,follows:''})
  const days=n=>`2090-04-${String(n).padStart(2,'0')}`
  const shifts=(id,...dates)=>dates.map(n=>[days(n)+'T08:00',days(n)+'T16:00',id])
  // Middle: 16 hours. 24 is less than 12 hours more, 32 is far more, and nobody in standby counts.
  assign(1,[...shifts('crew00',5,6,7,8),...shifts('crew01',9,10,11),...shifts('crew02',5,6),...shifts('crew03',7,8)])
  assign(2,[[days(5)+'T00:00',days(7)+'T00:00','crew04']])
  const {checked,found}=loadOutliers(w,{id:'owner'},owner)
  assert.equal(checked,5)
  assert.deepEqual(found.map(({person,measures})=>[person.id,measures]),[['crew00',[{key:'active',hours:32,usual:16}]]])
  assert.equal(found[0].hidden,false)
  // The same person with nights: 23:00 to 06:00 is seven night hours of eight.
  assign(1,[5,6,7].map(n=>[days(n)+'T22:00',days(n+1)+'T06:00','crew00']).concat(shifts('crew01',5,6,7),shifts('crew02',8,9,10),shifts('crew03',5,6,7)))
  const [night]=loadOutliers(w,{id:'owner'},owner).found
  assert.deepEqual([night.person.id,night.measures.map(({key})=>key),night.hidden],['crew00',['night'],true])
})

test('the commander hears once when a change makes someone pass a limit',t=>{
  const {db,w,owner,clock,create}=fixture(t,3)
  create({title:'Desk',fromTime:'08:00',toTime:'16:00',shiftHours:8})
  create({title:'Evening',fromTime:'18:00',toTime:'22:00',shiftHours:4})
  assert.deepEqual(alerts(db,'manager'),[])
  // At 19:00 both shifts have started, and the manager records who really worked.
  clock.now=Date.parse('2090-04-07T16:00Z')
  const today=w.savedShifts(owner).filter(shift=>shift.date==='2090-04-07'),[desk,evening]=today
  const staff=shift=>w.savedShifts(owner).find(item=>item.task.id===shift.task.id&&item.start===shift.start)
  const save=person=>w.setShiftStaffing('owner',owner,data({staff:desk.task.id,date:desk.date,starts:desk.start,stops:desk.stop,person}))
  assert.equal(save(evening.people[0].id),undefined)
  assert.deepEqual(staff(desk).people.map(({id})=>id),[evening.people[0].id])
  const sent=alerts(db,'manager')
  assert.equal(sent.length,1)
  assert.match(sent[0],/חריגה בעומס · crew0\d Sample, מנוחה של 2 שעות בלבד מ־07\.04\.2090 בשעה 16:00/)
  // Another change that leaves it as it is says nothing more.
  create({title:'Kitchen',fromTime:'08:00',toTime:'12:00',shiftHours:4,start:'2090-04-11'})
  assert.equal(alerts(db,'manager').length,1)
  assert.equal(alerts(db,'owner').length,0)
})
