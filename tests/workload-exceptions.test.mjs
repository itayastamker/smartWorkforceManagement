import test from 'node:test'
import assert from 'node:assert/strict'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { limitBreaks, loadOutliers, newBreaks, sameBreaks } from '../src/workload-exceptions.mjs'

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

test('one known break does not hide a second one that touches the same hours',()=>{
  const item=(start,stop)=>({kind:'stretch',person:{id:'a'},start,stop,length:20})
  const old=item(16,36),before=item(0,20),after=item(24,44)
  assert.deepEqual(newBreaks([old],[before,after]),[before])
  assert.equal(sameBreaks([before,after],[old]).get(after),old)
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
  assert.match(sent[0],/חריגה בעומס מחכה להחלטה שלך · crew0\d Sample, מנוחה של 2 שעות בלבד מ־07\.04\.2090 בשעה 16:00/)
  // Another change that leaves it as it is says nothing more.
  create({title:'Kitchen',fromTime:'08:00',toTime:'12:00',shiftHours:4,start:'2090-04-11'})
  assert.equal(alerts(db,'manager').length,1)
  assert.equal(alerts(db,'owner').length,0)
})

// Three people are away from a rotation that has just enough people, so the plan needs stretches of 20 hours.
function tightRotation(t) {
  const base=fixture(t,16),{db,w,create}=base,manager=()=>w.context('manager')
  const patrol={title:'Patrol',mode:'continuous',start:'2090-04-08',end:'2090-04-14',fromTime:'07:00',toTime:'07:00',shiftHours:4,headcount:3}
  create(patrol)
  create({...patrol,title:'Standby A',headcount:4,standby:1,sleep:1,follows:1})
  create({...patrol,title:'Standby B',headcount:4,standby:1,sleep:1,follows:2})
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  for(const id of ['crew00','crew01','crew02']){
    assert.equal(w.submitRequest(id,w.context(id),data({start:'2090-04-10',fromTime:'08:00',end:'2090-04-11',toTime:'20:00',reason:'Course'})),undefined)
    const {id:requestId}=db.prepare('SELECT max(id) AS id FROM account_requests').get()
    const effect=w.leaveEffect('manager',manager(),w.requests('manager',manager()).find(row=>row.id===requestId))
    assert.equal(w.decide('manager',manager(),data({requestId,decision:'approve',confirmed:effect.token})),undefined)
  }
  return base
}
const people=w=>new Map(w.savedShifts({role:'owner'}).map(shift=>[`${shift.task.id}:${shift.start}`,shift.people.map(({id})=>id).sort().join()]))
const missing=w=>w.savedShifts({role:'owner'}).reduce((sum,shift)=>sum+shift.missing,0)

test('a stretch that is too long can be solved, and only what was shown changes',t=>{
  const {db,w,owner}=tightRotation(t)
  const breaks=limitBreaks(w,owner),ask=item=>({kind:item.kind,personId:item.person.id,start:item.start})
  assert.ok(breaks.length)
  const answers=breaks.map(item=>[item,w.solutions('owner',owner,ask(item)).options])
  // Every stretch has a way out, at the least an open place.
  for(const [,options] of answers)assert.ok(options.length&&options.every(option=>option.done))
  // The hours shown are of this stretch, also when the same person has another long one later.
  for(const [item,options] of answers)for(const {effects:[own]} of options){
    assert.equal(own.stretch[0],item.length)
    assert.ok(own.stretch[1]<=item.limit)
  }
  const same=(a,b)=>a.kind===b.kind&&a.person.id===b.person.id&&a.start===b.start
  for(const opens of [false,true]){
    const current=limitBreaks(w,owner).map(item=>[item,w.solutions('owner',owner,ask(item)).options.find(option=>Boolean(option.opens)===opens)]).find(([,option])=>option)
    if(!opens&&!current)continue
    const [item,option]=current,before=people(w),open=missing(w)
    const form=token=>data({kind:item.kind,person:item.person.id,start:item.start,token})
    assert.match(w.applySolution('owner',owner,form('0')),/הלוח השתנה/)
    assert.deepEqual(people(w),before)
    assert.equal(w.applySolution('owner',owner,form(option.token)),undefined)
    const after=people(w),changed=[...after].filter(([key,ids])=>before.get(key)!==ids).map(([key])=>key).sort()
    assert.deepEqual(changed,option.moves.map(({shift})=>`${shift.task.id}:${shift.start}`).sort())
    assert.equal(missing(w),open+(opens?1:0))
    const left=limitBreaks(w,owner)
    assert.ok(!left.some(other=>same(other,item)))
    // Nobody else passes a limit because of it.
    assert.deepEqual(newBreaks(breaks,left),[])
    // It is a manual choice, so planning again keeps it.
    assert.ok(w.shiftOverrides({role:'owner'}).length)
    assert.match(w.applySolution('owner',owner,form(option.token)),/הלוח השתנה/)
  }
  assert.ok(db.prepare('SELECT count(*) AS n FROM shift_notices').get().n)
})

test('an uneven load is solved with trades that make nobody else an exception',t=>{
  const {db,w,owner,create}=fixture(t,6)
  create({title:'Night',start:'2090-04-08',end:'2090-04-13',fromTime:'00:00',toTime:'08:00',shiftHours:8})
  create({title:'Day',start:'2090-04-08',end:'2090-04-13',fromTime:'10:00',toTime:'18:00',shiftHours:8})
  // One person has every night, and the others share the days.
  const saved=w.savedShifts(owner),put=db.prepare('UPDATE saved_shifts SET people=? WHERE task_id=? AND starts=?')
  saved.filter(shift=>shift.task.id===1).forEach(shift=>put.run('["crew00"]',1,shift.start))
  saved.filter(shift=>shift.task.id===2).forEach((shift,n)=>put.run(JSON.stringify(['crew0'+(n%5+1)]),2,shift.start))
  const [worst]=loadOutliers(w,{id:'owner'},owner).found
  assert.equal(worst.person.id,'crew00')
  const exception={kind:'load',personId:'crew00',start:0},{options}=w.solutions('owner',owner,exception)
  assert.ok(options.length)
  assert.equal(new Set(options.map(option=>option.token)).size,options.length)
  const [first]=options
  assert.equal(w.applySolution('owner',owner,data({kind:'load',person:'crew00',start:0,token:first.token})),undefined)
  const after=loadOutliers(w,{id:'owner'},owner).found
  assert.ok(!after.some(({person})=>person.id!=='crew00'))
  if(first.done)assert.deepEqual(after,[])
  assert.equal(missing(w),0)
  assert.deepEqual(limitBreaks(w,owner),[])
})

test('only someone who may change shifts gets solutions, and only for their own team',t=>{
  const {w,owner}=tightRotation(t),[item]=limitBreaks(w,owner)
  const ask={kind:item.kind,personId:item.person.id,start:item.start}
  assert.ok(w.solutions('manager',w.context('manager'),ask).options.length)
  assert.equal(w.solutions('other',w.context('other'),ask),null)
  assert.equal(w.solutions('crew05',w.context('crew05'),ask),null)
  const {token}=w.solutions('owner',owner,ask).options[0],form=data({kind:ask.kind,person:ask.personId,start:ask.start,token}),before=people(w)
  assert.equal(typeof w.applySolution('crew05',w.context('crew05'),form),'string')
  assert.equal(typeof w.applySolution('other',w.context('other'),form),'string')
  assert.deepEqual(people(w),before)
})

test('an approved exception stays as planned, and is asked about again only when it gets worse',t=>{
  const {db,w,owner,create,assign}=tightRotation(t)
  const [item]=limitBreaks(w,owner),before=people(w)
  const form=more=>data({kind:item.kind,person:item.person.id,start:item.start,length:item.length,...more})
  const approval=(...items)=>w.approvalsFor(items).get(items[0])
  assert.equal(approval(item),undefined)
  assert.match(w.approveException('owner',owner,form({length:item.length+1})),/הלוח השתנה/)
  assert.match(w.approveException('crew05',w.context('crew05'),form()),/אין הרשאה/)
  assert.match(w.approveException('other',w.context('other'),form()),/הלוח השתנה/)
  assert.equal(w.approveException('manager',w.context('manager'),form()),undefined)
  assert.deepEqual(people(w),before)
  assert.equal(approval(item).by,'manager Sample')
  assert.equal(approval({...item,length:item.length-hour}).by,'manager Sample')
  assert.equal(approval({...item,length:item.length+hour}),undefined)
  assert.equal(approval({...item,start:item.stop+hour,stop:item.stop+20*hour}),undefined)
  // One approval is for one stretch. Another one that touches the same hours has to be decided on.
  const earlier={...item,start:item.start-16*hour,stop:item.stop-16*hour},later={...item,start:item.start+8*hour,stop:item.stop+8*hour}
  assert.equal(approval(earlier,later),undefined)
  assert.equal(approval(later,earlier).by,'manager Sample')
  assert.equal(w.approveException('owner',owner,form({undo:1})),undefined)
  assert.equal(approval(item),undefined)
  assert.deepEqual(people(w),before)
})

test('a declined exception leaves an empty place that planning keeps empty until someone is chosen',t=>{
  const {db,w,owner,create}=tightRotation(t),manager=w.context('manager')
  const item=limitBreaks(w,owner)[0],ask={kind:item.kind,personId:item.person.id,start:item.start}
  const option=w.solutions('manager',manager,ask).options.find(option=>option.opens),[{shift}]=option.moves
  const now=()=>w.savedShifts(owner).find(other=>other.task.id===shift.task.id&&other.start===shift.start)
  const has=()=>now().people.some(({id})=>id===item.person.id)
  assert.deepEqual(w.placesToFill(owner),[])
  assert.equal(w.applySolution('manager',manager,data({kind:item.kind,person:item.person.id,start:item.start,token:option.token})),undefined)
  assert.equal(now().missing,1)
  assert.ok(!has())
  const [place]=w.placesToFill(manager)
  assert.deepEqual([place.shift.start,place.names],[shift.start,[item.person.id+' Sample']])
  assert.deepEqual(w.placesToFill(w.context('other')),[])
  // Neither a new plan nor another change to the team fills it.
  assert.equal(typeof w.replan('manager',manager,data({team:1})),'number')
  assert.ok(now().missing===1&&!has())
  create({title:'Extra',start:'2090-04-14',end:'2090-04-14',fromTime:'08:00',toTime:'10:00',shiftHours:2})
  assert.ok(now().missing===1&&!has())
  // Back to automatic planning, the same person still does not return to it.
  const slot={staff:shift.task.id,date:shift.date,starts:shift.start,stops:shift.stop}
  const back=w.setShiftStaffing('manager',manager,data({...slot,reset:1}))
  if(back)assert.equal(w.setShiftStaffing('manager',manager,data({...slot,reset:back.warning.token})),undefined)
  assert.ok(!has())
  // Choosing them by hand is a new decision, and it counts.
  const chosen=data(slot)
  for(const {id} of now().people.slice(0,now().required-1))chosen.append('person',id)
  chosen.append('person',item.person.id)
  let answer=w.setShiftStaffing('manager',manager,chosen)
  if(answer?.warning){
    // Nothing is saved before the confirmation, so the refusal still holds.
    assert.equal(w.refusals().length,1)
    chosen.set('confirmed',answer.warning.token)
    answer=w.setShiftStaffing('manager',manager,chosen)
  }
  if(answer===undefined){
    assert.ok(has())
    assert.equal(w.refusals().length,0)
  }else assert.equal(w.refusals().length,1)
})

test('an empty place is filled with someone who gets no exception from it',t=>{
  const {db,w,owner,create,assign}=fixture(t,6)
  create({title:'Desk',start:'2090-04-09',end:'2090-04-09',fromTime:'00:00',toTime:'08:00',shiftHours:8})
  create({title:'Gate',start:'2090-04-09',end:'2090-04-09',fromTime:'10:00',toTime:'18:00',shiftHours:8})
  const [desk,gate]=w.savedShifts(owner)
  db.prepare('UPDATE saved_shifts SET people=? WHERE task_id=?').run('["crew00"]',1)
  db.prepare('UPDATE saved_shifts SET people=? WHERE task_id=?').run('["crew00"]',2)
  const [item]=limitBreaks(w,owner)
  assert.equal(item.kind,'rest')
  const {options}=w.solutions('owner',owner,{kind:'rest',personId:'crew00',start:item.start}),option=options.find(option=>option.opens)
  assert.equal(w.applySolution('owner',owner,data({kind:'rest',person:'crew00',start:item.start,token:option.token})),undefined)
  const [{shift}]=w.placesToFill(owner),free=w.freeFor('owner',owner,shift)
  assert.ok(free.length&&!free.some(({id})=>id==='crew00'))
  const place=`${shift.task.id}:${shift.start}:${shift.stop}`
  assert.match(w.fillPlace('owner',owner,data({place,person:'crew00'})),/הלוח השתנה/)
  assert.match(w.fillPlace('crew01',w.context('crew01'),data({place,person:free[0].id})),/אין הרשאה/)
  assert.equal(w.fillPlace('owner',owner,data({place,person:free[0].id})),undefined)
  assert.deepEqual(w.placesToFill(owner),[])
  assert.equal(missing(w),0)
  assert.deepEqual(limitBreaks(w,owner),[])
})

for(const leaving of [0,2,3,4])test(`an empty place outlives a new plan where shift lengths are automatic, also when ${leaving} people leave the team`,t=>{
  // 15 hours a day give shifts of 3:45, and a new plan for fewer people prefers 4 hours.
  const {db,w,owner,create}=fixture(t,12),manager=w.context('manager')
  const daily={durationMode:'automatic',ceilingHours:4,fromTime:'07:00',toTime:'22:00',start:'2090-04-08',end:'2090-04-14'}
  create({...daily,title:'Guard',headcount:2})
  create({...daily,title:'Gate',headcount:1})
  const hoursOf=()=>w.savedShifts(owner).map(shift=>[shift.task.id,shift.start,shift.stop].join(':')).sort()
  const slots=hoursOf(),saved=w.savedShifts(owner)
  assert.ok(saved.some(shift=>(shift.stop-shift.start)%hour))
  // Two active shifts with a short rest between them, as an older version may have saved them.
  const [first,,second]=saved.filter(shift=>shift.task.id===1&&shift.date==='2090-04-09'),id=first.people[0].id
  if(!second.people.some(person=>person.id===id))
    db.prepare('UPDATE saved_shifts SET people=? WHERE task_id=1 AND starts=?').run(JSON.stringify([id,second.people[1].id]),second.start)
  const item=limitBreaks(w,owner).find(item=>item.person.id===id&&item.kind==='rest')
  const option=w.solutions('manager',manager,{kind:'rest',personId:id,start:item.start}).options.find(option=>option.opens)
  assert.equal(w.applySolution('manager',manager,data({kind:'rest',person:id,start:item.start,token:option.token})),undefined)
  const [{shift}]=w.placesToFill(manager),place=`${shift.task.id}:${shift.start}:${shift.stop}`
  const now=()=>w.savedShifts(owner).find(other=>other.task.id===shift.task.id&&other.start===shift.start&&other.stop===shift.stop)
  const sameDay=()=>hoursOf().filter(key=>slots.includes(key)&&key.startsWith(shift.task.id+':')).length
  const gone=w.roster(owner).filter(person=>/^crew/.test(person.id)&&person.id!==id&&!shift.people.some(other=>other.id===person.id)).slice(0,leaving)
  for(const person of gone)db.prepare('DELETE FROM account_memberships WHERE account_id=?').run(person.id)
  for(let round=0;round<2;round++){
    assert.equal(typeof w.replan('manager',manager,data({team:1})),'number')
    assert.equal(now()?.missing,1)
    assert.ok(!now().people.some(person=>person.id===id))
    assert.equal(w.placesToFill(manager).length,1)
  }
  if(leaving)return
  assert.ok(sameDay()>=4)
  // Also when what the plan was made from is no longer known, as after an update.
  db.prepare('DELETE FROM team_plan_inputs').run()
  const others=people(w),[free]=w.freeFor('manager',manager,w.placesToFill(manager)[0].shift)
  assert.ok(free)
  assert.equal(w.fillPlace('manager',manager,data({place,person:free.id})),undefined)
  assert.deepEqual([...people(w)].filter(([key,ids])=>others.get(key)!==ids).map(([key])=>key),[`${shift.task.id}:${shift.start}`])
  assert.equal(typeof w.replan('manager',manager,data({team:1})),'number')
  assert.ok(now().people.some(person=>person.id===free.id))
  assert.equal(now().missing,0)
  // Taking one person off by hand works in the same hours too.
  const hand=now(),left=hand.people[0].id,form=()=>data({staff:hand.task.id,date:hand.date,starts:hand.start,stops:hand.stop,person:left})
  assert.equal(w.setShiftStaffing('manager',manager,form()),undefined)
  assert.equal(now().missing,1)
})

test('a choice by hand that makes an exception is shown before it is saved',t=>{
  const {w,owner}=tightRotation(t),manager=w.context('manager')
  let asked=null,form=null
  for(const shift of w.savedShifts(owner).filter(shift=>!shift.locked)){
    const free=w.roster(owner).filter(person=>person.role==='employee'&&!shift.people.some(({id})=>id===person.id))
    for(const person of free.slice(0,4)){
      form=data({staff:shift.task.id,date:shift.date,starts:shift.start,stops:shift.stop})
      for(const {id} of shift.people.slice(1))form.append('person',id)
      form.append('person',person.id)
      const before=people(w),answer=w.setShiftStaffing('manager',manager,form)
      if(!answer?.warning){if(answer===undefined)break;continue}
      assert.deepEqual(people(w),before)
      if(/חריגה חדשה/.test(answer.warning.text)){asked=answer.warning;break}
    }
    if(asked)break
  }
  assert.ok(asked)
  form.set('confirmed',asked.token)
  assert.equal(w.setShiftStaffing('manager',manager,form),undefined)
})

test('a new plan passes the usual limit no more often than the plan people know',t=>{
  const {db,w,create}=fixture(t,14),manager=w.context('manager')
  const patrol={title:'Patrol',mode:'continuous',start:'2090-04-08',end:'2090-04-17',fromTime:'07:00',toTime:'07:00',shiftHours:4,headcount:3}
  create(patrol)
  create({...patrol,title:'Standby A',headcount:4,standby:1,sleep:1,follows:1})
  create({...patrol,title:'Standby B',headcount:4,standby:1,sleep:1,follows:2})
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  assert.equal(w.submitRequest('crew00',w.context('crew00'),data({start:'2090-04-10',fromTime:'08:00',end:'2090-04-10',toTime:'20:00',reason:'Course'})),undefined)
  const [request]=w.requests('manager',manager),effect=w.leaveEffect('manager',manager,request)
  assert.equal(w.decide('manager',manager,data({requestId:request.id,decision:'approve',confirmed:effect.token})),undefined)
  const long=()=>limitBreaks(w,{role:'owner'}).filter(({kind})=>kind==='stretch').length,before=long(),open=missing(w)
  assert.ok(before)
  assert.equal(typeof w.replan('manager',manager,data({team:1})),'number')
  assert.ok(missing(w)<=open)
  assert.ok(long()<=before,`${before} before, ${long()} after`)
})

// The first hours of the plan are over, so a plan from the start no longer comes out the same by itself.
for(const hoursLater of [0,24,42])test(`planning again without a real gain moves nobody, ${hoursLater} hours later`,t=>{
  const {db,w,clock,create}=fixture(t,13),manager=w.context('manager')
  const patrol={title:'Patrol',mode:'continuous',start:'2090-04-08',end:'2090-04-17',fromTime:'07:00',toTime:'07:00',durationMode:'automatic',ceilingHours:4,headcount:3}
  create(patrol)
  create({...patrol,title:'Standby A',headcount:3,standby:1,sleep:1,follows:1})
  create({...patrol,title:'Standby B',headcount:3,standby:1,sleep:1,follows:2})
  w.setApproval('owner',data({team:1,accountId:'manager',enabled:1}))
  for(const id of ['crew00','crew01']){
    assert.equal(w.submitRequest(id,w.context(id),data({start:'2090-04-10',fromTime:'08:00',end:'2090-04-11',toTime:'20:00',reason:'Course'})),undefined)
    const {id:requestId}=db.prepare('SELECT max(id) AS id FROM account_requests').get()
    const effect=w.leaveEffect('manager',manager,w.requests('manager',manager).find(row=>row.id===requestId))
    assert.equal(w.decide('manager',manager,data({requestId,decision:'approve',confirmed:effect.token})),undefined)
  }
  clock.now+=hoursLater*hour
  const long=()=>limitBreaks(w,{role:'owner'}).filter(({kind})=>kind==='stretch').length
  const before=people(w),known=long(),open=missing(w)
  const moved=w.replan('manager',manager,data({team:1}))
  // Either nothing changes, or there are fewer open places or fewer long stretches.
  if(moved)assert.ok(missing(w)<open||missing(w)===open&&long()<known,`${moved} shifts moved`)
  else assert.deepEqual(people(w),before)
  assert.equal(w.replan('manager',manager,data({team:1})),0)
})

test('planning again divides uneven work, and then leaves it',t=>{
  const {db,w,owner,create}=fixture(t,6)
  create({title:'Night',start:'2090-04-08',end:'2090-04-13',fromTime:'00:00',toTime:'08:00',shiftHours:8})
  create({title:'Day',start:'2090-04-08',end:'2090-04-13',fromTime:'10:00',toTime:'18:00',shiftHours:8})
  // One person has every night, and the others share the days.
  const put=db.prepare('UPDATE saved_shifts SET people=? WHERE task_id=? AND starts=?')
  w.savedShifts(owner).filter(shift=>shift.task.id===1).forEach(shift=>put.run('["crew00"]',1,shift.start))
  w.savedShifts(owner).filter(shift=>shift.task.id===2).forEach((shift,n)=>put.run(JSON.stringify(['crew0'+(n%5+1)]),2,shift.start))
  const nights=()=>Math.max(...[...Map.groupBy(w.savedShifts(owner).filter(shift=>shift.task.id===1),shift=>shift.people[0].id).values()].map(list=>list.length))
  assert.equal(nights(),6)
  assert.ok(w.replan('owner',owner,data({team:1}))>0)
  assert.ok(nights()<=2)
  assert.equal(w.replan('owner',owner,data({team:1})),0)
})
