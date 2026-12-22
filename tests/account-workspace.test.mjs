import test from 'node:test'
import assert from 'node:assert/strict'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { workloadTotals, calendarPeriod, planCivilianShifts, renderWorkspaceCalendar, taskMinutesInPeriod, taskWindowOnDay } from '../src/workspace-calendar.mjs'
import { addTypedSeparator, fitsTypedInput, parseDateInput, parseTimeInput } from '../src/date-time-input.mjs'

function fixture(t) {
  const db=openAccountDatabase(':memory:')
  t.after(()=>db.close())
  const add=db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)')
  for(const id of ['owner','manager','other','employee'])add.run(id,`${id}@example.test`,id,'Sample','','')
  db.exec(`
    INSERT INTO workspace_owner VALUES (1,'owner');
    INSERT INTO account_teams VALUES(1,'Workshops'),(2,'Visitor services');
    INSERT INTO account_memberships VALUES('manager',1,'manager'),('employee',1,'employee'),('other',2,'manager');
  `)
  return {db,workspace:accountWorkspace(db)}
}

const data=values=>new URLSearchParams(values)
const absence=data({start:'2090-04-05',end:'2090-04-06',reason:'Synthetic course'})

test('full attendance requires all present team members and excludes approved absence',t=>{
  const {workspace:w}=fixture(t)
  const context=w.context('owner')
  const values={title:'Team workshop',team:1,start:'2090-04-05',end:'2090-04-05',fromTime:'09:00',toTime:'11:00',allPresent:1}
  assert.ok(w.createTask('owner',context,data({...values,toTime:'20:00'})))
  assert.equal(w.createTask('owner',context,data(values)),undefined)
  const plan=absences=>planCivilianShifts(w.tasks(context),w.roster(context),absences,values.start)[0]
  assert.deepEqual(new Set(plan([]).people.map(person=>person.id)),new Set(['manager','employee']))
  const shift=plan([{account_id:'employee',start_date:values.start,end_date:values.end}])
  assert.equal(shift.required,1)
  assert.deepEqual(shift.people.map(person=>person.id),['manager'])
})

test('automatic duration uses available staff while a preferred duration is saved',t=>{
  const {db,workspace:w}=fixture(t)
  db.exec(`INSERT INTO accounts VALUES ('second','second@example.test','Second','Sample','','');
    INSERT INTO account_memberships VALUES ('second',1,'employee');`)
  const owner=w.context('owner')
  const fields={title:'Visitor desk',team:1,start:'2090-04-05',end:'2090-04-05',fromTime:'08:00',toTime:'16:00',
    headcount:1,durationMode:'preferred',shiftHours:3}
  assert.ok(w.createTask('owner',owner,data({...fields,shiftHours:9})))
  assert.ok(w.createTask('owner',owner,data({...fields,shiftHours:3.2})))
  assert.equal(w.createTask('owner',owner,data(fields)),undefined)
  const [task]=w.tasks(owner)
  assert.deepEqual([task.headcount,task.max_shift_minutes],[1,180])
  const staff=w.roster(owner)
  const plan=(item,absences=[])=>planCivilianShifts([item],staff,absences,'2090-04-05')
  const hours=shifts=>shifts.map(shift=>(shift.stop-shift.start)/3600000)
  assert.deepEqual(hours(plan(task)),[3,3,2])
  const automatic={...task,max_shift_minutes:null}
  assert.deepEqual(hours(plan(automatic)),[4,4])
  assert.deepEqual(plan(automatic).map(shift=>shift.people[0].id),['employee','second'])
  assert.deepEqual(hours(plan(automatic,[{account_id:'second',start_date:fields.start,end_date:fields.end}])),[8])
})

test('two continuous civilian services and office coverage respect capacity across a week boundary',()=>{
  const people=Array.from({length:10},(_,i)=>({id:String(i),role:'employee',team_id:1}))
  const common={team_id:1,start_date:'2090-04-08',end_date:'2090-04-15',headcount:1}
  const continuous={...common,start_at:'2090-04-08T00:00',end_at:'2090-04-15T00:00'}
  const tasks=[{...continuous,id:1},{...continuous,id:2},
    {...common,id:3,end_date:'2090-04-14',start_time:'08:00',end_time:'22:00'}]
  const shifts=planCivilianShifts(tasks,people,[],'2090-04-15')
  assert.equal(shifts.length,56)
  assert.ok(shifts.every(shift=>shift.missing===0))
  const night=new Map()
  const lastEnd=new Map()
  for(const shift of shifts){
    const [{id}]=shift.people
    assert.ok(shift.start-(lastEnd.get(id)??-Infinity)>=8*3600000)
    lastEnd.set(id,shift.stop)
    night.set(id,(night.get(id)||0)+shift.night/3600000)
  }
  assert.ok(Math.max(...night.values())-Math.min(...night.values())<=6)
})

test('civilian staffing respects overlapping demand, rest, approved leave and personal scope',t=>{
  const {workspace:w}=fixture(t)
  const owner=w.context('owner')
  const fields={team:1,start:'2090-04-05',end:'2090-04-05',fromTime:'08:00',toTime:'16:00',headcount:1}
  for(const title of ['Office coverage','Parallel support']){
    assert.equal(w.createTask('owner',owner,data({...fields,title})),undefined)
  }
  assert.equal(w.createTask('owner',owner,data({...fields,title:'Evening coverage',fromTime:'16:00',toTime:'20:00'})),undefined)
  assert.ok(w.setTaskStaffing(w.context('other'),data({taskId:1,headcount:2})))
  assert.equal(w.setTaskStaffing(w.context('manager'),data({taskId:1,headcount:1})),undefined)
  assert.ok(w.createTask('owner',owner,data({...fields,title:'Invalid demand',headcount:21})))
  const calendar=(id,scope)=>renderWorkspaceCalendar(w,{id},w.context(id),data({mode:'day',date:fields.start,scope}))
  assert.equal((calendar('owner','all').match(/חסרים לשיבוץ: 1/g)||[]).length,2)
  assert.match(calendar('employee','personal'),/Office coverage/)
  assert.doesNotMatch(calendar('employee','personal'),/Parallel support|Evening coverage/)
  assert.equal(w.submitRequest('employee',w.context('employee'),absence),undefined)
  assert.equal(w.decide('manager',w.context('manager'),data({requestId:1,decision:'forward'})),undefined)
  assert.match(calendar('employee','personal'),/Office coverage/)
  assert.equal(w.decide('owner',owner,data({requestId:1,decision:'approve'})),undefined)
  assert.equal((calendar('owner','all').match(/חסרים לשיבוץ: 1/g)||[]).length,3)
  assert.doesNotMatch(calendar('employee','personal'),/Office coverage/)
  assert.equal(w.cancelRequest('employee',data({requestId:1})),undefined)
  assert.match(calendar('employee','personal'),/Office coverage/)
})

test('only the owner can transfer members and pending reviews follow the employee',t=>{
  const {workspace:w}=fixture(t)
  const change=data({accountId:'employee',team:2,role:'employee',previousTeam:1,previousRole:'employee'})
  const act=(id,requestId,decision)=>w.decide(id,w.context(id),data({requestId,decision}))
  assert.equal(w.submitRequest('employee',w.context('employee'),absence),undefined)
  assert.equal(act('manager',1,'forward'),undefined)
  assert.equal(act('owner',1,'approve'),undefined)
  assert.equal(w.submitRequest('employee',w.context('employee'),data({start:'2090-04-08',end:'2090-04-09',reason:'Synthetic visit'})),undefined)
  assert.equal(act('manager',2,'forward'),undefined)
  assert.ok(w.changeMembership('manager',change,true))
  assert.equal(w.changeMembership('owner',change,true),undefined)
  assert.ok(w.changeMembership('owner',change,true))
  assert.equal(w.context('employee').team.team_id,2)
  assert.equal(w.membershipHistory('employee')[0].to_name,'Visitor services')
  assert.equal(w.requests('manager',w.context('manager')).length,0)
  assert.deepEqual(w.requests('other',w.context('other')).map(r=>r.status),['review'])
  assert.ok(act('manager',2,'forward'))
  assert.ok(act('owner',2,'approve'))
  assert.equal(w.approvedAbsences('other',w.context('other'),'2090-04-05','2090-04-06').length,1)
})

test('only empty teams can be archived and their tasks return on restore',t=>{
  const {db,workspace:w}=fixture(t)
  db.exec("INSERT INTO account_teams VALUES(3,'Unused')")
  const team=data({teamId:3}),owner=w.context('owner')
  const task=data({title:'Synthetic setup',team:3,start:'2090-04-05',end:'2090-04-05',fromTime:'09:00',toTime:'11:00'})
  assert.equal(w.createTask('owner',owner,task),undefined)
  assert.ok(w.archiveTeam('owner',data({teamId:1})))
  assert.ok(w.archiveTeam('manager',team))
  assert.equal(w.archiveTeam('owner',team),undefined)
  assert.equal(w.teams().some(row=>row.id===3),false)
  assert.equal(w.archivedTeams()[0].id,3)
  assert.equal(w.tasks(owner).length,0)
  assert.ok(w.createTask('owner',owner,task))
  assert.equal(w.restoreTeam('owner',team),undefined)
  assert.equal(w.tasks(owner).length,1)
})

test('approval updates the scoped calendar, audit history and notifications until cancelled',t=>{
  const {workspace:w}=fixture(t)
  const employee=w.context('employee'),manager=w.context('manager'),other=w.context('other'),owner=w.context('owner')
  const act=(id,context,decision)=>w.decide(id,context,data({requestId:1,decision}))
  const calendar=(id,context)=>w.approvedAbsences(id,context,'2090-04-06','2090-04-12')
  assert.equal(w.submitRequest('employee',employee,absence),undefined)
  assert.equal(w.unread('manager'),1)
  assert.equal(w.unread('other'),0)
  assert.equal(w.requests('owner',owner).length,0)
  assert.ok(act('other',other,'forward'))
  assert.equal(act('manager',manager,'forward'),undefined)
  assert.equal(w.unread('owner'),1)
  assert.equal(calendar('employee',employee).length,0)
  assert.equal(act('owner',owner,'approve'),undefined)
  assert.equal(calendar('employee',employee).length,1)
  assert.equal(calendar('manager',manager).length,1)
  assert.equal(calendar('other',other).length,0)
  assert.equal(calendar('owner',owner)[0].reason,undefined)
  assert.ok(act('owner',owner,'approve'))
  assert.equal(w.history(1).length,3)
  w.readNotifications('employee')
  assert.equal(w.unread('employee'),0)
  assert.equal(w.unread('manager'),2)
  assert.equal(w.cancelRequest('employee',data({requestId:1})),undefined)
  assert.ok(w.cancelRequest('employee',data({requestId:1})))
  assert.equal(calendar('owner',owner).length,0)
  assert.equal(w.history(1).at(-1).action,'cancelled')
  assert.equal(w.submitRequest('employee',employee,absence),undefined)
})

test('a failed notification write rolls back the request and its history',t=>{
  const {db,workspace:w}=fixture(t)
  db.exec("CREATE TRIGGER fail_notification BEFORE INSERT ON account_notifications BEGIN SELECT RAISE(ABORT,'test notification failure'); END;")
  const employee=w.context('employee')
  assert.throws(()=>w.submitRequest('employee',employee,absence),/test notification failure/)
  assert.equal(w.requests('employee',employee).length,0)
  assert.equal(w.history(1).length,0)
})

test('team tasks are shared within the team and retired only by an authorized manager',t=>{
  const {workspace:w}=fixture(t)
  const employee=w.context('employee'),manager=w.context('manager'),other=w.context('other'),owner=w.context('owner')
  const values={title:'Prepare workshop materials',team:1,start:'2090-04-05',end:'2090-04-06',fromTime:'09:00',toTime:'11:00'}
  assert.ok(w.createTask('employee',employee,data(values)))
  assert.ok(w.createTask('other',other,data(values)))
  assert.equal(w.createTask('manager',manager,data(values)),undefined)
  assert.equal(w.tasks(employee,'2090-04-06','2090-04-12')[0].title,values.title)
  assert.equal(w.tasks(other).length,0)
  assert.equal(w.tasks(owner,'2090-04-07','2090-04-13').length,0)
  assert.ok(w.cancelTask(other,data({taskId:1})))
  assert.equal(w.cancelTask(manager,data({taskId:1})),undefined)
  assert.equal(w.tasks(employee).length,0)
})

test('the directory and profiles omit private fields and enforce the viewer team',t=>{
  const {workspace:w}=fixture(t)
  const worker=w.context('employee'),owner=w.context('owner')
  assert.deepEqual(w.roster(worker).map(p=>p.id),['manager','employee'])
  assert.ok(w.roster(owner).some(p=>p.id==='other'))
  assert.equal(w.visibleProfile('employee','other',worker),undefined)
  assert.equal(w.visibleProfile('employee','owner',worker),undefined)
  const self=w.visibleProfile('employee','employee',worker)
  assert.equal(self.manager_id,'manager')
  assert.equal(self.email,undefined)
  assert.equal(self.verifier,undefined)
  assert.equal(w.visibleProfile('owner','other',owner).role,'manager')
})

test('profile photo and private fields are persisted separately and survive a name-only edit',async t=>{
  const {workspace:w}=fixture(t)
  const form=new FormData()
  form.set('firstName','Dana');form.set('lastName','Example')
  form.set('identityNumber','DEMO-ID');form.set('personalNumber','DEMO-PERSON')
  form.set('photo',new Blob([Buffer.from('89504e470d0a1a0a','hex')],{type:'image/png'}),'sample.png')
  assert.equal(await w.saveProfile('employee',form),undefined)
  assert.equal(w.profilePhoto('employee').photo_type,'image/png')
  assert.equal(w.profileDetails('employee').identity_number,'DEMO-ID')
  assert.equal(w.registrationDetails('owner','employee').email,'employee@example.test')
  assert.equal(w.registrationDetails('owner','employee').identity_number,'DEMO-ID')
  assert.equal(w.registrationDetails('employee','employee').personal_number,'DEMO-PERSON')
  assert.equal(w.registrationDetails('manager','employee'),undefined)
  assert.equal(w.registrationDetails('employee','manager'),undefined)
  const visible=w.visibleProfile('manager','employee',w.context('manager'))
  assert.equal(visible.has_photo,1)
  assert.equal(visible.identity_number,undefined)
  assert.equal(await w.saveProfile('employee',data({firstName:'Updated',lastName:'Example'})),undefined)
  assert.equal(w.profileDetails('employee').personal_number,'DEMO-PERSON')
  form.set('photo',new Blob(['not an image'],{type:'image/png'}),'invalid.png')
  assert.ok(await w.saveProfile('employee',form))
  assert.equal(w.visibleProfile('manager','employee',w.context('manager')).first_name,'Updated')
  assert.equal(await w.saveProfile('employee',data({firstName:'Updated',lastName:'Example',removePhoto:'on'})),undefined)
  assert.equal(w.profilePhoto('employee'),undefined)
})

test('week, month and custom calendar ranges keep correct boundaries',()=>{
  const iso=day=>day.toISOString().slice(0,10)
  const day=calendarPeriod(data({mode:'day',date:'2026-12-31'}))
  assert.deepEqual([iso(day.start),iso(day.end),iso(day.next)],['2026-12-31','2026-12-31','2027-01-01'])
  const week=calendarPeriod(data({date:'2026-12-05'}))
  assert.deepEqual([iso(week.start),iso(week.end)],['2026-11-29','2026-12-05'])
  const month=calendarPeriod(data({mode:'month',date:'2028-02-29'}))
  assert.deepEqual([iso(month.start),iso(month.end)],['2028-02-01','2028-02-29'])
  const range=calendarPeriod(data({mode:'range',from:'2026-12-31',to:'2027-01-02'}))
  assert.deepEqual([iso(range.start),iso(range.end)],['2026-12-31','2027-01-02'])
  assert.equal(calendarPeriod(data({mode:'range',from:'2026-02-30',to:'2026-03-02'})).invalid,true)
})

test('typed dates and times normalize consistently without accepting impossible values',t=>{
  const {workspace:w}=fixture(t)
  assert.equal(parseDateInput(' 5/4/2090 '),'2090-04-05')
  assert.equal(parseDateInput('29.02.2028'),'2028-02-29')
  assert.equal(parseDateInput('29/02/2027'),null)
  assert.equal(parseDateInput('2026-13-01'),null)
  assert.equal(parseTimeInput('905'),'09:05')
  assert.equal(parseTimeInput('9:05'),'09:05')
  assert.equal(parseTimeInput('20:7'),null)
  assert.equal(parseTimeInput('24:00'),null)
  assert.equal(w.createTask('manager',w.context('manager'),data({title:'Prepare exhibit',team:1,mode:'continuous',start:'5/4/2090',end:'06.04.2090',fromTime:'2000',toTime:'9:05'})),undefined)
  assert.equal(w.tasks(w.context('employee'))[0].end_at,'2090-04-06T09:05')
})

test('typed date and time separators appear at their field boundaries',()=>{
  assert.equal(addTypedSeparator('time','20'),'20:')
  assert.equal(addTypedSeparator('time','203'),'20:3')
  assert.equal(addTypedSeparator('time','90'),'90')
  assert.equal(addTypedSeparator('time','09:30'),'09:30')
  assert.equal(addTypedSeparator('date','05'),'05/')
  assert.equal(addTypedSeparator('date','05/12'),'05/12/')
  assert.equal(addTypedSeparator('date','5.12'),'5.12.')
  assert.equal(addTypedSeparator('date','05/12/2026'),'05/12/2026')
})

test('date and time edit limits apply independently to each component',()=>{
  assert.equal(fitsTypedInput('date','5/4/2090'),true)
  assert.equal(fitsTypedInput('date','5/4/20901'),false)
  assert.equal(fitsTypedInput('date','051/12/2090'),false)
  assert.equal(fitsTypedInput('date','05/121/2090'),false)
  assert.equal(fitsTypedInput('date','05//'),false)
  assert.equal(fitsTypedInput('date','2090-04-05'),true)
  assert.equal(fitsTypedInput('time','9:05'),true)
  assert.equal(fitsTypedInput('time','9:055'),false)
  assert.equal(fitsTypedInput('time','09:0a'),false)
  assert.equal(parseDateInput('31/02/2090'),null)
  assert.equal(parseTimeInput('24:00'),null)
})

test('owner calendar combines teams or keeps a selected team across adjacent views',t=>{
  const {workspace:w}=fixture(t)
  const values={title:'Workshop materials',team:1,start:'2090-04-05',end:'2090-04-05',fromTime:'09:00',toTime:'11:00'}
  assert.equal(w.createTask('manager',w.context('manager'),data(values)),undefined)
  assert.equal(w.createTask('other',w.context('other'),data({...values,title:'Visitor brochure',team:2})),undefined)
  const render=(id,scope)=>renderWorkspaceCalendar(w,{id},w.context(id),data({mode:'day',date:'2090-04-05',scope}))
  assert.match(render('owner','all'),/Workshop materials.*Workshops.*Visitor brochure.*Visitor services/)
  const single=render('owner','team-2')
  assert.match(single,/Visitor brochure/)
  assert.doesNotMatch(single,/Workshop materials/)
  assert.match(single,/scope=team-2&amp;date=2090-04-06/)
  assert.doesNotMatch(render('manager','team-2'),/Visitor brochure|value="team-2"/)
  assert.match(render('manager','team-2'),/Workshop materials/)
})

test('continuous task windows cross midnight without converting old daily tasks',t=>{
  const {workspace:w}=fixture(t)
  const manager=w.context('manager'),employee=w.context('employee')
  const values={title:'Community exhibition setup',team:1,start:'2090-04-05',end:'2090-04-06',fromTime:'20:00',toTime:'09:00'}
  assert.ok(w.createTask('manager',manager,data({...values,mode:'daily'})))
  assert.ok(w.createTask('manager',manager,data({...values,mode:'continuous',end:values.start})))
  assert.equal(w.createTask('manager',manager,data({...values,mode:'continuous'})),undefined)
  assert.equal(w.createTask('manager',manager,data({...values,fromTime:'09:00',toTime:'20:00'})),undefined)
  const [daily,continuous]=w.tasks(employee)
  assert.deepEqual(taskWindowOnDay(daily,'2090-04-06'),['09:00','20:00'])
  assert.deepEqual(taskWindowOnDay(continuous,'2090-04-05'),['20:00','24:00'])
  assert.deepEqual(taskWindowOnDay(continuous,'2090-04-06'),['00:00','09:00'])
  assert.equal(taskMinutesInPeriod(continuous,'2090-04-05','2090-04-06'),13*60)
  assert.equal(taskMinutesInPeriod(continuous,'2090-04-06','2090-04-06'),9*60)
  assert.equal(w.createTask('manager',manager,data({...values,mode:'continuous',toTime:'00:00'})),undefined)
  assert.equal(w.tasks(employee,'2090-04-06','2090-04-06').length,2)
})

test('event boundaries and read markers stay isolated to the account and team',t=>{
  const {workspace:w}=fixture(t)
  const worker=w.context('employee'),manager=w.context('manager'),other=w.context('other')
  const event=data({title:'Community workshop',team:1,start:'2090-04-05',end:'2090-04-06',fromTime:'20:00',toTime:'00:00'})
  assert.ok(w.createEvent('other',other,event))
  assert.equal(w.createEvent('manager',manager,event),undefined)
  assert.equal(w.events(worker,'2090-04-05','2090-04-05').length,1)
  assert.equal(w.events(worker,'2090-04-06','2090-04-06').length,0)
  assert.equal(w.events(other).length,0)
  assert.equal(w.submitRequest('employee',worker,absence),undefined)
  assert.equal(w.unreadRequests('manager',manager),1)
  w.readRequests('manager',manager)
  assert.equal(w.unreadRequests('manager',manager),0)
  assert.equal(w.unreadRequests('employee',worker),1)
  w.readRequests('employee',worker)
  assert.equal(w.decide('manager',manager,data({requestId:1,decision:'forward'})),undefined)
  assert.equal(w.unreadRequests('employee',worker),1)
})

test('full attendance calendar follows final approval and cancellation without counting absence as a gap',t=>{
  const {workspace:w}=fixture(t)
  const date='2090-04-05',owner=w.context('owner')
  assert.equal(w.createTask('owner',owner,data({title:'Workshop',team:1,start:date,end:date,
    fromTime:'09:00',toTime:'11:00',allPresent:1})),undefined)
  const view=(id,scope='team')=>renderWorkspaceCalendar(w,{id},w.context(id),data({
    mode:'day',date,scope,staff:1,starts:Date.parse(date+'T09:00Z'),stops:Date.parse(date+'T11:00Z')
  }))
  const personal=()=>view('employee','personal')
  function checkHours(expected){
    const {entries,totalHours,covered,needed}=workloadTotals(w,{id:'owner'},owner,date,date)
    assert.equal(entries.find(row=>row.person.id==='employee').hours,expected)
    assert.equal(entries.find(row=>row.person.id==='manager').hours,2)
    assert.equal(totalHours,2+expected)
    assert.deepEqual([covered,needed],expected?[2,2]:[1,1])
  }
  assert.equal(w.submitRequest('employee',w.context('employee'),absence),undefined)
  assert.equal(w.decide('manager',w.context('manager'),data({requestId:1,decision:'forward'})),undefined)
  checkHours(2)
  assert.match(view('owner'),/שובצו 2 מתוך 2/)
  assert.match(personal(),/Workshop/)
  assert.doesNotMatch(view('employee'),/בהיעדרות מאושרת/)
  assert.equal(w.decide('owner',owner,data({requestId:1,decision:'approve'})),undefined)
  checkHours(0)
  const approved=view('manager')
  assert.match(approved,/בהיעדרות מאושרת: <bdi>1<\/bdi>/)
  assert.match(approved,/שובצו 1 מתוך 1/)
  assert.doesNotMatch(approved,/חסרים לשיבוץ/)
  assert.doesNotMatch(personal(),/Workshop/)
  assert.equal(w.cancelRequest('employee',data({requestId:1})),undefined)
  assert.match(view('owner'),/בהיעדרות מאושרת: <bdi>0<\/bdi>/)
  assert.match(view('owner'),/שובצו 2 מתוך 2/)
  assert.match(personal(),/Workshop/)
  checkHours(2)
})
