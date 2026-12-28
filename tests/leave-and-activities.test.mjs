import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { effectSummary, effectWarnings, requestAdvice, requestSteps, roughGaps } from '../src/rules/wording.mjs'
import { checkLeaves, leaveChecks } from '../src/leave-check.mjs'
import { workloadTotals } from '../src/workload.mjs'

const data=values=>new URLSearchParams(values)
const people=['anna','ben','carl','dana','eli','fay']

// 9 to 15 April 2090 is a Sunday to Saturday. Israel is on UTC+3, so 09:00Z is noon.
// Most tests let the team manager approve alone, which the main manager has to allow first.
function fixture(t,now='2090-04-11T09:00Z',delegated=true,path=':memory:') {
  const db=openAccountDatabase(path)
  t.after(()=>db.close())
  const add=db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)')
  for(const id of ['owner','manager',...people])add.run(id,`${id}@example.test`,id,'Sample','','')
  db.exec("INSERT INTO workspace_owner VALUES (1,'owner');INSERT INTO account_teams VALUES(1,'Workshops');INSERT INTO account_memberships VALUES('manager',1,'manager')")
  for(const id of people)db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  const clock={now:Date.parse('2090-04-08T09:00Z')}
  const w=accountWorkspace(db,()=>clock.now),owner=w.context('owner')
  if(delegated)assert.equal(w.setApproval('owner',data({team:1,accountId:'manager',enabled:1})),undefined)
  assert.equal(w.createTask('owner',owner,data({title:'Desk',team:1,mode:'daily',start:'2090-04-09',end:'2090-04-15',fromTime:'07:00',toTime:'19:00',
    headcount:1,durationMode:'preferred',shiftHours:4})),undefined)
  clock.now=Date.parse(now)
  const rows=()=>w.savedShifts(owner)
  const started=()=>rows().filter(shift=>shift.locked).map(shift=>[shift.start,shift.people.map(({id})=>id)])
  const hours=until=>new Map(workloadTotals(w,{id:'owner'},owner,'2090-04-09',until).entries.map(row=>[row.person.id,row.hours]))
  const ask=(id,start,end=start)=>w.submitRequest(id,w.context(id),data({start,end,reason:'Family'}))
  const last=()=>db.prepare('SELECT max(id) AS id FROM account_requests').get().id
  const decide=(decision='approve',actor='manager')=>w.decide(actor,w.context(actor),data({requestId:last(),decision}))
  const activity=values=>data({title:'Tour',team:1,start:'2090-04-12',end:'2090-04-12',fromTime:'20:00',toTime:'22:00',audience:'selected',...values})
  const worksOn=(id,date)=>rows().some(shift=>shift.date===date&&shift.people.some(person=>person.id===id))
  const messages=id=>w.notifications(id).map(row=>row.message).join('\n')
  return {db,w,owner,manager:w.context('manager'),clock,rows,started,hours,ask,last,decide,activity,worksOn,messages}
}

test('leave approved on Tuesday for Wednesday leaves every earlier shift and hour as it was',t=>{
  const {rows,started,hours,ask,decide,worksOn}=fixture(t)
  const away=rows().find(shift=>shift.date==='2090-04-12').people[0].id
  const before=started(),worked=hours('2090-04-10')
  assert.equal(before.length,8)
  assert.equal(ask(away,'2090-04-12'),undefined)
  assert.equal(decide(),undefined)
  assert.deepEqual(started(),before)
  assert.deepEqual(hours('2090-04-10'),worked)
  assert.equal(worksOn(away,'2090-04-12'),false)
  assert.ok(rows().every(shift=>!shift.missing))
  // What everyone already did still counts, so the whole week stays within one shift.
  const week=[...hours('2090-04-15').values()].filter(Boolean)
  assert.ok(Math.max(...week)-Math.min(...week)<=4)
})

test('days that passed can no longer be requested, approved or taken back',t=>{
  const {db,w,clock,ask,last,decide,messages,started}=fixture(t)
  assert.match(ask('anna','2090-04-10'),/מהיום/)
  assert.equal(ask('anna','2090-04-12','2090-04-14'),undefined)
  clock.now=Date.parse('2090-04-13T09:00Z')
  const before=started()
  // The request waited until Thursday, so it covers only Thursday onwards.
  assert.equal(decide(),undefined)
  const row=()=>({...db.prepare('SELECT start_date,end_date FROM account_requests WHERE id=?').get(last())})
  assert.deepEqual(row(),{start_date:'2090-04-13',end_date:'2090-04-14'})
  assert.match(messages('anna'),/13\.04\.2090/)
  assert.deepEqual(started(),before)
  // Coming back early keeps the day already spent away.
  clock.now=Date.parse('2090-04-14T06:00Z')
  assert.equal(w.cancelRequest('anna',data({requestId:last()})),undefined)
  assert.deepEqual(row(),{start_date:'2090-04-13',end_date:'2090-04-14'})
  const [shortened]=w.requests('anna',w.context('anna'))
  assert.deepEqual([shortened.leaves_at,shortened.returns_at],['2090-04-13T12:00','2090-04-14T09:00'])
  assert.equal(w.history(last()).at(-1).action,'shortened')
  assert.match(w.cancelRequest('anna',data({requestId:last()})),/הסתיימה/)
  // A request nobody answered in time can only be rejected.
  assert.equal(ask('ben','2090-04-15'),undefined)
  clock.now=Date.parse('2090-04-16T09:00Z')
  assert.match(decide(),/עבר/)
  assert.match(decide('forward'),/עבר/)
  assert.equal(decide('reject'),undefined)
})

test('a refused approval does not change the requested dates',t=>{
  const {db,w,owner,clock,ask,last,decide,activity}=fixture(t)
  assert.equal(ask('anna','2090-04-11','2090-04-13'),undefined)
  assert.equal(w.createEvent('owner',owner,activity({participant:'anna',start:'2090-04-13',end:'2090-04-13'})),undefined)
  clock.now=Date.parse('2090-04-12T09:00Z')
  assert.match(decide(),/anna Sample.*Tour/)
  assert.equal(db.prepare('SELECT start_date FROM account_requests WHERE id=?').get(last()).start_date,'2090-04-11')
})

test('approving leave declines open invitations and tells the person who sent them',t=>{
  const {w,manager,ask,decide,activity,messages}=fixture(t)
  assert.equal(w.createEvent('manager',manager,activity({participant:'anna'})),undefined)
  assert.equal(ask('anna','2090-04-12'),undefined)
  assert.equal(decide(),undefined)
  assert.deepEqual(w.pendingInvites('anna'),[])
  assert.equal(w.eventResponses(1)[0].status,'declined')
  assert.match(messages('manager'),/היעדרות מאושרת · anna Sample · Tour/)
})

test('a participant is replaced so that leave can be approved, and the others stay',t=>{
  const {w,owner,clock,ask,decide,activity,messages}=fixture(t)
  const invited=activity({participant:'anna'})
  invited.append('participant','ben')
  assert.equal(w.createEvent('owner',owner,invited),undefined)
  assert.equal(ask('anna','2090-04-12'),undefined)
  assert.match(decide(),/להחליף/)
  const swap=values=>{
    const answer=w.replaceParticipant('manager',data({eventId:1,out:'anna',...values}))
    return answer?.preview?w.replaceParticipant('manager',data({eventId:1,out:'anna',...values,replace:answer.preview.token})):answer
  }
  assert.ok(swap({in:'ben'}))
  assert.ok(w.replaceParticipant('carl',data({eventId:1,out:'anna',in:'dana'})))
  assert.equal(swap({in:'dana'}),undefined)
  assert.deepEqual(w.eventPeople(1).map(({id})=>id),['ben','dana'])
  assert.match(messages('anna'),/הוסרת מהפעילות · Tour/)
  assert.match(messages('dana'),/זימון · Tour/)
  assert.equal(decide(),undefined)
  clock.now=Date.parse('2090-04-12T17:30Z')
  assert.match(w.replaceParticipant('manager',data({eventId:1,out:'ben',in:'carl'})),/התחילה/)
})

test('a replacement for someone who declined is asked first, and a shift changes only after approval',t=>{
  const {w,manager,rows,activity,worksOn}=fixture(t)
  const free=people.find(id=>!worksOn(id,'2090-04-12'))
  assert.equal(w.createEvent('manager',manager,activity({participant:free,fromTime:'08:00',toTime:'10:00'})),undefined)
  assert.equal(w.replyToInvite(free,data({eventId:1,answer:'declined'})),undefined)
  const busy=rows().find(shift=>shift.date==='2090-04-12').people[0].id
  const answer=w.replaceParticipant('manager',data({eventId:1,out:free,in:busy}))
  assert.ok(answer.preview.afterReply)
  assert.equal(w.eventPeople(1)[0].id,free)
  assert.equal(w.replaceParticipant('manager',data({eventId:1,out:free,in:busy,replace:answer.preview.token})),undefined)
  assert.equal(w.eventResponses(1)[0].status,'pending')
  assert.equal(worksOn(busy,'2090-04-12'),true)
  assert.equal(w.replyToInvite(busy,data({eventId:1,answer:'accepted'})),undefined)
  assert.notEqual(rows().find(shift=>shift.date==='2090-04-12').people[0].id,busy)
})

test('activities that are over stay in the workload, and one under way ends now',t=>{
  const {w,owner,clock,hours,activity}=fixture(t)
  assert.match(w.createEvent('owner',owner,activity({participant:'anna',start:'2090-04-10',end:'2090-04-10'})),/עברה/)
  assert.equal(w.createEvent('owner',owner,activity({participant:'anna'})),undefined)
  const before=hours('2090-04-12').get('anna')
  clock.now=Date.parse('2090-04-12T18:00Z')
  assert.equal(w.cancelEvent(owner,data({eventId:1})),undefined)
  assert.equal(hours('2090-04-12').get('anna'),before-1)
  assert.match(w.cancelEvent(owner,data({eventId:1})),/הסתיימה/)
  assert.equal(hours('2090-04-12').get('anna'),before-1)
})

test('an invitation cannot be accepted after it is over or during a shift that started',t=>{
  const {w,manager,clock,rows,activity}=fixture(t)
  const busy=rows().find(shift=>shift.date==='2090-04-12').people[0].id
  const invited=activity({participant:busy,fromTime:'08:00',toTime:'10:00'})
  invited.set('replace',w.createEvent('manager',manager,invited).preview.token)
  assert.equal(w.createEvent('manager',manager,invited),undefined)
  clock.now=Date.parse('2090-04-12T04:30Z')
  assert.match(w.replyToInvite(busy,data({eventId:1,answer:'accepted'})),/התחילה/)
  clock.now=Date.parse('2090-04-12T09:00Z')
  assert.match(w.replyToInvite(busy,data({eventId:1,answer:'accepted'})),/הסתיימה/)
  assert.equal(w.replyToInvite(busy,data({eventId:1,answer:'declined'})),undefined)
})

test('the main manager applies the same rules in a team they manage directly',t=>{
  const {db,w,clock,ask,last,activity}=fixture(t)
  db.exec("DELETE FROM account_memberships WHERE account_id='manager';INSERT INTO account_memberships VALUES('owner',1,'manager')")
  const owner=w.context('owner'),approve=()=>w.decide('owner',owner,data({requestId:last(),decision:'approve'}))
  assert.equal(w.createEvent('owner',owner,activity({participant:'anna'})),undefined)
  assert.equal(ask('anna','2090-04-12'),undefined)
  assert.match(approve(),/anna Sample.*Tour/)
  assert.equal(ask('ben','2090-04-11','2090-04-12'),undefined)
  clock.now=Date.parse('2090-04-12T06:00Z')
  assert.equal(approve(),undefined)
  assert.equal(db.prepare('SELECT start_date FROM account_requests WHERE id=?').get(last()).start_date,'2090-04-12')
})

test('the main manager sees only what a team manager passed on',t=>{
  const {w,owner,ask,last,decide,messages}=fixture(t)
  const seen=()=>w.requests('owner',owner).map(r=>r.status)
  const decideAsOwner=decision=>w.decide('owner',owner,data({requestId:last(),decision}))
  assert.equal(ask('anna','2090-04-13'),undefined)
  assert.deepEqual(seen(),[])
  assert.equal(w.unreadRequests('owner',owner),0)
  assert.equal(w.unread('owner'),0)
  for(const decision of ['approve','reject'])assert.ok(decideAsOwner(decision))
  assert.match(messages('manager'),/anna Sample \(יציאה 13\.04\.2090 בשעה 00:00, חזרה 14\.04\.2090 בשעה 00:00\)/)
  assert.equal(decide('reject'),undefined)
  assert.deepEqual(seen(),[])
  assert.equal(w.unread('owner'),0)
  assert.match(messages('anna'),/נדחתה על ידי manager Sample/)
  assert.ok(decideAsOwner('approve'))
  // After a rejection the same dates can be requested again.
  assert.equal(ask('anna','2090-04-13'),undefined)
  assert.equal(decide('forward'),undefined)
  assert.equal(w.unreadRequests('owner',owner),1)
  assert.match(messages('owner'),/anna Sample .*הומלצה לאישור על ידי manager Sample וממתינה לאישור הסופי שלך/)
  assert.equal(decideAsOwner('reject'),undefined)
  assert.match(messages('manager'),/anna Sample .*בשלב האישור הסופי/)
  // Only the person who asked can cancel, and the managers who handled the request hear about it.
  assert.equal(ask('anna','2090-04-13'),undefined)
  decide('forward')
  assert.ok(w.cancelRequest('ben',data({requestId:last()})))
  assert.equal(w.cancelRequest('anna',data({requestId:last()})),undefined)
  assert.ok(decideAsOwner('approve'))
  for(const id of ['manager','owner'])assert.match(messages(id),/anna Sample: .*בוטלה/)
})

test('a deputy decides only with the right to, and never on their own request',t=>{
  const {db,w,ask,last,messages}=fixture(t)
  assert.equal(w.appointDeputy('owner',data({team:1,accountId:'eli'})),undefined)
  const deputy=decision=>w.decide('eli',w.context('eli'),data({requestId:last(),decision}))
  assert.equal(ask('anna','2090-04-13'),undefined)
  assert.ok(deputy('approve'))
  assert.equal(w.setPermissions('owner',data({team:1,accountId:'eli',target:'deputy',right:'approve'})),undefined)
  assert.ok(deputy('forward'))
  assert.ok(deputy('reject'))
  assert.equal(deputy('approve'),undefined)
  for(const id of ['owner','manager','anna'])assert.match(messages(id),/eli Sample/)
  assert.equal(ask('eli','2090-04-14'),undefined)
  assert.ok(deputy('approve'))
  assert.equal(db.prepare('SELECT status FROM account_requests WHERE id=?').get(last()).status,'review')
})

test('final approval can be delegated to a team manager and taken back, and a rejection may give a reason',t=>{
  const {w,owner,ask,last,decide,messages}=fixture(t,undefined,false)
  const delegate=(actor,enabled)=>w.setApproval(actor,data({team:1,accountId:'manager',enabled}))
  assert.equal(w.canApprove('manager'),false)
  // Without it, a deputy cannot get the right either.
  assert.equal(w.appointDeputy('owner',data({team:1,accountId:'eli'})),undefined)
  const deputyRight=data({team:1,accountId:'eli',target:'deputy',right:'approve'})
  for(const actor of ['owner','manager'])assert.ok(w.setPermissions(actor,deputyRight))
  assert.ok(delegate('manager',1))
  assert.equal(ask('anna','2090-04-13'),undefined)
  assert.match(decide('approve'),/אין הרשאה/)
  assert.equal(delegate('owner',1),undefined)
  assert.equal(w.setPermissions('manager',deputyRight),undefined)
  assert.equal(w.canDeputyApprove('eli'),true)
  assert.equal(decide('approve'),undefined)
  assert.equal(w.history(last()).length,2)
  assert.match(messages('owner'),/anna Sample .*manager Sample, בסמכות שהואצלה/)
  // Taking it back leaves approved requests as they are.
  assert.equal(ask('ben','2090-04-13'),undefined)
  assert.equal(delegate('owner',0),undefined)
  assert.equal(w.canDeputyApprove('eli'),false)
  assert.ok(w.decide('eli',w.context('eli'),data({requestId:last(),decision:'approve'})))
  assert.match(decide('approve'),/אין הרשאה/)
  assert.equal(w.requests('anna',w.context('anna'))[0].status,'approved')
  assert.equal(w.decide('manager',w.context('manager'),data({requestId:last(),decision:'reject',rejection:'Too few people'})),undefined)
  assert.equal(w.requests('ben',w.context('ben'))[0].rejection,'Too few people')
  assert.match(messages('ben'),/סיבה: Too few people/)
  assert.deepEqual(w.requests('owner',owner),[])
  assert.equal(w.approvedAbsences('owner',owner,'2090-04-13','2090-04-13').length,1)
})

test('a request keeps its exact hours, and only those hours are off limits',t=>{
  const {db,w,owner,manager,clock,ask,last,decide,activity,messages}=fixture(t)
  const leave=(id,values)=>w.submitRequest(id,w.context(id),data({start:'2090-04-13',end:'2090-04-13',reason:'Family',...values}))
  assert.match(leave('anna',{fromTime:'08:00'}),/שעת חזרה/)
  assert.match(leave('anna',{fromTime:'16:00',toTime:'08:00'}),/אחרי היציאה/)
  assert.match(leave('anna',{start:'2090-04-11',end:'2090-04-11',fromTime:'07:00',toTime:'12:00'}),/מהיום/)
  assert.equal(leave('anna',{fromTime:'08:00',toTime:'12:00'}),undefined)
  assert.match(leave('anna',{fromTime:'11:00',toTime:'14:00'}),/חופפת/)
  assert.equal(leave('anna',{fromTime:'12:00',toTime:'14:00'}),undefined)
  assert.match(messages('manager'),/anna Sample \(יציאה 13\.04\.2090 בשעה 08:00, חזרה 13\.04\.2090 בשעה 12:00\)/)
  // An activity right after the leave is fine, one inside it is not.
  const after=activity({participant:'anna',start:'2090-04-13',end:'2090-04-13',fromTime:'14:00',toTime:'15:00'})
  const planned=w.createEvent('owner',owner,after)
  if(planned?.preview){
    after.set('replace',planned.preview.token)
    assert.equal(w.createEvent('owner',owner,after),undefined)
  }else assert.equal(planned,undefined)
  assert.equal(decide(),undefined)
  assert.match(messages('anna'),/יציאה 13\.04\.2090 בשעה 12:00, חזרה 13\.04\.2090 בשעה 14:00/)
  assert.match(w.createEvent('owner',owner,activity({participant:'anna',start:'2090-04-13',end:'2090-04-13',fromTime:'13:00',toTime:'13:30'})),/היעדרות/)
  const [absence]=w.approvedAbsences('owner',owner,'2090-04-13','2090-04-13')
  assert.deepEqual([absence.starts,absence.stops],['2090-04-13T12:00Z','2090-04-13T14:00Z'].map(Date.parse))
  // A return at midnight belongs to the day that ends then.
  assert.equal(leave('ben',{fromTime:'20:00',end:'2090-04-14',toTime:'00:00'}),undefined)
  assert.deepEqual({...db.prepare('SELECT start_date,end_date FROM account_requests WHERE id=?').get(last())},{start_date:'2090-04-13',end_date:'2090-04-13'})
  assert.match(messages('manager'),/יציאה 13\.04\.2090 בשעה 20:00, חזרה 14\.04\.2090 בשעה 00:00/)
  // A request from before the exact times existed still covers whole days.
  assert.equal(ask('carl','2090-04-14'),undefined)
  db.prepare('DELETE FROM account_request_times WHERE request_id=?').run(last())
  const [old]=w.requests('carl',w.context('carl'))
  assert.deepEqual([old.leaves_at,old.returns_at],['2090-04-14T00:00','2090-04-14T24:00'])
  assert.match(requestSteps(w.history(last()))[0].text,/יציאה 14\.04\.2090 בשעה 00:00, חזרה 15\.04\.2090 בשעה 00:00/)
  clock.now=Date.parse('2090-04-14T09:00Z')
  assert.equal(decide(),undefined)
  assert.equal(w.requests('carl',w.context('carl'))[0].leaves_at,'2090-04-14T12:00')
  assert.equal(db.prepare('SELECT asked_from FROM account_request_times WHERE request_id=?').get(last()).asked_from,'2090-04-14T00:00')
})

test('the main manager is told who approved, for whom and when, both for a final approval and for one passed on',t=>{
  const {db,w,last,decide}=fixture(t)
  const leave=id=>w.submitRequest(id,w.context(id),data({start:'2090-04-13',end:'2090-04-14',fromTime:'14:00',toTime:'09:30',reason:'Family'}))
  const latest=()=>db.prepare("SELECT message,request_id FROM account_notifications WHERE account_id='owner' ORDER BY id DESC").all()
  assert.equal(leave('anna'),undefined)
  assert.equal(latest().length,0)
  assert.equal(decide('approve'),undefined)
  assert.equal(latest().length,1)
  assert.match(latest()[0].message,/anna Sample \(Workshops, יציאה 13\.04\.2090 בשעה 14:00, חזרה 14\.04\.2090 בשעה 09:30\) אושרה סופית על ידי manager Sample/)
  assert.equal(leave('ben'),undefined)
  assert.equal(decide('forward'),undefined)
  assert.equal(latest().length,2)
  assert.equal(latest()[0].request_id,last())
  assert.match(latest()[0].message,/ben Sample \(Workshops, יציאה 13\.04\.2090 בשעה 14:00, חזרה 14\.04\.2090 בשעה 09:30\) הומלצה לאישור על ידי manager Sample וממתינה לאישור הסופי שלך\. סיבת הבקשה: Family/)
})

test('a delegated approval tells the main manager who fills in, and never waits for them',t=>{
  const {w,owner,rows,ask,decide,messages}=fixture(t)
  const shift=rows().find(row=>row.date==='2090-04-13'),away=shift.people[0].id
  assert.equal(ask(away,'2090-04-13'),undefined)
  assert.equal(decide(),undefined)
  const instead=rows().find(row=>row.start===shift.start).people[0].id
  assert.notEqual(instead,away)
  assert.match(messages('owner'),new RegExp(`סיבת הבקשה: Family\\. מחליפים: .*Desk 13.04.2090 .*${instead} Sample`))
  assert.deepEqual(w.requests('owner',owner),[])
})

test('an approval that leaves places open is warned about first and needs a second confirmation',t=>{
  const {db,w,owner,manager,rows,ask,last,messages}=fixture(t)
  assert.equal(w.createTask('owner',owner,data({title:'Gate',team:1,mode:'daily',start:'2090-04-13',end:'2090-04-13',fromTime:'07:00',toTime:'11:00',
    headcount:2,durationMode:'preferred',shiftHours:4})),undefined)
  assert.ok(rows().every(shift=>!shift.missing))
  const effect=id=>w.leaveEffect('manager',manager,w.requests('manager',manager).find(r=>r.id===id))
  const approve=(requestId,confirmed)=>w.decide('manager',manager,data({requestId,decision:'approve',...confirmed===undefined?{}:{confirmed}}))
  assert.equal(ask('anna','2090-04-13'),undefined)
  const first=last(),alone=effect(first),saved=()=>JSON.stringify(rows())
  assert.deepEqual([alone.gaps,alone.token,alone.others],[[],'',0])
  // The day needs five people, and four are left. Together the requests leave one open.
  assert.equal(ask('ben','2090-04-13'),undefined)
  const second=last(),before=saved()
  assert.deepEqual([effect(second).others,effect(second).gaps.length,effect(second).together.length],[1,0,1])
  assert.equal(saved(),before)
  assert.equal(approve(first),undefined)
  const warned=effect(second)
  assert.deepEqual(warned.gaps.map(gap=>gap.missing),[1])
  assert.match(effectWarnings(warned)[0],/13\.04\.2090 בין \d\d:00 ל־\d\d:00: חסר לוחם אחד/)
  const unchanged=saved()
  for(const token of [undefined,'','stale'])assert.match(approve(second,token),/חסר לוחם אחד.*לאשר בכל זאת/)
  assert.equal(saved(),unchanged)
  assert.equal(db.prepare('SELECT status FROM account_requests WHERE id=?').get(second).status,'review')
  assert.doesNotMatch(messages('ben'),/אושרה/)
  assert.equal(approve(second,warned.token),undefined)
  assert.deepEqual(rows().filter(shift=>shift.missing).map(shift=>shift.missing),[1])
  assert.match(messages('owner'),/ben Sample .*אושרה סופית/)
})

test('answers are worked out in advance, go out of date with the schedule and make the approval use the same plan',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'leave-check-'))
  const {db,w,owner,manager,clock,ask,last,rows,decide}=fixture(t,undefined,true,join(directory,'a.sqlite'))
  // After the fixture has closed the file. Windows does not delete open files, and a thread may need a moment to let go.
  t.after(()=>rm(directory,{recursive:true,force:true,maxRetries:10}))
  const saved=id=>w.savedEffect('manager',manager,w.requests('manager',manager).find(row=>row.id===id))
  const work=async()=>{
    const done=[]
    for(const {key,ids} of w.missingChecks()){
      const answer=await checkLeaves(db.location(),ids,clock.now)
      assert.equal(answer.key,key)
      w.keepCheck(answer)
      done.push(ids.join())
    }
    assert.deepEqual(w.missingChecks(),[])
    return done
  }
  const away=rows().find(shift=>shift.date==='2090-04-13').people[0].id
  assert.equal(ask(away,'2090-04-13'),undefined)
  const first=last(),before=JSON.stringify(rows())
  assert.deepEqual(saved(first),{pending:true})
  assert.deepEqual(await work(),[`${first}`])
  assert.deepEqual(saved(first),w.leaveEffect('manager',manager,w.requests('manager',manager).find(row=>row.id===first)))
  assert.equal(JSON.stringify(rows()),before)
  assert.equal(w.savedEffect(away,w.context(away),w.requests(away,w.context(away))[0]),null)
  assert.deepEqual(await work(),[])
  // Another request for the same time changes the answer of both. One for another day changes neither.
  const [other,later]=people.filter(id=>id!==away)
  assert.equal(ask(later,'2090-04-15'),undefined)
  assert.deepEqual(await work(),[`${last()}`])
  assert.equal(ask(other,'2090-04-13'),undefined)
  assert.equal(saved(first).combining,true)
  assert.deepEqual(await work(),[`${last()}`,`${first},${last()}`,`${last()},${first}`])
  assert.deepEqual([saved(first).others,saved(first).combining],[1,undefined])
  assert.deepEqual(saved(first).names,[`${other} Sample`])
  // The approval saves the plan that was made for the answer.
  const promised=saved(first)
  const {plan}=await checkLeaves(db.location(),[first],clock.now)
  assert.equal(w.decide('manager',manager,data({requestId:first,decision:'approve'})),undefined)
  assert.equal(JSON.stringify(rows())!==before,promised.changed>0)
  assert.deepEqual(rows().filter(shift=>!shift.locked).map(shift=>shift.people.map(({id})=>id)),plan.shifts.map(shift=>shift.people))
  // The other request of the pair has its answer for the new schedule at once.
  assert.deepEqual(saved(last()),w.leaveEffect('manager',manager,w.requests('manager',manager).find(row=>row.id===last())))
  assert.equal(w.ownCheck(last()),null)
  // A new task is a new situation too, and a request that was decided is forgotten.
  await work()
  assert.equal(w.createTask('owner',owner,data({title:'Gate',team:1,mode:'daily',start:'2090-04-14',end:'2090-04-14',fromTime:'07:00',toTime:'11:00',
    headcount:1,durationMode:'preferred',shiftHours:4})),undefined)
  assert.equal(saved(last()).updating,true)
  assert.equal(decide('reject'),undefined)
  assert.equal((await work()).length,1)
  await assert.rejects(checkLeaves('/nowhere/a.sqlite',[first],0))
})

test('an approval waits for its own answer only, and work for an old schedule is dropped',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'leave-check-'))
  // The check runs by the real clock, so this schedule lies far ahead of it.
  const {db,w,manager,ask,last,clock}=fixture(t,undefined,true,join(directory,'a.sqlite'))
  // After the fixture has closed the file. Windows does not delete open files, and a thread may need a moment to let go.
  t.after(()=>rm(directory,{recursive:true,force:true,maxRetries:10}))
  clock.now=Date.now()
  const checks=leaveChecks(db,w),saved=id=>w.savedEffect('manager',manager,w.requests('manager',manager).find(row=>row.id===id))
  assert.equal(ask('anna','2090-04-13'),undefined)
  const first=last()
  checks.refresh()
  assert.equal(ask('ben','2090-04-13'),undefined)
  const second=last()
  checks.refresh()
  await checks.ready(second)
  assert.equal(saved(second).pending,undefined)
  assert.equal(w.decide('manager',manager,data({requestId:first,decision:'reject'})),undefined)
  checks.refresh()
  while(w.missingChecks().length)await new Promise(resolve=>setTimeout(resolve,20))
  assert.deepEqual([saved(second).others,saved(second).combining],[0,undefined])
})

test('a row says in a few words what approving would leave open and who recommended it',()=>{
  const gap=(title,missing)=>({title,missing,starts:0,stops:0})
  assert.equal(effectSummary({gaps:[],worse:[]}).text,'אין חוסר')
  assert.equal(effectSummary({gaps:[gap('Desk',1)],worse:[]}).text,'יחסר לוחם אחד ב״Desk״')
  assert.equal(effectSummary({gaps:[gap('Desk',2),gap('Desk',1)],worse:[]}).text,'יחסרו 2 לוחמים ב״Desk״, ב־2 משמרות')
  assert.equal(effectSummary({gaps:[gap('Desk',1),gap('Gate',1)],worse:[]}).text,'יחסר לוחם אחד ב־2 משמרות')
  assert.match(effectSummary({gaps:[],worse:['x']}).text,/העומס/)
  // Alone it is fine, and only together with the others is there a gap.
  const shared={gaps:[],worse:[],together:[gap('Desk',1)],names:['Ben Sample']}
  assert.deepEqual(effectSummary(shared),{text:'חסר רק אם תאושר גם הבקשה של Ben Sample',tone:'is-caution'})
  assert.doesNotMatch(effectSummary({...shared,together:[],combining:true}).text,/^אין חוסר$/)
  assert.match(effectSummary({gaps:[],worse:[],updating:true}).text,/מתעדכן/)
  // A check that failed does not count as "no gap".
  assert.equal(effectSummary({...shared,together:[],unsure:true}).text,'אין חוסר לבד')
  // More than two requests depend on the order of the approvals, so only the days are named.
  const rough=roughGaps([{title:'Desk',missing:1,starts:Date.parse('2090-04-13T20:00Z'),stops:Date.parse('2090-04-14T04:00Z')},
    {title:'Gate',missing:2,starts:Date.parse('2090-04-14T04:00Z'),stops:Date.parse('2090-04-15T00:00Z')}])
  assert.match(rough,/״Desk״, ״Gate״, בסביבות 13\.04\.2090 עד 14\.04\.2090/)
  assert.doesNotMatch(rough,/\d:\d\d/)
  assert.equal(effectSummary({pending:true}).tone,'')

  const step=(action,by_owner=0)=>({action,by_owner,first_name:'Lead',last_name:'Sample',at:'2090-04-01 08:00:00'})
  assert.deepEqual(requestAdvice('final',[step('submitted'),step('final')]),{text:'מומלץ לאשר',by:'Lead Sample',at:'2090-04-01 08:00:00'})
  // Passing a request on because of a change of role is not a recommendation, and neither is one from the previous team.
  for(const history of [[step('final',1)],[step('final'),step('reassigned')],[]])assert.equal(requestAdvice('final',history).by,undefined)
  assert.match(requestAdvice('approved',[step('approved')]).text,/הואצלה/)
  assert.equal(requestAdvice('approved',[step('final'),step('approved',1)]),null)
  assert.equal(requestAdvice('review',[step('submitted')]),null)
})

test('a commander cancels an approved leave, everyone is told and the work is as even as before',t=>{
  const {db,w,rows,hours,ask,last,decide,messages,worksOn}=fixture(t)
  const away=rows().find(shift=>shift.date==='2090-04-12').people[0].id
  const range=()=>{const all=[...hours('2090-04-15').values()];return Math.max(...all)-Math.min(...all)}
  const before=range(),cancel=(actor,why='')=>w.cancelRequest(actor,data({requestId:last(),why}))
  assert.equal(ask(away,'2090-04-12'),undefined)
  // A request that still waits is decided on, not cancelled, by the commander.
  assert.match(cancel('manager'),/אין הרשאה/)
  assert.equal(decide(),undefined)
  assert.equal(worksOn(away,'2090-04-12'),false)
  const other=people.find(id=>id!==away)
  assert.match(cancel(other),/אין הרשאה/)
  assert.equal(cancel('manager','האירוע נדחה'),undefined)
  assert.ok(range()<=Math.max(before,4))
  assert.ok(rows().every(shift=>!shift.missing))
  const [request]=w.requests(away,w.context(away))
  assert.deepEqual([request.cancelled,request.rejection],[1,'האירוע נדחה'])
  assert.match(messages(away),/היציאה שלך .* בוטלה על ידי manager Sample\. סיבה: האירוע נדחה/)
  assert.match(messages('owner'),new RegExp(away+' Sample: .*בוטלה על ידי manager Sample'))
  assert.equal(w.approvedAbsences('owner',{role:'owner'},'2090-04-01','2090-04-30').length,0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM leave_plans').get().n,0)
  assert.match(cancel('manager'),/כבר השתנתה/)
  // The same days can be asked for again.
  assert.equal(ask(away,'2090-04-12'),undefined)
})

test('cancelling keeps what was changed after the approval, and does not restore an old schedule over it',t=>{
  const {w,rows,ask,last,decide,worksOn}=fixture(t)
  const [first,second]=['2090-04-12','2090-04-13'].map(date=>rows().find(shift=>shift.date===date).people[0].id)
  assert.equal(ask(first,'2090-04-12'),undefined)
  assert.equal(decide(),undefined)
  const earlier=last()
  const next=second===first?people.find(id=>id!==first):second
  assert.equal(ask(next,'2090-04-13'),undefined)
  assert.equal(decide(),undefined)
  assert.equal(w.cancelRequest('manager',data({requestId:earlier})),undefined)
  assert.equal(worksOn(next,'2090-04-13'),false)
  assert.ok(rows().every(shift=>!shift.missing))
})

test('a commander ends a leave that is under way, and started shifts and past hours stay',t=>{
  const {w,clock,rows,started,ask,last,decide,messages}=fixture(t)
  const away=rows().find(shift=>shift.date==='2090-04-13').people[0].id
  assert.equal(ask(away,'2090-04-12','2090-04-14'),undefined)
  assert.equal(decide(),undefined)
  clock.now=Date.parse('2090-04-12T09:00Z')
  const before=started()
  assert.equal(w.cancelRequest('manager',data({requestId:last()})),undefined)
  assert.deepEqual(started(),before)
  const [row]=w.requests(away,w.context(away))
  assert.deepEqual([row.cancelled,row.leaves_at,row.returns_at],[0,'2090-04-12T00:00','2090-04-12T12:00'])
  assert.match(messages(away),/היציאה שלך הסתיימה על ידי manager Sample/)
  assert.ok(rows().every(shift=>!shift.missing))
  assert.match(w.cancelRequest('manager',data({requestId:last()})),/הסתיימה/)
})

test('without the right to reject, a team manager cannot cancel a leave, and the main manager can',t=>{
  const {db,w,ask,last,decide}=fixture(t,undefined,false)
  assert.equal(ask('anna','2090-04-12'),undefined)
  assert.equal(decide('forward'),undefined)
  assert.equal(decide('approve','owner'),undefined)
  db.exec("INSERT INTO team_permissions VALUES ('manager',1,'[]') ON CONFLICT(account_id) DO UPDATE SET rights='[]'")
  assert.match(w.cancelRequest('manager',data({requestId:last()})),/אין הרשאה/)
  assert.equal(w.cancelRequest('owner',data({requestId:last()})),undefined)
})

// Fifteen people on one patrol and two standbys around the clock, eleven of them on duty at any time.
function rotation(t) {
  const db=openAccountDatabase(':memory:'),clock={now:Date.parse('2090-04-08T09:00Z')}
  t.after(()=>db.close())
  const w=accountWorkspace(db,()=>clock.now),team=Array.from({length:15},(_,i)=>'p'+String(i+1).padStart(2,'0')),owner=()=>w.context('owner')
  for(const id of ['owner','manager',...team])db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,`${id}@example.test`,id,'Sample','','')
  db.exec("INSERT INTO workspace_owner VALUES (1,'owner');INSERT INTO account_teams VALUES(1,'Patrols');INSERT INTO account_memberships VALUES('manager',1,'manager')")
  for(const id of team)db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  assert.equal(w.setApproval('owner',data({team:1,accountId:'manager',enabled:1})),undefined)
  let follows
  for(const headcount of [3,4,4]){
    assert.equal(w.createTask('owner',owner(),data({title:'Duty '+(follows||0),team:1,mode:'continuous',start:'2090-04-09',fromTime:'00:00',end:'2090-04-16',toTime:'00:00',headcount,
      durationMode:'automatic',ceilingHours:4,...follows?{standby:1,sleep:1,follows}:{}})),undefined)
    follows=db.prepare('SELECT max(id) AS id FROM account_tasks').get().id
  }
  clock.now=Date.parse('2090-04-10T09:00Z')
  const rows=()=>w.savedShifts(owner()),started=()=>JSON.stringify(rows().filter(shift=>shift.locked))
  const spread=patrol=>{
    const all=team.map(id=>rows().filter(shift=>(!patrol||!shift.task.standby)&&shift.people.some(person=>person.id===id)).reduce((sum,shift)=>sum+(shift.stop-shift.start)/3600000,0))
    return Math.max(...all)-Math.min(...all)
  }
  const approve=(id,start,end)=>{
    assert.equal(w.submitRequest(id,w.context(id),data({start,end,reason:'Family'})),undefined)
    const manager=w.context('manager'),request=w.requests('manager',manager).find(row=>row.account_id===id&&row.status==='review'&&!row.cancelled)
    assert.equal(w.decide('manager',manager,data({requestId:request.id,decision:'approve',confirmed:w.leaveEffect('manager',manager,request).token})),undefined)
    return request.id
  }
  const cancel=requestId=>{
    const form=data({requestId}),known=new Map(rows().map(shift=>[shift.task.id+':'+shift.start,shift.people.map(({id})=>id)]))
    assert.equal(w.cancelRequest('manager',form),undefined)
    return {moved:Number(form.get('moved')),places:rows().reduce((sum,shift)=>sum+shift.people.filter(({id})=>!known.get(shift.task.id+':'+shift.start)?.includes(id)).length,0)}
  }
  return {db,w,clock,rows,started,spread,approve,cancel,owner}
}

for(const order of [[0,1],[1,0]])test(`leaves that are cancelled ${order[0]?'last':'first'} first end in an even schedule with few changes`,t=>{
  const {rows,started,spread,approve,cancel}=rotation(t),before=started()
  const ids=[approve('p01','2090-04-12','2090-04-13'),approve('p02','2090-04-13','2090-04-14')]
  cancel(ids[order[0]])
  const {places}=cancel(ids[order[1]])
  assert.equal(started(),before)
  assert.ok(rows().every(shift=>!shift.missing))
  assert.ok(spread(true)<=8,`patrol ${spread(true)}`)
  assert.ok(spread()<=12,`all hours ${spread()}`)
  assert.ok(places<=30,`${places} places changed`)
})

test('a leave with no kept schedule still gives the person a share of the freed time, and the count is what changed',t=>{
  const {db,rows,approve,cancel}=rotation(t),id=approve('p03','2090-04-12','2090-04-13')
  db.exec('DELETE FROM leave_plans')
  const {moved}=cancel(id)
  assert.ok(moved>0)
  assert.ok(rows().some(shift=>['2090-04-12','2090-04-13'].includes(shift.date)&&shift.people.some(person=>person.id==='p03')))
})

test('a manual choice stays when a leave is cancelled, and holds again for someone who was away',t=>{
  const {w,owner,rows,ask,last,decide}=fixture(t)
  const shift=rows().find(shift=>shift.date==='2090-04-13'),chosen=people.find(id=>!rows().some(({date,people})=>['2090-04-12','2090-04-13','2090-04-14'].includes(date)&&people[0].id===id))||shift.people[0].id
  assert.equal(w.setShiftStaffing('owner',owner,data({staff:shift.task.id,starts:shift.start,stops:shift.stop,shiftDate:shift.date,person:chosen})),undefined)
  const now=()=>rows().find(row=>row.start===shift.start).people.map(({id})=>id)
  assert.deepEqual(now(),[chosen])
  assert.equal(ask(chosen,'2090-04-13'),undefined)
  const waiting=w.requests('manager',w.context('manager'))[0]
  assert.equal(w.decide('manager',w.context('manager'),data({requestId:waiting.id,decision:'approve',confirmed:w.leaveEffect('manager',w.context('manager'),waiting).token})),undefined)
  assert.notDeepEqual(now(),[chosen])
  assert.equal(w.cancelRequest('manager',data({requestId:last()})),undefined)
  assert.deepEqual(now(),[chosen])
})
