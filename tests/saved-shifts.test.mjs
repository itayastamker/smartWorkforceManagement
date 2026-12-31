import { lastResortHours } from '../src/duty-settings.mjs'
import { checkPlan } from '../src/plan-check.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { planShifts } from '../src/shift-optimizer.mjs'
import { localNow } from '../src/saved-shifts.mjs'
import { renderWorkspaceCalendar } from '../src/workspace-calendar.mjs'
import { workloadTotals } from '../src/workload.mjs'

const data=values=>new URLSearchParams(values)
const summary=shifts=>shifts.map(shift=>[shift.date,shift.people.map(person=>person.id).join()])

// Israel is on UTC+3 in April, so 09:00Z is noon on the local schedule.
function fixture(t,now='2090-04-07T09:00Z') {
  const db=openAccountDatabase(':memory:')
  t.after(()=>db.close())
  const add=db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)')
  for(const id of ['owner','manager','other','anna','ben','carl'])add.run(id,`${id}@example.test`,id,'Sample','','')
  db.exec(`
    INSERT INTO workspace_owner VALUES (1,'owner');
    INSERT INTO account_teams VALUES(1,'Workshops'),(2,'Visitor services');
    INSERT INTO account_memberships VALUES('manager',1,'manager'),('anna',1,'employee'),('ben',1,'employee'),('other',2,'manager');
  `)
  const clock={now:Date.parse(now)}
  const workspace=accountWorkspace(db,()=>clock.now)
  const owner=workspace.context('owner')
  const desk={title:'Desk',team:1,mode:'daily',start:'2090-04-05',end:'2090-04-09',fromTime:'08:00',toTime:'16:00',
    headcount:1,durationMode:'preferred',shiftHours:8}
  const move=(id,from,to)=>workspace.changeMembership('owner',data({accountId:id,previousTeam:from,previousRole:'employee',team:to,role:'employee'}),true)
  return {db,w:workspace,owner,clock,desk,move}
}

// Approves a request as the page does, with the confirmation that a warning asks for.
const approve=(w,actor,requestId)=>{
  const context=w.context(actor),effect=w.leaveEffect(actor,context,w.requests(actor,context).find(row=>row.id===requestId))
  return w.decide(actor,context,data({requestId,decision:'approve',confirmed:effect.token}))
}

test('the schedule clock follows local time in summer and winter',()=>{
  assert.equal(localNow(Date.parse('2026-07-01T09:00Z')),Date.parse('2026-07-01T12:00Z'))
  assert.equal(localNow(Date.parse('2026-12-26T22:30Z')),Date.parse('2026-12-27T00:30Z'))
})

test('shifts that started survive roster and leave changes while later shifts are planned again',t=>{
  const {w,owner,desk,move}=fixture(t)
  assert.equal(w.createTask('owner',owner,data(desk)),undefined)
  const before=summary(w.savedShifts(owner))
  assert.deepEqual(before.map(([,id])=>id),['anna','ben','anna','ben','anna'])
  assert.equal(move('anna',1,2),undefined)
  const after=summary(w.savedShifts(owner))
  assert.deepEqual(after.slice(0,3),before.slice(0,3))
  assert.deepEqual(after.slice(3).map(([,id])=>id),['ben','ben'])
  const {entries}=workloadTotals(w,{id:'owner'},owner,'2090-04-05','2090-04-07')
  assert.equal(entries.find(row=>row.person.id==='anna'&&row.person.team_id===1).hours,16)
  const last=w.savedShifts(owner).at(-1)
  const [change]=w.shiftChanges(last)
  assert.deepEqual([change.action,change.actor,change.before,change.after],['roster','owner Sample',['anna Sample'],['ben Sample']])
  assert.deepEqual(w.shiftChanges(w.savedShifts(owner)[0]),[])
})

test('an approved absence replans only shifts that have not started',t=>{
  const {w,owner,desk}=fixture(t)
  w.createTask('owner',owner,data(desk))
  const before=summary(w.savedShifts(owner))
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  w.submitRequest('anna',w.context('anna'),data({start:'2090-04-07',end:'2090-04-09',reason:'Course'}))
  assert.equal(w.decide('manager',w.context('manager'),data({requestId:1,decision:'approve'})),undefined)
  const after=summary(w.savedShifts(owner))
  assert.deepEqual(after.slice(0,3),before.slice(0,3))
  assert.ok(after.slice(3).every(([,id])=>id==='ben'))
})

test('time passing locks a shift without any other action',t=>{
  const {w,owner,desk,clock,move}=fixture(t)
  w.createTask('owner',owner,data(desk))
  const before=summary(w.savedShifts(owner))
  assert.deepEqual(w.savedShifts(owner).map(shift=>shift.locked),[true,true,true,false,false])
  clock.now+=3*86400000
  assert.ok(w.savedShifts(owner).every(shift=>shift.locked))
  assert.equal(move('anna',1,2),undefined)
  assert.deepEqual(summary(w.savedShifts(owner)),before)
})

test('editing or cancelling a task keeps its past and never covers the same hours twice',t=>{
  const {w,owner,desk}=fixture(t)
  w.createTask('owner',owner,data(desk))
  assert.equal(w.editTask('owner',owner,data({...desk,taskId:1,title:'Front desk',toTime:'20:00',shiftHours:6})),undefined)
  const shifts=w.savedShifts(owner)
  assert.deepEqual(shifts.slice(0,3).map(shift=>shift.task.title),['Desk','Desk','Desk'])
  const today=shifts.filter(shift=>shift.date==='2090-04-07')
  assert.deepEqual(today.map(shift=>[new Date(shift.start).getUTCHours(),new Date(shift.stop).getUTCHours()]),[[8,16],[16,20]])
  for(const [i,shift] of shifts.entries())assert.ok(!i||shifts[i-1].stop<=shift.start)
  assert.equal(w.cancelTask(owner,data({taskId:1})),undefined)
  const left=w.savedShifts(owner)
  assert.ok(left.length&&left.every(shift=>shift.locked))
  assert.deepEqual(w.shiftChanges(shifts.at(-1))[0].after,[])
})

test('a started shift accepts a recorded correction from its own team only',t=>{
  const {w,owner,desk}=fixture(t)
  w.createTask('owner',owner,data(desk))
  const [shift]=w.savedShifts(owner)
  const form=(...people)=>{
    const values=data({staff:1,shiftDate:shift.date,starts:shift.start,stops:shift.stop})
    for(const id of people)values.append('person',id)
    return values
  }
  const manager=w.context('manager')
  assert.ok(w.setShiftStaffing('other',w.context('other'),form('ben')))
  assert.ok(w.setShiftStaffing('anna',w.context('anna'),form('ben')))
  assert.ok(w.setShiftStaffing('manager',manager,form('carl')))
  assert.ok(w.setShiftStaffing('manager',manager,form('anna','ben')))
  const reset=form();reset.set('reset','1')
  assert.match(w.setShiftStaffing('manager',manager,reset),/נעול/)
  assert.equal(w.setShiftStaffing('manager',manager,form('ben')),undefined)
  const corrected=w.savedShifts(owner)[0]
  assert.deepEqual(corrected.people.map(person=>person.id),['ben'])
  assert.equal(w.shiftChanges(corrected)[0].action,'correction')
  const view=id=>renderWorkspaceCalendar(w,{id},w.context(id),data({mode:'day',date:shift.date,scope:'team',staff:1,starts:shift.start,stops:shift.stop}))
  assert.match(view('manager'),/היסטוריית שינויים/)
  assert.match(view('manager'),/השיבוץ נעול/)
  assert.doesNotMatch(view('ben'),/היסטוריית שינויים/)
})

test('a failed save leaves both the change and the schedule untouched',t=>{
  const {db,w,owner,desk,move}=fixture(t)
  w.createTask('owner',owner,data(desk))
  const before=summary(w.savedShifts(owner))
  db.exec("CREATE TRIGGER fail_log BEFORE INSERT ON shift_changes BEGIN SELECT RAISE(ABORT,'test'); END")
  assert.throws(()=>move('anna',1,2))
  assert.equal(w.context('anna').team.team_id,1)
  assert.deepEqual(summary(w.savedShifts(owner)),before)
})

test('an existing database stores its first plan once',t=>{
  const {db,w,owner}=fixture(t)
  db.exec(`INSERT INTO account_tasks VALUES (1,1,'Desk','2090-04-05','2090-04-09','08:00','16:00','owner',NULL);
    INSERT INTO account_task_staffing VALUES (1,1);`)
  assert.equal(w.savedShifts(owner).length,0)
  w.importShifts()
  const first=summary(w.savedShifts(owner))
  assert.equal(first.length,10)
  db.exec("INSERT INTO account_memberships VALUES('carl',1,'employee')")
  w.importShifts()
  assert.deepEqual(summary(w.savedShifts(owner)),first)
})

test('automatic tasks from before the ceiling was required get four hours for shifts that have not started',t=>{
  const {db,w,owner,clock,desk}=fixture(t)
  w.createTask('owner',owner,data(desk))
  // The task as an earlier version stored it: automatic, no ceiling, eight-hour shifts, one of them set by hand.
  db.exec('DELETE FROM account_task_coverage')
  const [,,,later]=w.savedShifts(owner)
  db.prepare('INSERT INTO account_shift_overrides VALUES (1,?,?,?)').run(later.start,later.stop,JSON.stringify(['anna']))
  for(const id of ['anna','ben'])w.readNotifications(id)
  const hours=()=>w.savedShifts(owner).map(shift=>(shift.stop-shift.start)/3600000)
  assert.deepEqual(hours(),[8,8,8,8,8])
  w.importShifts()
  assert.deepEqual(hours(),[8,8,8,4,4,4,4])
  assert.equal(w.tasks(owner)[0].ceiling_minutes,240)
  assert.ok(w.unread('anna')&&w.unread('ben'))
  assert.equal(w.shiftChanges({...later}).at(0).action,'ceiling')
  // The old choice for the eight-hour shift does not block a new one inside the same hours.
  const half=w.savedShifts(owner).find(shift=>shift.start===later.start+4*3600000)
  assert.equal(w.setShiftStaffing('owner',owner,data({staff:1,starts:half.start,stops:half.stop,shiftDate:half.date,person:'anna'})),undefined)
  const before=summary(w.savedShifts(owner))
  clock.now+=60000
  w.importShifts()
  assert.deepEqual(summary(w.savedShifts(owner)),before)
})

test('people keep their own shifts, activities and notices after a promotion or a transfer',t=>{
  const {w,owner,desk,move}=fixture(t)
  w.createTask('owner',owner,data({...desk,end:'2090-04-07'}))
  const activity={title:'Tour',team:1,start:'2090-04-12',end:'2090-04-12',fromTime:'10:00',toTime:'12:00',audience:'all'}
  assert.equal(w.createEvent('owner',owner,data(activity)),undefined)
  const personal=id=>renderWorkspaceCalendar(w,{id},w.context(id),data({mode:'range',from:'2090-04-05',to:'2090-04-12',scope:'personal'}))
  const hours=id=>workloadTotals(w,{id},{...w.context(id),role:'employee'},'2090-04-05','2090-04-12').totalHours
  assert.equal(hours('anna'),18)
  assert.equal(move('anna',1,2),undefined)
  assert.equal(w.appointManager('owner',data({team:1,accountId:'ben',previousManager:'manager'})),undefined)
  for(const [id,total] of [['anna',18],['ben',10]]){
    assert.match(personal(id),/Desk/)
    assert.match(personal(id),/Tour/)
    assert.equal(hours(id),total)
  }
  // The former team's calendar stays closed to someone who left it.
  assert.doesNotMatch(renderWorkspaceCalendar(w,{id:'anna'},w.context('anna'),data({mode:'range',from:'2090-04-05',to:'2090-04-12'})),/Desk|Tour/)
  assert.equal(w.cancelEvent(owner,data({eventId:1})),undefined)
  for(const id of ['anna','ben']){
    assert.match(w.notifications(id)[0].message,/ביטול זימון/)
    assert.doesNotMatch(personal(id),/Tour/)
  }
})

test('a new team cannot double-book an activity confirmed in the previous team',t=>{
  const {w,owner,move}=fixture(t)
  const activity={title:'Tour',team:1,start:'2090-04-12',end:'2090-04-12',fromTime:'10:00',toTime:'12:00',audience:'selected',participant:'anna'}
  assert.equal(w.createEvent('owner',owner,data(activity)),undefined)
  assert.equal(move('anna',1,2),undefined)
  assert.match(w.createEvent('owner',owner,data({...activity,team:2})),/חפיפה/)
  assert.equal(w.createEvent('owner',owner,data({...activity,team:2,start:'2090-04-14',end:'2090-04-14'})),undefined)
})

test('an existing database gets the corrected notice view',t=>{
  const path=join(mkdtempSync(join(tmpdir(),'workforce-view-')),'accounts.sqlite')
  t.after(()=>rmSync(dirname(path),{recursive:true,force:true}))
  const old=openAccountDatabase(path)
  old.exec(`DROP VIEW all_workspace_notices; DROP VIEW workspace_notices;
    CREATE VIEW workspace_notices AS SELECT n.*,NULL AS event_date FROM event_notices n JOIN account_memberships m ON m.role='employee'`)
  old.close()
  const db=openAccountDatabase(path)
  assert.doesNotMatch(db.prepare("SELECT sql FROM sqlite_master WHERE name='workspace_notices'").get().sql,/m\.role='employee'/)
  assert.deepEqual(db.prepare('SELECT * FROM all_workspace_notices').all(),[])
  db.close()
})

const hoursOf=shifts=>shifts.reduce((sum,shift)=>{
  for(const {id} of shift.people)sum[id]=(sum[id]||0)+(shift.stop-shift.start)/3600000
  return sum
},{})

test('one-time activities count toward the load that automatic planning balances',t=>{
  const {w,owner,desk}=fixture(t,'2090-04-01T09:00Z')
  for(const day of ['2090-04-05','2090-04-06'])assert.equal(w.createEvent('owner',owner,data({title:'Tour',team:1,start:day,end:day,
    fromTime:'08:00',toTime:'16:00',audience:'selected',participant:'anna'})),undefined)
  assert.equal(w.createTask('owner',owner,data({...desk,end:'2090-04-10'})),undefined)
  // Six shifts and two activity days split evenly: 32 hours each.
  assert.deepEqual(hoursOf(w.savedShifts(owner)),{ben:32,anna:16})
})

test('a newcomer starts from the team average and keeps that start in later plans',t=>{
  const {db,w,owner,clock,desk}=fixture(t,'2090-04-01T09:00Z')
  assert.equal(w.createTask('owner',owner,data({...desk,end:'2090-04-22'})),undefined)
  clock.now=Date.parse('2090-04-10T18:00Z')
  // The database stamps history with the real clock, so this trigger uses the test clock instead.
  db.exec(`CREATE TRIGGER test_clock AFTER INSERT ON account_membership_history
    BEGIN UPDATE account_membership_history SET created_at='2090-04-10 18:00:00' WHERE id=NEW.id; END`)
  assert.equal(w.changeMembership('owner',data({accountId:'carl',team:1,role:'employee'})),undefined)
  const later=()=>w.savedShifts(owner).filter(shift=>!shift.locked)
  assert.deepEqual(hoursOf(later()),{anna:32,ben:32,carl:32})
  clock.now=Date.parse('2090-04-16T18:00Z')
  w.syncShifts('owner','task')
  const all=hoursOf(w.savedShifts(owner,{from:'2090-04-11'}))
  assert.deepEqual(all,{anna:32,ben:32,carl:32})
})

test('an urgent activity can take someone off an upcoming shift only after the replacement is approved',t=>{
  const {w,owner,desk}=fixture(t,'2090-04-05T07:00Z')
  assert.equal(w.createTask('owner',owner,data({...desk,start:'2090-04-06',end:'2090-04-06'})),undefined)
  const [shift]=w.savedShifts(owner),busy=shift.people[0].id,free=busy==='anna'?'ben':'anna'
  const urgent={title:'Urgent',team:1,start:'2090-04-06',end:'2090-04-06',fromTime:'10:00',toTime:'12:00',audience:'selected',participant:busy,mandatory:busy}
  w.readNotifications(busy)
  const {preview}=w.createEvent('owner',owner,data(urgent))
  assert.deepEqual(preview.rows.map(row=>[row.title,row.out,row.in,row.missing]),[['Desk',[`${busy} Sample`],[`${free} Sample`],0]])
  // The proposal alone changes nothing, and an approval of other changes is refused.
  assert.equal(w.events(owner).length,0)
  assert.equal(w.unread(busy),0)
  assert.equal(w.savedShifts(owner)[0].people[0].id,busy)
  assert.ok(w.createEvent('owner',owner,data({...urgent,replace:'stale'})).preview.changed)
  assert.equal(w.createEvent('owner',owner,data({...urgent,replace:preview.token})),undefined)
  assert.equal(w.savedShifts(owner)[0].people[0].id,free)
  assert.equal(w.events(owner).length,1)
  // Someone booked on an activity stays blocked.
  assert.match(w.createEvent('owner',owner,data(urgent)),/חפיפה/)
  // Without anyone left, the proposal says the shift stays short.
  const second=w.createEvent('owner',owner,data({...urgent,participant:free,mandatory:free})).preview
  assert.deepEqual([second.rows[0].in,second.rows[0].missing],[[],1])
})

test('started shifts and managers without the staffing right cannot use a replacement',t=>{
  const {w,owner,clock,desk}=fixture(t,'2090-04-05T07:00Z')
  w.createTask('owner',owner,data({...desk,start:'2090-04-06',end:'2090-04-06'}))
  const busy=w.savedShifts(owner)[0].people[0].id
  const urgent=data({title:'Urgent',team:1,start:'2090-04-06',end:'2090-04-06',fromTime:'10:00',toTime:'12:00',audience:'selected',participant:busy})
  assert.equal(w.setPermissions('owner',data({team:1,accountId:'manager',target:'manager',right:'createEvent'})),undefined)
  assert.match(w.createEvent('manager',w.context('manager'),urgent),/חפיפה/)
  clock.now=Date.parse('2090-04-06T06:00Z')
  assert.match(w.createEvent('owner',owner,urgent),/חפיפה/)
})

test('a manager approves the replacement up front and it happens when the invitee accepts',t=>{
  const {w,owner,desk}=fixture(t,'2090-04-05T07:00Z')
  w.createTask('owner',owner,data({...desk,start:'2090-04-06',end:'2090-04-06'}))
  const busy=w.savedShifts(owner)[0].people[0].id,manager=w.context('manager')
  const urgent={title:'Urgent',team:1,start:'2090-04-06',end:'2090-04-06',fromTime:'10:00',toTime:'12:00',audience:'selected',participant:busy}
  const {preview}=w.createEvent('manager',manager,data(urgent))
  assert.equal(preview.afterReply,true)
  assert.equal(preview.rows.length,1)
  assert.equal(w.createEvent('manager',manager,data({...urgent,replace:preview.token})),undefined)
  assert.equal(w.savedShifts(owner)[0].people[0].id,busy)
  assert.equal(w.replyToInvite(busy,data({eventId:w.pendingInvites(busy)[0].id,answer:'accepted'})),undefined)
  assert.notEqual(w.savedShifts(owner)[0].people[0].id,busy)
})

test('people get one notice with the net change to their shifts',t=>{
  const {w,owner,desk}=fixture(t,'2090-04-05T07:00Z')
  const shiftNotices=id=>w.notifications(id).filter(notice=>/משמרות שלך/.test(notice.message))
  w.createTask('owner',owner,data({...desk,start:'2090-04-06',end:'2090-04-06'}))
  const slot=w.savedShifts(owner)[0],first=slot.people[0].id,other=first==='anna'?'ben':'anna'
  assert.match(shiftNotices(first)[0].message,/נוספו: Desk .*06\/04\/2090 08:00–16:00/)
  assert.equal(shiftNotices(first)[0].event_date,'2090-04-06')
  assert.equal(shiftNotices(other).length,0)
  w.readNotifications(first)
  const assign=id=>w.setShiftStaffing('owner',owner,data({staff:slot.task.id,starts:slot.start,stops:slot.stop,shiftDate:slot.date,person:id}))
  assert.equal(assign(other),undefined)
  assert.match(shiftNotices(first)[0].message,/הוסרו: Desk/)
  assert.match(shiftNotices(other)[0].message,/נוספו: Desk/)
  assert.equal(w.unread(first),1)
  // A second change before reading updates the same notice.
  assert.equal(assign(first),undefined)
  assert.equal(w.unread(first),1)
  assert.match(shiftNotices(first)[0].message,/חזרו לשיבוץ הקודם/)
  assert.equal(w.cancelTask(owner,data({taskId:slot.task.id})),undefined)
  assert.match(shiftNotices(first)[0].message,/הוסרו: Desk/)
})

// Three round-the-clock tasks, each with a crew that moves straight into the next one.
function rotation(t,people,shiftHours,sleep=1) {
  const base=fixture(t,'2090-04-05T03:00Z')
  const {db,w,owner}=base
  db.exec("DELETE FROM account_memberships WHERE account_id IN ('anna','ben')")
  for(let n=0;n<people;n++){
    const id='crew'+String(n).padStart(2,'0')
    db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,`${id}@example.test`,id,'Sample','','')
    db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  }
  const patrol={title:'Patrol',team:1,mode:'continuous',start:'2090-04-05',end:'2090-04-12',fromTime:'07:00',toTime:'07:00',
    headcount:3,durationMode:'preferred',shiftHours}
  const first={...patrol,title:'Standby A',headcount:4,standby:1,sleep,follows:1},second={...first,title:'Standby B',follows:2}
  for(const task of [patrol,first,second])assert.equal(w.createTask('owner',owner,data(task)),undefined)
  return {...base,patrol,first,second}
}
const idsOf=shift=>shift.people.map(person=>person.id)

// The longest time on duty in hours, standby included. A break shorter than the time off does not end it.
function longestStretch(own,off=4) {
  let from=null,until=null,longest=0
  for(const {start,stop} of own){
    if(until===null||start-until>=off*3600000)from=start
    until=stop
    longest=Math.max(longest,(until-from)/3600000)
  }
  return longest
}
const ownShifts=(shifts,id)=>shifts.filter(shift=>idsOf(shift).includes(id))

function checkRotation(shifts) {
  const before=new Map([[2,1],[3,2]]),byPerson=new Map()
  for(const shift of shifts)for(const id of idsOf(shift))byPerson.set(id,[...byPerson.get(id)||[],shift])
  for(const own of byPerson.values())assert.ok(longestStretch(own)<=lastResortHours)
  for(const own of byPerson.values())own.forEach((shift,i)=>{
    const previous=own[i-1]
    if(previous)assert.ok(shift.start>=previous.stop)
    // Eight hours between active shifts. Awake standby may start straight after its task, up to 8 active hours in a row.
    if(shift.task.sleep)return
    const worked=own.slice(0,i).filter(row=>!row.task.sleep)
    const last=worked.at(-1)
    if(!last||shift.start-last.stop>=8*3600000)return
    assert.equal(shift.start,last.stop)
    assert.equal(before.get(shift.task.id),last.task.id)
    let from=last.start
    for(const row of worked.toReversed())if(row.stop===from)from=row.start
    assert.ok(shift.stop-from<=8*3600000)
  })
}

test('a crew moves straight through its standby tasks and rests after the last one',t=>{
  const {w,owner,clock,patrol,first}=rotation(t,15,6)
  const shifts=w.savedShifts(owner)
  assert.equal(shifts.reduce((sum,shift)=>sum+shift.missing,0),0)
  checkRotation(shifts)
  // Whoever ends a patrol goes on to the first standby. Three shifts of six hours and six hours off are exactly one day, so
  // someone who always did all three would patrol at the same time every day. That is why the second step may be left out.
  const left=task=>shifts.filter(row=>row.task.id===task).flatMap(shift=>{
    const next=shifts.find(row=>row.task.id===task+1&&row.start===shift.stop)
    return next?idsOf(shift).map(id=>!idsOf(next).includes(id)):[]
  })
  assert.equal(left(1).filter(Boolean).length,0)
  assert.ok(left(2).filter(Boolean).length<=left(2).length/3,left(2).filter(Boolean).length+' of '+left(2).length)
  assert.ok(spread(w,owner,1,night)<=18,'night '+spread(w,owner,1,night))
  // Everyone takes turns at each of the three tasks.
  for(const task of [1,2,3]){
    const turns=w.roster(owner).filter(person=>person.role==='employee')
      .map(person=>shifts.filter(shift=>shift.task.id===task&&idsOf(shift).includes(person.id)).length)
    assert.ok(Math.max(...turns)-Math.min(...turns)<=2,`${task}: ${turns.join()}`)
  }
  const {standbyHours,totalHours}=workloadTotals(w,{id:'owner'},owner,'2090-04-05','2090-04-12')
  assert.deepEqual([standbyHours,totalHours],[8*7*24,11*7*24])

  // Planning again in the middle of the week keeps the crews that are already on duty moving in order.
  clock.now=Date.parse('2090-04-08T10:00Z')
  assert.equal(w.editTask('owner',owner,data({...patrol,taskId:1,title:'Patrol north'})),undefined)
  assert.equal(w.savedShifts(owner).reduce((sum,shift)=>sum+shift.missing,0),0)
  checkRotation(w.savedShifts(owner))

  // Without the direct move everything is still covered, by whoever is free.
  assert.equal(w.editTask('owner',owner,data({...first,taskId:2,follows:'',durationMode:'preferred',shiftHours:6})),undefined)
  assert.deepEqual(w.openPlaces(),[])
  checkRotation(w.savedShifts(owner))
})

test('standby without sleep is active work, so the same people leave open places and still get their rest',t=>{
  const {w,owner}=rotation(t,15,4,'')
  const shifts=w.savedShifts(owner)
  assert.ok(shifts.some(shift=>shift.missing))
  assert.ok(shifts.every(shift=>shift.stop-shift.start<=4*3600000))
  checkRotation(shifts)
})

test('a manager can place the same person in a task and in the standby after it, and nowhere closer',t=>{
  const {w,owner}=rotation(t,15,8)
  const find=(task,start)=>w.savedShifts(owner).find(shift=>shift.task.id===task&&shift.start===Date.parse(start))
  // Places that open elsewhere because of the choice are shown first, and then confirmed.
  const assign=(shift,id)=>{
    const save=more=>w.setShiftStaffing('owner',owner,data({staff:shift.task.id,starts:shift.start,stops:shift.stop,shiftDate:shift.date,person:id,...more}))
    const answer=save()
    return answer?.warning?save({confirmed:answer.warning.token}):answer
  }
  assert.equal(assign(find(1,'2090-04-07T08:00Z'),'crew05'),undefined)
  assert.equal(assign(find(2,'2090-04-07T16:00Z'),'crew05'),undefined)
  assert.ok(idsOf(find(1,'2090-04-07T08:00Z')).includes('crew05')&&idsOf(find(2,'2090-04-07T16:00Z')).includes('crew05'))
  assert.match(assign(find(1,'2090-04-07T16:00Z'),'crew05'),/חפיפה או מנוחה/)
  checkRotation(w.savedShifts(owner))
})

test('the order of a rotation stays a single line inside one team',t=>{
  const {db,w,owner,patrol,first,second}=rotation(t,4,8)
  assert.match(w.createTask('owner',owner,data({...first,title:'Another'})),/כבר עוברים אל ״Standby A״/)
  assert.match(w.editTask('owner',owner,data({...patrol,taskId:1,standby:1,follows:3})),/חוזר לאותה משימה/)
  assert.match(w.editTask('owner',owner,data({...first,taskId:2,follows:2})),/מאותו צוות/)
  assert.match(w.createTask('owner',owner,data({...first,team:2,follows:3})),/מאותו צוות/)
  // An editor without the staffing right keeps the rotation as it is.
  w.setPermissions('owner',data({team:1,accountId:'manager',target:'manager',right:'editTask'}))
  assert.equal(w.editTask('manager',w.context('manager'),data({...second,taskId:3,title:'Renamed',standby:'',follows:''})),undefined)
  const renamed=w.tasks(owner).find(task=>task.id===3)
  assert.deepEqual([renamed.title,renamed.standby,renamed.sleep,renamed.follows_task_id],['Renamed',1,1,2])
  // Removing a task leaves the one after it as standby with normal rest.
  assert.equal(w.cancelTask(owner,data({taskId:2})),undefined)
  const last=w.tasks(owner).find(task=>task.id===3)
  assert.deepEqual([last.standby,last.follows_task_id],[1,null])
  assert.equal(db.prepare('SELECT count(*) AS n FROM account_task_standby').get().n,2)
})

test('a small change keeps the people of every shift it does not touch',t=>{
  const {w,owner}=rotation(t,15,6)
  const before=w.savedShifts(owner)
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  w.submitRequest('crew04',w.context('crew04'),data({start:'2090-04-07',end:'2090-04-08',reason:'Course'}))
  assert.equal(approve(w,'manager',1),undefined)
  const after=w.savedShifts(owner)
  checkRotation(after)
  const lost=before.flatMap((shift,i)=>idsOf(shift).filter(id=>!idsOf(after[i]).includes(id)).map(id=>[id,shift.date]))
  // The week under way ends on Saturday the 8th. Later shifts may move more, to stay even.
  const settled=lost.filter(([,date])=>date<='2090-04-08')
  // Fourteen people leave no spare time in this rotation, so filling its places moves some of them.
  assert.ok(settled.length<=40,`${settled.length} assignments changed`)
  // The same request again changes nothing.
  w.syncShifts('owner','task')
  assert.deepEqual(summary(w.savedShifts(owner)),summary(after))
})

test('open places are explained with changes that were tried, and nothing is saved',t=>{
  const {w,owner,first,second}=rotation(t,15,4,'')
  const before=summary(w.savedShifts(owner))
  const [{missing}]=w.openPlaces()
  const found=w.explainGaps(1)
  assert.equal(found.places,missing)
  assert.equal(found.team,15)
  assert.ok(found.why.busy&&found.why.resting)
  // The change that closes everything comes first.
  const [sleep]=found.options
  assert.deepEqual([sleep.kind,sleep.tasks.map(task=>task.title),sleep.places],['sleep',['Standby A','Standby B'],0])
  assert.ok(found.options.every(option=>option.places<missing))
  assert.deepEqual(summary(w.savedShifts(owner)),before)
  // The offer holds when the manager takes it.
  for(const [taskId,task] of [[2,first],[3,second]])assert.equal(w.editTask('owner',owner,data({...task,taskId,sleep:1})),undefined)
  assert.deepEqual(w.openPlaces(),[])
  assert.equal(w.explainGaps(1),null)
})

test('patrols stay covered with people away, and standby goes short first when nothing else is left',t=>{
  const {w,owner}=rotation(t,15,6)
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  const away=n=>{
    const id='crew'+String(n).padStart(2,'0')
    w.submitRequest(id,w.context(id),data({start:'2090-04-06',end:'2090-04-12',reason:'Course'}))
    const {id:requestId}=w.requests('manager',w.context('manager')).find(row=>row.account_id===id)
    assert.equal(approve(w,'manager',requestId),undefined)
  }
  // Thirteen people cannot cover eleven places and still get their time off, so only standby goes short.
  for(const absent of [[0,1],[2,3,4]]){
    absent.forEach(away)
    const shifts=w.savedShifts(owner)
    assert.ok(shifts.some(shift=>shift.missing))
    assert.ok(shifts.filter(shift=>shift.missing).every(shift=>shift.task.standby))
    checkRotation(shifts)
  }
})

test('sleep is kept only on standby and can be removed',t=>{
  const {w,owner,patrol,first}=rotation(t,15,6)
  const sleeps=()=>w.tasks(owner).toSorted((a,b)=>a.id-b.id).map(task=>task.sleep)
  assert.deepEqual(sleeps(),[0,1,1])
  assert.equal(w.editTask('owner',owner,data({...patrol,taskId:1,sleep:1})),undefined)
  assert.equal(w.editTask('owner',owner,data({...first,taskId:2,sleep:''})),undefined)
  assert.deepEqual(sleeps(),[0,0,1])
})

// The most and the least that anyone in a team has of one measure, in hours.
function spread(w,owner,team,hoursOf) {
  const members=w.roster(owner).filter(person=>person.team_id===team&&person.role==='employee')
  const sums=new Map(members.map(person=>[person.id,0]))
  for(const shift of w.savedShifts(owner).filter(shift=>shift.task.team_id===team))
    for(const {id} of shift.people)sums.set(id,sums.get(id)+hoursOf(shift))
  const values=[...sums.values()]
  return +(Math.max(...values)-Math.min(...values)).toFixed(3)
}
const all=shift=>(shift.stop-shift.start)/3600000,active=shift=>shift.task.sleep?0:all(shift)
const night=shift=>shift.task.sleep?0:shift.night/3600000,only=title=>shift=>shift.task.title===title?all(shift):0

test('a rotation shares patrols, standby and patrol nights as evenly as the shifts allow, also after an uneven plan',t=>{
  const {w,owner,patrol,first,second}=rotation(t,15,4,'')
  // Shifts last four or five hours, so the most and the least of one task are at most two shifts apart.
  const even=()=>{
    assert.deepEqual(w.openPlaces(),[])
    for(const title of ['Patrol','Standby A','Standby B'])assert.ok(spread(w,owner,1,only(title))<=8,title+' '+spread(w,owner,1,only(title)))
    assert.ok(spread(w,owner,1,night)<=6,'night '+spread(w,owner,1,night))
    checkRotation(w.savedShifts(owner))
  }
  for(const [taskId,task] of [[2,first],[3,second]])assert.equal(w.editTask('owner',owner,data({...task,taskId,sleep:1})),undefined)
  assert.equal(w.editTask('owner',owner,data({...patrol,taskId:1,durationMode:'automatic',ceilingHours:8})),undefined)
  even()
  assert.equal(typeof w.replan('owner',owner,data({team:1})),'number')
  even()
})

test('teams with a guard post and day tasks share hours, tasks and nights within one shift',t=>{
  const {db,w,owner}=fixture(t,'2090-04-01T09:00Z')
  db.exec("DELETE FROM account_memberships WHERE role='employee'")
  for(const team of [1,2])for(let n=0;n<15;n++){
    const id=`t${team}-${String(n).padStart(2,'0')}`
    db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,`${id}@example.test`,id,'Sample','','')
    db.prepare("INSERT INTO account_memberships VALUES (?,?,'employee')").run(id,team)
  }
  const auto={start:'2090-04-02',end:'2090-04-08',fromTime:'07:00',toTime:'22:00',mode:'daily',durationMode:'automatic',ceilingHours:4}
  const guard={...auto,title:'Guard',team:1,headcount:3}
  const tower={...auto,title:'Tower',team:2,headcount:1,mode:'continuous',end:'2090-04-09',toTime:'07:00'}
  // The tower was first planned in long shifts, so the plan people know is uneven.
  for(const task of [guard,{...tower,durationMode:'preferred',shiftHours:8},{...auto,title:'Junction',team:2,headcount:2}])
    assert.equal(w.createTask('owner',owner,data(task)),undefined)
  assert.equal(w.editTask('owner',owner,data({...tower,taskId:2})),undefined)
  assert.deepEqual(w.openPlaces(),[])
  // 84 places of 3:45 hours for 15 people: five or six shifts each. No shift is at night.
  assert.ok(spread(w,owner,1,all)<=3.75)
  assert.equal(spread(w,owner,1,night),0)
  // 49 night hours in shifts of 1 to 4 night hours, and 98 shifts of up to 4 hours.
  assert.ok(spread(w,owner,2,night)<=2,'night '+spread(w,owner,2,night))
  assert.ok(spread(w,owner,2,all)<=4)
  for(const title of ['Tower','Junction'])assert.ok(spread(w,owner,2,only(title))<=4,title)
})

test('planning again keeps manual choices and is limited to managers of that team',t=>{
  const {w,owner}=rotation(t,15,6)
  const [shift]=w.savedShifts(owner).filter(shift=>!shift.locked&&shift.date==='2090-04-07')
  const chosen=idsOf(shift)
  assert.equal(w.setShiftStaffing('owner',owner,data({staff:shift.task.id,starts:shift.start,stops:shift.stop,shiftDate:shift.date,person:chosen[0]})),undefined)
  assert.match(w.replan('crew01',w.context('crew01'),data({team:1})),/אין הרשאה/)
  assert.match(w.replan('other',w.context('other'),data({team:1})),/אין הרשאה/)
  assert.equal(typeof w.replan('owner',owner,data({team:1})),'number')
  const after=w.savedShifts(owner).find(item=>item.task.id===shift.task.id&&item.start===shift.start)
  assert.deepEqual([idsOf(after).includes(chosen[0]),after.manual],[true,true])
  // Nothing is left to change the second time.
  assert.equal(w.replan('owner',owner,data({team:1})),0)
})

test('nobody is on duty for more than 18 hours, also when a plan with longer stretches is already under way',t=>{
  const {db,w,owner,clock}=rotation(t,15,6)
  const crew=w.roster(owner).filter(person=>person.role==='employee').map(person=>person.id)
  const longest=from=>Math.max(...crew.map(id=>longestStretch(ownShifts(w.savedShifts(owner),id).filter(shift=>shift.start>=from))))
  assert.deepEqual(w.openPlaces(),[])
  assert.equal(longest(0),18)
  // The same person stands by for two days, as an older version could plan it.
  clock.now=Date.parse('2090-04-08T10:00Z')
  const moment=Date.parse('2090-04-08T13:00Z')
  const put=db.prepare('UPDATE saved_shifts SET people=?,missing=0 WHERE task_id=? AND starts=? AND stops=?')
  for(const shift of w.savedShifts(owner).filter(shift=>shift.task.id===3&&shift.start<moment))
    put.run(JSON.stringify(['crew00',...idsOf(shift).filter(id=>id!=='crew00').slice(0,3)]),3,shift.start,shift.stop)
  for(const shift of w.savedShifts(owner).filter(shift=>shift.task.id!==3&&shift.start<moment&&idsOf(shift).includes('crew00')))
    put.run(JSON.stringify(idsOf(shift).filter(id=>id!=='crew00')),shift.task.id,shift.start,shift.stop)
  const past=w.savedShifts(owner).filter(shift=>shift.start<=moment)
  assert.equal(typeof w.replan('owner',owner,data({team:1})),'number')
  const after=w.savedShifts(owner)
  assert.deepEqual(summary(after.filter(shift=>shift.start<=moment)),summary(past))
  // Time off comes first for someone who is already past the limit.
  const next=after.find(shift=>shift.start>moment&&idsOf(shift).includes('crew00'))
  assert.ok(next.start-past.filter(shift=>idsOf(shift).includes('crew00')).at(-1).stop>=4*3600000)
  assert.ok(longest(moment)<=18)
})

test('a plan that breaks a rule is refused, whatever the planner believes',t=>{
  const {w,owner}=rotation(t,15,6)
  const tasks=w.tasks(owner),people=w.roster(owner),planned=w.savedShifts(owner)
  const check=(change,more={})=>{
    const shifts=planned.map(shift=>({...shift,people:[...shift.people]}))
    change(shifts)
    for(const shift of shifts)shift.missing=shift.required-shift.people.length
    return [...new Set(checkPlan({planned:shifts,started:[],tasks,people,absences:[],activities:[],...more}).map(problem=>problem.kind))]
  }
  assert.deepEqual(check(()=>{}),[])
  const crew=people.find(person=>person.id==='crew00')
  assert.ok(check(shifts=>{for(const shift of shifts)if(shift.task.id===3)shift.people=[crew]}).includes('stretch'))
  assert.ok(check(shifts=>{for(const shift of shifts.slice(0,3))shift.people=[crew]}).includes('overlap'))
  assert.ok(check(shifts=>{for(const shift of shifts)if(shift.task.id===1)shift.people=[crew]}).includes('rest'))
  const {task,start,stop}=planned[20]
  assert.ok(check(()=>{},{started:[{task_id:task.id,starts:start,stops:stop,people:[]}]}).includes('past'))
  assert.deepEqual(check(()=>{},{absences:[{account_id:'crew00',start_date:'2090-04-05',end_date:'2090-04-12'}]}),['absent'])
})

test('many absences on one day change the hours of that day only',t=>{
  const {db,w,owner}=fixture(t,'2090-04-01T09:00Z')
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  db.exec("DELETE FROM account_memberships WHERE role='employee'")
  for(let n=0;n<15;n++){
    const id='guard'+String(n).padStart(2,'0')
    db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,`${id}@example.test`,id,'Sample','','')
    db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  }
  assert.equal(w.createTask('owner',owner,data({title:'Guard',team:1,headcount:3,mode:'daily',start:'2090-04-02',end:'2090-04-08',
    fromTime:'07:00',toTime:'22:00',durationMode:'automatic',ceilingHours:4})),undefined)
  const hours=()=>w.savedShifts(owner).filter(shift=>shift.date!=='2090-04-05').map(shift=>[shift.start,shift.stop]),before=hours()
  const busy=[...new Set(w.savedShifts(owner).filter(shift=>shift.date==='2090-04-05').flatMap(idsOf))].slice(0,4)
  for(const id of busy){
    w.submitRequest(id,w.context(id),data({start:'2090-04-05',end:'2090-04-05',reason:'Course'}))
    const {id:requestId}=w.requests('manager',w.context('manager')).find(row=>row.account_id===id)
    assert.equal(w.decide('manager',w.context('manager'),data({requestId,decision:'approve'})),undefined)
  }
  assert.deepEqual(w.openPlaces(),[])
  assert.deepEqual(hours(),before)
})

test('a manager sets the longest stretch and the time off of a rotation, and an empty field returns to the default',t=>{
  const {w,owner,second}=rotation(t,20,4)
  const limits=()=>{const {stretch_minutes,off_minutes}=w.tasks(owner).find(task=>task.id===1);return [stretch_minutes,off_minutes]}
  const save=more=>w.editTask('owner',owner,data({...second,taskId:3,...more}))
  assert.deepEqual(limits(),[null,null])
  assert.equal(save({stretchHours:12,offHours:8}),undefined)
  assert.deepEqual(limits(),[720,480])
  const crew=w.roster(owner).filter(person=>person.role==='employee').map(person=>ownShifts(w.savedShifts(owner),person.id))
  assert.deepEqual(w.openPlaces(),[])
  assert.ok(crew.every(own=>longestStretch(own,8)<=12))
  // A form without the fields keeps the limits.
  assert.equal(save({}),undefined)
  assert.deepEqual(limits(),[720,480])
  assert.match(save({stretchHours:25,offHours:8}),/בין שעה ל־24 שעות/)
  assert.equal(save({stretchHours:'',offHours:''}),undefined)
  assert.deepEqual(limits(),[null,null])
})

test('the effect of a request is shown before approval and saves nothing',t=>{
  const {db,w,owner}=rotation(t,15,6)
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  w.submitRequest('crew04',w.context('crew04'),data({start:'2090-04-07',end:'2090-04-08',reason:'Course'}))
  const before=summary(w.savedShifts(owner)),manager=w.context('manager'),request=()=>w.requests('manager',manager)[0]
  const effect=w.leaveEffect('manager',manager,request())
  assert.deepEqual(summary(w.savedShifts(owner)),before)
  assert.equal(request().status,'review')
  assert.ok(effect.changed>0&&!effect.blocked)
  assert.equal(w.leaveEffect('crew04',w.context('crew04'),request()),null)
  // The approval does what was shown.
  assert.equal(w.decide('manager',manager,data({requestId:1,decision:'approve',confirmed:effect.token})),undefined)
  const after=summary(w.savedShifts(owner))
  assert.equal(after.filter((row,i)=>row.join()!==before[i].join()).length,effect.changed)
  assert.equal(w.openPlaces().reduce((sum,row)=>sum+row.missing,0),effect.gaps.reduce((sum,gap)=>sum+gap.missing,0))
})

test('leave for part of a day keeps the person free only in those hours',t=>{
  const shift=(start,stop)=>({start:Date.parse(start),stop:Date.parse(stop)})
  const task={id:1,team_id:1,title:'Desk',headcount:1,start_date:'2090-04-05',end_date:'2090-04-05',start_time:'08:00',end_time:'20:00',max_shift_minutes:240}
  const absence={account_id:'a',start_date:'2090-04-05',end_date:'2090-04-05',starts:Date.parse('2090-04-05T13:00Z'),stops:Date.parse('2090-04-05T18:00Z')}
  const plan=planShifts([task],[{id:'a',team_id:1,role:'employee'}],[absence],'2090-04-05')
  const away=shift('2090-04-05T13:00Z','2090-04-05T18:00Z')
  assert.ok(plan.some(row=>row.people.length))
  assert.ok(plan.every(row=>!row.people.length||row.stop<=away.start||row.start>=away.stop))
})

test('a saved plan that breaks a rule is planned again when the database opens',t=>{
  const {db,w,owner}=rotation(t,15,6)
  const before=summary(w.savedShifts(owner))
  w.importShifts()
  assert.deepEqual(summary(w.savedShifts(owner)),before)
  // One person stays on duty for the whole week, as an older version could leave it.
  db.exec(`UPDATE saved_shifts SET people='["crew00","crew01","crew02","crew03"]',missing=0 WHERE task_id=3`)
  w.importShifts()
  assert.deepEqual(w.openPlaces(),[])
  assert.ok(longestStretch(ownShifts(w.savedShifts(owner),'crew00'))<=18)
})

test('one stretch over the last limit in a published week is corrected without a new plan for the week',t=>{
  const {db,w,owner,clock}=rotation(t,15,6)
  clock.now=Date.parse('2090-04-06T07:00Z')
  // An older version could leave someone on standby for longer than the limit is now.
  const saved=w.savedShifts(owner),tooLong=()=>{
    for(const shift of saved.filter(shift=>shift.task.standby&&shift.date==='2090-04-09'))for(let n=0;n<15;n++){
      const id='crew'+String(n).padStart(2,'0'),own=ownShifts(saved,id)
      if(own.some(other=>other.start<shift.stop&&shift.start<other.stop))continue
      if(longestStretch([...own,shift].sort((a,b)=>a.start-b.start))>lastResortHours)return [shift,id]
    }
  }
  const [shift,id]=tooLong()
  db.prepare('UPDATE saved_shifts SET people=? WHERE task_id=? AND starts=?').run(JSON.stringify([id,...idsOf(shift).slice(1)]),shift.task.id,shift.start)
  const before=w.savedShifts(owner)
  assert.ok(longestStretch(ownShifts(before,id))>lastResortHours)
  w.importShifts()
  const after=w.savedShifts(owner)
  checkRotation(after)
  const lost=before.flatMap((shift,i)=>idsOf(shift).filter(id=>!idsOf(after[i]).includes(id)))
  assert.ok(lost.length&&lost.length<=25,`${lost.length} assignments changed`)
})

test('a change in one team keeps the saved shifts of every other team exactly',t=>{
  const {db,w,owner}=rotation(t,15,6)
  const other=()=>w.savedShifts(owner).filter(shift=>shift.task.team_id===1).map(shift=>[shift.task.title,shift.start,shift.stop,idsOf(shift).join(),shift.missing,shift.manual])
  const before=other()
  for(let n=0;n<6;n++){
    const id='desk'+n
    db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,`${id}@example.test`,id,'Sample','','')
    db.prepare("INSERT INTO account_memberships VALUES (?,2,'employee')").run(id)
  }
  assert.equal(w.createTask('owner',owner,data({title:'Desk',team:2,headcount:1,mode:'daily',start:'2090-04-05',end:'2090-04-10',
    fromTime:'08:00',toTime:'16:00',durationMode:'automatic',ceilingHours:4})),undefined)
  assert.deepEqual(other(),before)
  w.submitRequest('desk1',w.context('desk1'),data({start:'2090-04-07',end:'2090-04-08',reason:'Course'}))
  assert.equal(w.decide('owner',owner,data({requestId:1,decision:'approve'})),'הבקשה כבר השתנתה או שאין הרשאה להחליט עליה.')
  db.exec("UPDATE account_requests SET status='final'")
  assert.equal(w.decide('owner',owner,data({requestId:1,decision:'approve'})),undefined)
  assert.deepEqual(other(),before)
})

// The longest time on duty of anyone, read from the finished plan.
const longestOf=shifts=>Math.max(...new Set(shifts.flatMap(idsOf)).values().map(id=>longestStretch(ownShifts(shifts,id))))

test('one absence never costs anyone more than 18 hours in a row when a full plan without that exists',t=>{
  for(const [id,start,end] of [['crew01','2090-04-07','2090-04-07'],['crew14','2090-04-07','2090-04-08'],['crew05','2090-04-09','2090-04-10']]){
    const {db,w,owner,patrol,clock}=rotation(t,15,6)
    assert.equal(w.editTask('owner',owner,data({...patrol,taskId:1,durationMode:'automatic',ceilingHours:8})),undefined)
    clock.now=Date.parse('2090-04-05T10:00Z')
    w.submitRequest(id,w.context(id),data({start,end,reason:'Course'}))
    db.exec("UPDATE account_requests SET status='final'")
    assert.equal(w.decide('owner',owner,data({requestId:1,decision:'approve'})),undefined)
    const after=w.savedShifts(owner)
    assert.deepEqual(w.openPlaces(),[])
    checkRotation(after)
    assert.ok(longestOf(after)<=18,`${id}: ${longestOf(after)} hours in a row`)
  }
})

// Where the last resort is not enough, a little standby may stay open. Active tasks do not.
function checkOpen(shifts) {
  const open=shifts.filter(shift=>shift.missing)
  assert.ok(open.every(shift=>shift.task.standby))
  assert.ok(open.reduce((sum,shift)=>sum+shift.missing,0)<=8)
}

test('one absence in a rotation without spare people is covered and moves few people',t=>{
  const {db,w,owner}=rotation(t,15,6)
  const before=w.savedShifts(owner)
  w.submitRequest('crew04',w.context('crew04'),data({start:'2090-04-07',end:'2090-04-07',reason:'Course'}))
  db.exec("UPDATE account_requests SET status='final'")
  assert.equal(approve(w,'owner',1),undefined)
  const after=w.savedShifts(owner)
  checkOpen(w.savedShifts(owner))
  checkRotation(after)
  const lost=before.flatMap((shift,i)=>idsOf(shift).filter(id=>!idsOf(after[i]).includes(id)))
  assert.ok(lost.length<=30,`${lost.length} assignments changed`)
})

test('with two people away nobody passes 20 hours in a row, and the warning before approval names what stays open',t=>{
  const {db,w,owner,patrol,clock}=rotation(t,15,6)
  assert.equal(w.editTask('owner',owner,data({...patrol,taskId:1,durationMode:'automatic',ceilingHours:8})),undefined)
  clock.now=Date.parse('2090-04-06T07:00Z')
  const requestOf=id=>{
    w.submitRequest(id,w.context(id),data({start:'2090-04-09',end:'2090-04-09',reason:'Course'}))
    db.exec("UPDATE account_requests SET status='final' WHERE status='review'")
    return w.requests('owner',owner).find(row=>row.account_id===id)
  }
  assert.equal(approve(w,'owner',requestOf('crew03').id),undefined)
  assert.deepEqual(w.openPlaces(),[])
  const second=requestOf('crew07'),effect=w.leaveEffect('owner',owner,second)
  const warned=effect.worse.join(' ').matchAll(/([\d.]+) שעות ברצף/g).toArray().map(([,hours])=>Number(hours))
  assert.ok(effect.gaps.length&&warned.length)
  assert.ok(warned.every(hours=>hours>18&&hours<=20),warned.join())
  assert.equal(approve(w,'owner',second.id),undefined)
  const after=w.savedShifts(owner)
  assert.ok(longestOf(after)<=20,`${longestOf(after)} hours in a row`)
  assert.equal(Math.max(...warned),longestOf(after))
  assert.equal(after.reduce((sum,shift)=>sum+shift.missing,0),effect.gaps.reduce((sum,gap)=>sum+gap.missing,0))
  checkOpen(after)
  checkRotation(after)
})

test('what a pair of requests would leave open is exactly what approving one after the other leaves open',t=>{
  for(const order of [['crew03','crew07'],['crew07','crew03']]){
    const {db,w,owner,patrol,clock}=rotation(t,15,6)
    assert.equal(w.editTask('owner',owner,data({...patrol,taskId:1,durationMode:'automatic',ceilingHours:8})),undefined)
    clock.now=Date.parse('2090-04-06T07:00Z')
    for(const id of ['crew03','crew07'])w.submitRequest(id,w.context(id),data({start:'2090-04-09',end:'2090-04-09',reason:'Course'}))
    db.exec("UPDATE account_requests SET status='final'")
    const requestOf=id=>w.requests('owner',owner).find(row=>row.account_id===id)
    const saved=JSON.stringify(w.savedShifts(owner)),{together,names}=w.leaveEffect('owner',owner,requestOf(order[0]))
    assert.deepEqual(names,[order[1]+' Sample'])
    assert.ok(together.length)
    assert.equal(JSON.stringify(w.savedShifts(owner)),saved)
    for(const id of order)assert.equal(approve(w,'owner',requestOf(id).id),undefined)
    assert.deepEqual(together.map(({title,starts,stops,missing})=>[title,starts,stops,missing]),
      w.savedShifts(owner).filter(shift=>shift.missing).map(shift=>[shift.task.title,shift.start,shift.stop,shift.missing]))
  }
})

test('approving leave in a published week never rebuilds it, also after earlier approvals',t=>{
  const {db,w,owner,patrol,clock}=rotation(t,15,6)
  assert.equal(w.editTask('owner',owner,data({...patrol,taskId:1,durationMode:'automatic',ceilingHours:8})),undefined)
  clock.now=Date.parse('2090-04-06T07:00Z')
  // Who works in which task and when, by the hour.
  const hours=()=>new Set(w.savedShifts(owner).flatMap(shift=>idsOf(shift).flatMap(id=>
    Array.from({length:(shift.stop-shift.start)/3600000},(_,i)=>`${shift.task.id} ${shift.start/3600000+i} ${id}`))))
  for(const [id,day] of [['crew03','2090-04-09'],['crew07','2090-04-09'],['crew11','2090-04-11']]){
    const before=hours()
    w.submitRequest(id,w.context(id),data({start:day,end:day,reason:'Course'}))
    db.exec("UPDATE account_requests SET status='final' WHERE status='review'")
    const {id:requestId}=w.requests('owner',owner).find(row=>row.account_id===id)
    assert.equal(approve(w,'owner',requestId),undefined)
    const after=hours(),lost=[...before].filter(hour=>!after.has(hour)).length
    assert.ok(lost<=400,`${id}: ${lost} hours moved`)
    checkOpen(w.savedShifts(owner))
    checkRotation(w.savedShifts(owner))
  }
})
