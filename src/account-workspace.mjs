import { teamOrder } from './people-lists.mjs'
import { PlanRefused } from './plan-check.mjs'
import { permissions } from './permissions.mjs'
import { Diary, nameInTeam, defaultCeilingMinutes, restRules, stretchLimits } from './workspace-calendar.mjs'
import { limitBreaks, newBreaks, sameBreaks } from './workload-exceptions.mjs'
import { freeFor, solveException } from './exception-solutions.mjs'
import { rankStaff } from './event-ranking.mjs'
import { parseDateInput, parseTimeInput } from './date-time-input.mjs'
import { localNow, savedShifts } from './saved-shifts.mjs'
import { createHash } from 'node:crypto'
import { clockStamp } from './workspace-ui.mjs'
export const requestLabels={review:'ממתינה למנהל הצוות',final:'ממתינה לאישור סופי',approved:'מאושרת',rejected:'נדחתה',rejected_initial:'נדחתה',cancelled:'בוטלה',shortened:'החזרה הוקדמה',reassigned:'הועברה לבדיקה בצוות החדש'}
const photoMatches=(type,bytes)=>{
  if(type==='image/png')return bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
  if(type==='image/jpeg')return bytes.subarray(0,3).toString('hex')==='ffd8ff'
  if(type==='image/webp')return bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'
  return false
}

const readableStamp=stamp=>{
  const [date,time]=clockStamp(stamp).split('T')
  return `${date.split('-').reverse().join('.')} בשעה ${time}`
}
const timesOf=(start_at,end_at)=>`${readableStamp(start_at)} עד ${readableStamp(end_at)}`
const leaveOf=(leaves_at,returns_at)=>`יציאה ${readableStamp(leaves_at)}, חזרה ${readableStamp(returns_at)}`
// Midnight closes the day before it, so the last day of a request is always the date of its return.
const closing=stamp=>stamp.endsWith('T00:00')?new Date(Date.parse(stamp+'Z')-86400000).toISOString().slice(0,10)+'T24:00':stamp
// The times of request r, whose own row of times is x. Requests without one cover whole days.
const leavesAt="COALESCE(x.leaves_at,r.start_date||'T00:00')",returnsAt="COALESCE(x.returns_at,r.end_date||'T24:00')"

// Says what a person did in each step of a request, not the state the request moved to.
export function requestSteps(history) {
  let forwarded=false
  return history.map(step=>{
    const by='על ידי '+(step.first_name+' '+step.last_name).trim()
    const early=forwarded
    if(step.action==='final')forwarded=true
    if(step.action==='reassigned')forwarded=false
    const text={
      submitted:`הוגשה ${by} · ${leaveOf(step.asked_from,step.asked_until)}`,
      final:step.by_owner?`הועברה לאישור סופי ${by}, בעקבות שינוי תפקיד`:`הומלצה לאישור ${by} והועברה לאישור סופי`,
      approved:early?`אושרה סופית ${by}`:step.by_owner?`אושרה ${by}`:`אושרה סופית ${by}, בסמכות שהואצלה מהמנהל הראשי`,
      rejected:early?`נדחתה ${by} בשלב האישור הסופי`:`נדחתה ${by}`,
      rejected_initial:`נדחתה ${by}`,cancelled:`בוטלה ${by}`,
      shortened:`ההיעדרות קוצרה ${by}, בעקבות חזרה מוקדמת`,
      reassigned:`הועברה לבדיקה בצוות החדש ${by}`
    }[step.action]
    return {text,at:step.at}
  })
}

// What the team's manager said about a request that waits for the main manager, or who approved it in the main manager's place.
export function requestAdvice(status,history) {
  const step=history.findLast(row=>['final','reassigned','approved'].includes(row.action)),by=step&&(step.first_name+' '+step.last_name).trim()
  if(status==='final')return step?.action==='final'&&!step.by_owner?{text:'מומלץ לאשר',by,at:step.at}:{text:'אין המלצה של מנהל הצוות'}
  const passedOn=history.some(row=>row.action==='final')
  return status==='approved'&&step?.action==='approved'&&!step.by_owner&&!passedOn?{text:'אושרה בסמכות שהואצלה',by,at:step.at}:null
}

const hourMs=3600000,dayMs=24*hourMs
// How long a commander may mark someone as unavailable without a leave request.
export const urgentDays=3
// A date and time as a form or an assistant sends it, or null.
const stampOf=value=>{
  const [day,time]=String(value||'').trim().split('T'),date=parseDateInput(day),clock=parseTimeInput(time)
  return date&&clock?date+'T'+clock:null
}
const slotKey=shift=>shift.task.id+':'+shift.start+':'+shift.stop
// Stops an approval whose warning the manager has not confirmed. Nothing of it is saved.
class Unconfirmed extends Error {}
// Places that are open after a change and were not open before it.
function newGaps(before,after) {
  return after.filter(shift=>shift.missing).flatMap(shift=>{
    const had=Math.max(0,...before.filter(old=>old.task.id===shift.task.id&&old.start<shift.stop&&old.stop>shift.start).map(old=>old.missing))
    return shift.missing>had?[{title:shift.task.title,starts:shift.start,stops:shift.stop,missing:shift.missing-had}]:[]
  })
}
// Each person's hours from "from" to "until", and their longest stretch without a break of at least "off".
function dutyOf(list,from,until,off) {
  const people=new Map(),open=new Map()
  for(const {start,stop,people:assigned} of [...list].sort((a,b)=>a.start-b.start))for(const {id} of assigned){
    if(!people.has(id))people.set(id,{hours:0,stretch:0})
    const duty=people.get(id),run=open.get(id)
    duty.hours+=Math.max(0,Math.min(stop,until)-Math.max(start,from))/hourMs
    const next=run&&start-run.stop<off?{start:run.start,stop:Math.max(run.stop,stop)}:{start,stop}
    open.set(id,next)
    if(next.stop>from&&next.start<until)duty.stretch=Math.max(duty.stretch,(next.stop-next.start)/hourMs)
  }
  return people
}
const inHours=value=>String(+value.toFixed(2))
const gapText=({title,starts,stops,missing})=>{
  const [from,to]=[starts,stops].map(ms=>new Date(ms).toISOString().slice(0,16)),end=closing(to)
  const when=from.slice(0,10)===end.slice(0,10)?`${readableStamp(from).split(' ')[0]} בין ${from.slice(11)} ל־${end.slice(11)}`:timesOf(from,to)
  return `${title}, ${when}: ${missing===1?'חסר לוחם אחד':`חסרים ${missing} לוחמים`}.`
}
// What gets worse when a request is approved, one sentence for each problem.
export const effectWarnings=({gaps,worse})=>[...gaps.slice(0,5).map(gapText),...gaps.length>5?[gaps.length===6?'ועוד משמרת אחת עם חוסר.':`ועוד ${gaps.length-5} משמרות עם חוסר.`]:[],...worse]

// Where places will probably stay open when more than two requests are approved. The hours depend on the order.
export function roughGaps(gaps) {
  const day=ms=>new Date(ms).toISOString().slice(0,10).split('-').reverse().join('.')
  const from=day(Math.min(...gaps.map(gap=>gap.starts))),to=day(Math.max(...gaps.map(gap=>gap.stops))-1)
  return `צפוי חוסר ב${[...new Set(gaps.map(gap=>`״${gap.title}״`))].join(', ')}, בסביבות ${from===to?from:`${from} עד ${to}`}. המשמרות והשעות תלויות בסדר האישורים, ויופיעו בכל בקשה לפני שמאשרים אותה.`
}

// The same in a few words, for the row of a request.
export function effectSummary(effect) {
  if(effect.pending)return {text:'בודק אם יחסרו לוחמים…',tone:''}
  if(effect.failed)return {text:'הבדיקה אם יחסרו לוחמים לא הצליחה',tone:''}
  if(effect.blocked)return {text:'אי אפשר לאשר עדיין',tone:'is-warning'}
  const {gaps,worse,together=[],names=[]}=effect
  const most=Math.max(...gaps.map(gap=>gap.missing)),titles=new Set(gaps.map(gap=>gap.title))
  const [text,tone]=gaps.length?[`${most===1?'יחסר לוחם אחד':`יחסרו ${most} לוחמים`} ${titles.size===1?`ב״${gaps[0].title}״${gaps.length===1?'':`, ב־${gaps.length} משמרות`}`:`ב־${gaps.length} משמרות`}`,'is-warning']:
    worse.length?['אין חוסר, אבל העומס על הצוות יגדל','is-warning']:
    effect.combining?['אין חוסר לבד. בודק יחד עם בקשות אחרות…','']:
    together.length?[names.length===1?`חסר רק אם תאושר גם הבקשה של ${names[0]}`:'צפוי חוסר רק אם יאושרו גם הבקשות האחרות','is-caution']:
    effect.unsure?['אין חוסר לבד','']:['אין חוסר','is-fine']
  return {text:text+(effect.updating?' · מתעדכן…':''),tone}
}

export function accountWorkspace(db,clock=Date.now) {
  // The local moment, in the same form as stored activity times. What is already over is a record and never changes.
  const moment=()=>new Date(localNow(clock())).toISOString().slice(0,16)
  const today=()=>moment().slice(0,10)
  const ownerSeat=db.prepare('SELECT 1 FROM workspace_owner WHERE account_id=?')
  const isOwner=id=>Boolean(ownerSeat.get(id??null))
  const ownerIds=()=>db.prepare('SELECT account_id FROM workspace_owner ORDER BY position').all().map(row=>row.account_id)
  const removal=db.prepare('SELECT 1 FROM account_removals WHERE account_id=? AND restored_at IS NULL')
  const account=db.prepare("SELECT id,trim(first_name||' '||last_name) AS name FROM accounts WHERE id=?")
  const rights=permissions(db)
  const deputySeat=db.prepare('SELECT 1 FROM team_deputies WHERE team_id=? AND account_id=?')
  const membership = db.prepare(`
    SELECT m.team_id,m.role,t.name AS team_name FROM account_memberships m JOIN account_teams t ON t.id=m.team_id WHERE m.account_id=?
  `)
  const requests = db.prepare(`
    SELECT r.*,c.request_id IS NOT NULL AS cancelled,(SELECT reason FROM account_request_rejections n WHERE n.request_id=r.id) AS rejection,${leavesAt} AS leaves_at,${returnsAt} AS returns_at,a.first_name,a.last_name,t.name AS team_name FROM account_requests r
      LEFT JOIN account_request_times x ON x.request_id=r.id
      JOIN accounts a ON a.id=r.account_id JOIN account_teams t ON t.id=r.team_id
      LEFT JOIN account_memberships current ON current.account_id=r.account_id
      LEFT JOIN account_request_cancellations c ON c.request_id=r.id
    WHERE r.account_id=? OR (?='manager' AND r.team_id=? AND current.team_id=r.team_id) OR (?='deputy' AND r.status='review' AND c.request_id IS NULL AND r.team_id=? AND current.team_id=r.team_id AND current.role='employee')
      -- The main manager sees what a team manager passed on, not what was settled or still waits in a team.
      OR (?='owner' AND (r.status IN ('final','rejected') OR (SELECT h.action FROM account_request_history h
        WHERE h.request_id=r.id AND h.action IN ('final','reassigned') ORDER BY h.id DESC LIMIT 1)='final'))
    ORDER BY r.id DESC
  `)
  const managerFor = db.prepare("SELECT account_id FROM account_memberships WHERE team_id=? AND role='manager'")
  const log = db.prepare('INSERT INTO account_request_history(request_id,actor_id,action) VALUES (?,?,?)')
  const publish = db.prepare('INSERT INTO account_notifications(account_id,request_id,message) VALUES (?,?,?)')
  // A main manager may also manage one team. In that team no second approval is needed.
  const ownerLeads=team=>isOwner(managerFor.get(team)?.account_id)
  const activeTeam=db.prepare('SELECT id FROM account_teams WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives)')
  const membershipLog=db.prepare('INSERT INTO account_membership_history(account_id,actor_id,from_team,to_team,from_role,to_role) VALUES (?,?,?,?,?,?)')
  function notify(recipients,actor,request,message) {
    for(const id of new Set(recipients))if(id&&id!==actor)publish.run(id,request,message)
  }
  // Keeps what was asked for, also for a request that had no exact times until now.
  function saveTimes(request,asked,{leaves_at,returns_at}) {
    db.prepare(`INSERT INTO account_request_times VALUES (?,?,?,?,?)
      ON CONFLICT(request_id) DO UPDATE SET leaves_at=excluded.leaves_at,returns_at=excluded.returns_at`)
      .run(request,leaves_at,returns_at,asked.leaves_at,asked.returns_at)
  }
  const alert=db.prepare('INSERT INTO activity_alerts(account_id,team_id,message) VALUES (?,?,?)')
  function announce(event,cancelled=false){
    const message=(cancelled?'ביטול זימון':'זימון')+' · '+event.title+' · '+timesOf(event.start_at,event.end_at)
    db.prepare(`INSERT INTO event_notices(account_id,event_id,message)
      SELECT r.account_id,r.event_id,? FROM event_replies r JOIN workspace_owner o ON o.account_id=r.account_id
      WHERE r.event_id=? AND r.status<>'declined'`).run(message,event.id)
    db.prepare("INSERT INTO event_notices(account_id,event_id,message) SELECT m.account_id,?,? FROM account_memberships m JOIN event_participants p ON p.account_id=m.account_id LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id WHERE m.account_id NOT IN (SELECT account_id FROM workspace_owner) AND p.event_id=? AND (COALESCE(r.status,'accepted')='accepted' OR r.status='pending' AND m.team_id=?)").run(event.id,message,event.id,event.team_id)
  }
  // While a change that someone approved in advance is made, this compares it with what they were shown.
  let watching=null
  const shiftRows=()=>db.prepare('SELECT team_id,task_id,title,starts,stops,missing,people FROM saved_shifts ORDER BY starts,task_id,stops').all()
    .map(row=>({...row,people:JSON.parse(row.people)}))
  function atomic(callback) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const rows=watching&&shiftRows(),before=limitBreaks(workspace,{role:'owner'}),result=callback()
      if(watching&&typeof result!=='string'){
        const refused=watching(rows,shiftRows())
        if(refused)throw new Unconfirmed(refused)
      }
      warnOfBreaks(newsSince(before))
      db.exec('COMMIT')
      return result
    }
    catch(error){
      db.exec('ROLLBACK')
      if(error instanceof PlanRefused||error instanceof Unconfirmed)return error.effect||error.message
      throw error
    }
  }
  // Limits passed by a change, without the ones that were approved.
  function newsSince(before) {
    const after=limitBreaks(workspace,{role:'owner'}),approved=workspace.approvalsFor(after)
    return newBreaks(before,after).filter(item=>!approved.has(item))
  }
  const breakText=({kind,person,start,length})=>`${nameOf(person.id)}, ${kind==='stretch'?`${inHours(length/hourMs)} שעות ברצף החל מ־`:`מנוחה של ${inHours(length/hourMs)} שעות בלבד מ־`}${readableStamp(new Date(start).toISOString().slice(0,16))}`
  // Tells the commander of a team as soon as a change makes someone pass a limit. A team without one is the main manager's.
  function warnOfBreaks(breaks) {
    for(const [team,items] of Map.groupBy(breaks,({person})=>person.team_id)){
      const lead=managerFor.get(team)?.account_id
      for(const recipient of lead?[lead]:ownerIds())alert.run(recipient,team,`חריגה בעומס מחכה להחלטה שלך · ${items.slice(0,3).map(breakText).join('; ')}${items.length>3?`; ועוד ${items.length-3}`:''}. אפשר לאשר או לא לאשר במסך חלוקת עומסים.`)
    }
  }
  const nameOf=id=>db.prepare("SELECT trim(first_name||' '||last_name) AS name FROM accounts WHERE id=?").get(id).name
  const approvals=db.prepare(`SELECT p.*,trim(a.first_name||' '||a.last_name) AS by FROM exception_approvals p
    LEFT JOIN accounts a ON a.id=p.actor_id WHERE p.account_id=? ORDER BY p.id DESC`)
  const outOfDate=()=>new Unconfirmed('הלוח השתנה מאז שההצעה הוצגה, ולכן שום דבר לא נשמר. אפשר לפתוח שוב את החריגה ולבחור מהרשימה המעודכנת.')
  // Changes exactly these places and nothing else. The people in them stay as a manual choice.
  function movePeople(actor,action,moves) {
    const schedule=shifts.plan(undefined,null,null,null,moves[0].shift.task.team_id),pin=db.prepare(`INSERT INTO account_shift_overrides VALUES (?,?,?,?)
      ON CONFLICT(task_id,starts,stops) DO UPDATE SET people=excluded.people`)
    const roster=new Map(workspace.roster({role:'owner'}).map(person=>[person.id,person]))
    for(const {shift,out,in:other} of moves){
      const planned=schedule.find(item=>slotKey(item)===slotKey(shift))
      if(!planned||out&&!planned.people.some(({id})=>id===out.id)||!out&&!planned.missing)throw outOfDate()
      planned.people=[...planned.people.filter(({id})=>id!==out?.id),...other?[roster.get(other.id)]:[]]
      planned.pinned=planned.people.map(({id})=>id)
      planned.missing=planned.required-planned.people.length
      pin.run(shift.task.id,shift.start,shift.stop,JSON.stringify(planned.pinned))
      // Planning later must not put someone back into a shift that the commander took them off.
      if(!other)db.prepare('INSERT OR IGNORE INTO shift_refusals(account_id,task_id,starts,stops,actor_id) VALUES (?,?,?,?,?)').run(out.id,shift.task.id,shift.start,shift.stop,actor)
    }
    shifts.sync(actor,action,schedule)
    // If the check before saving had to plan anything else, this is no longer what the commander saw.
    const saved=new Map(workspace.savedShifts({role:'owner'}).map(shift=>[slotKey(shift),shift.people.map(({id})=>id).sort().join()]))
    if(schedule.some(shift=>saved.get(slotKey(shift))!==shift.people.map(({id})=>id).sort().join()))throw outOfDate()
  }
  // Shows what the new activity does to the schedule. The digest ties the approval to exactly these changes.
  function replacementPreview(event,movable){
    db.exec('SAVEPOINT replacement')
    let changed
    try{
      const answer=db.prepare("UPDATE event_replies SET status='accepted' WHERE event_id=? AND account_id=?")
      for(const id of movable)answer.run(event.id,id)
      changed=shifts.compare()
    }finally{db.exec('ROLLBACK TO replacement; RELEASE replacement')}
    const rest=8*3600000,from=Date.parse(event.start_at+'Z')-rest,until=Date.parse(event.end_at+'Z')+rest
    const direct=changed.filter(row=>row.starts<until&&row.stops>from&&row.before.some(id=>movable.includes(id)&&!row.after.includes(id)))
    const names=ids=>ids.map(nameOf)
    return {
      token:createHash('sha256').update(JSON.stringify(changed)).digest('hex'),others:changed.length-direct.length,
      rows:direct.map(row=>({title:row.title,starts:row.starts,stops:row.stops,missing:row.missing,
        out:names(row.before.filter(id=>!row.after.includes(id))),in:names(row.after.filter(id=>!row.before.includes(id)))}))
    }
  }
  const ownerLog=db.prepare('INSERT INTO owner_changes(account_id,actor_id,action) VALUES (?,?,?)')
  function release(actor,id) {
    db.prepare('DELETE FROM workspace_owner WHERE account_id=?').run(id)
    ownerLog.run(id,actor,'released')
  }
  // Undecided requests are closed, because nobody would be able to decide them.
  function leaveTeam(actor,id) {
    const current=membership.get(id)
    const open=db.prepare(`INSERT INTO account_request_cancellations(request_id) SELECT id FROM account_requests
      WHERE account_id=? AND status IN ('review','final') ON CONFLICT DO NOTHING RETURNING request_id`).all(id)
    for(const {request_id} of open)log.run(request_id,actor,'cancelled')
    if(!current)return
    // A deputy's rights came from the manager who is leaving.
    if(current.role==='manager')db.prepare('DELETE FROM team_permissions WHERE team_id=?').run(current.team_id)
    db.prepare('DELETE FROM account_memberships WHERE account_id=?').run(id)
  }
  // Nothing is saved until the manager approves the proposed replacements.
  function withPreview(save){
    let preview=null
    const propose=(event,movable,afterReply,data)=>{
      if(!movable.length)return
      const proposal=replacementPreview(event,movable)
      if(data.get('replace')===proposal.token)return
      preview={...proposal,afterReply,changed:data.has('replace')}
      throw preview
    }
    try{return save(propose)}
    catch(error){
      if(!preview||error!==preview)throw error
      return {preview}
    }
  }
  const mayDecide=(context,r)=>!r.cancelled&&r.account_id!==context.accountId&&
    (r.status===(context.role==='owner'?'final':'review')||r.status==='review'&&context.role==='owner'&&context.team?.team_id===r.team_id)
  function activityDuring({account_id,leaves_at,returns_at}) {
    const activity=workspace.eventAssignments({role:'owner'},leaves_at.slice(0,10),returns_at.slice(0,10))
      .find(item=>item.id===account_id&&item.start_at<returns_at&&item.end_at>leaves_at)
    return activity&&`${nameOf(account_id)} כבר משובץ לפעילות ״${activity.title}״ (${timesOf(activity.start_at,activity.end_at)}). יש להחליף אותו במסך הפעילויות לפני האישור.`
  }
  // Plans the schedule as if these requests were approved, reads the result and takes everything back.
  function tryLeaves(actor,requests,read) {
    db.exec('SAVEPOINT leave_trial')
    try{
      const now=moment()
      for(const r of requests){
        const leaves_at=r.leaves_at<now?now:r.leaves_at
        db.prepare("UPDATE account_requests SET status='approved',start_date=? WHERE id=?").run(leaves_at.slice(0,10),r.id)
        saveTimes(r.id,r,{leaves_at,returns_at:r.returns_at})
      }
      shifts.sync(actor,'leave',undefined,false)
      return read()
    }finally{db.exec('ROLLBACK TO leave_trial; RELEASE leave_trial')}
  }
  // Requests that wait for a decision, with the team that would have to fill in.
  const waitingLeaves=db.prepare(`SELECT r.id,r.account_id,r.team_id,r.status,r.start_date,r.end_date,${leavesAt} AS leaves_at,${returnsAt} AS returns_at
    FROM account_requests r LEFT JOIN account_request_times x ON x.request_id=r.id
    WHERE r.status IN ('review','final') AND NOT EXISTS (SELECT 1 FROM account_request_cancellations c WHERE c.request_id=r.id) ORDER BY leaves_at,r.id`)
  const openLeaves=()=>waitingLeaves.all()
  // One whose time is over can only be rejected, so it does not count.
  const besides=request=>openLeaves().filter(r=>r.id!==request.id&&r.team_id===request.team_id&&r.returns_at>moment()&&r.leaves_at<request.returns_at&&r.returns_at>request.leaves_at)
  // Answers that were worked out in advance, by the schedule and the requests they stand for, and the last one shown for a request.
  // "ahead" are answers for the second request of a pair after the first is approved, by the pair they came from.
  const checks=new Map(),shown=new Map(),ahead=new Map()
  const checkKey=requests=>JSON.stringify([shifts.stateOf(membership.get(requests[0].account_id)?.team_id??requests[0].team_id),
    ...(requests.length===2?requests:[...requests].sort((a,b)=>a.id-b.id)).map(r=>[r.id,r.leaves_at,r.returns_at])])
  // Two requests are tried one after the other, the way they are approved. Each approval plans around the one before it,
  // so the order matters, and trying both at once can leave other shifts open. More than two are tried at once, because
  // every order would take too long. That tells if there will be a gap, but not exactly where.
  function tryTogether([first,...others]) {
    if(others.length!==1)return {effect:tryApproval([first,...others])}
    const compared=compareTeam(first)
    let next=null
    const both=()=>tryLeaves(null,[first],()=>{
      // This is the situation right after the first approval, so the answer and the plan also serve the second one then.
      const key=checkKey(others),own=compareTeam(others[0])
      return tryLeaves(null,others,()=>{
        next={key,effect:own(),plan:shifts.latestPlan()}
        return compared()
      })
    })
    try{return {effect:both(),next}}
    catch(error){
      if(error instanceof PlanRefused)return {effect:{blocked:error.message}}
      throw error
    }
  }
  const unknown=effect=>Boolean(effect.blocked||effect.failed)
  function answerFor(request) {
    const alone=checks.get(checkKey([request]))?.effect,others=besides(request)
    if(!alone){
      const before=shown.get(request.id)
      return before?{...before,updating:true}:{pending:true}
    }
    if(alone.blocked||alone.failed)return alone
    const together=others.length?checks.get(checkKey([request,...others]))?.effect:{gaps:[]}
    const effect={...alone,others:others.length,names:others.map(r=>nameOf(r.account_id)),together:together?.gaps||[],
      ...together&&unknown(together)?{unsure:true}:{}}
    if(!together)return {...effect,combining:true}
    shown.set(request.id,effect)
    return effect
  }
  function tryApproval(requests,tried=()=>{}) {
    const compared=compareTeam(requests[0])
    try{return tryLeaves(null,requests,()=>{tried();return compared()})}
    catch(error){
      if(error instanceof PlanRefused)return {blocked:error.message}
      throw error
    }
  }
  // Remembers a team's schedule now. The function it returns says what became worse since then.
  function compareTeam(request) {
    const team=membership.get(request.account_id)?.team_id??request.team_id
    const read=()=>workspace.savedShifts({role:'owner'},{team})
    const before=read(),mine=workspace.savedShifts({role:'owner'},{person:request.account_id}).filter(shift=>!shift.locked)
    return ()=>{
      const after=read(),gaps=newGaps(before,after),worse=[]
      const limits=stretchLimits(workspace.tasks({role:'owner'}).filter(task=>task.team_id===team))
      // Loads are compared over the whole weeks that the leave touches, Sunday to Saturday.
      const first=Date.parse(request.leaves_at.slice(0,10)),last=Date.parse(request.returns_at.slice(0,10))
      const from=first-new Date(first).getUTCDay()*dayMs,until=last+(7-new Date(last).getUTCDay())*dayMs
      const [old,now]=[before,after].map(list=>dutyOf(list,from,until,limits?.least??8*hourMs))
      const longest=(limits?.longest??12*hourMs)/hourMs
      const tired=[...now].filter(([id,{stretch}])=>stretch>longest&&stretch>(old.get(id)?.stretch||0)).sort(([,a],[,b])=>b.stretch-a.stretch)
      const names=new Map(workspace.roster({role:'owner'}).map(person=>[person.id,nameInTeam(person)]))
      if(tired.length)worse.push(`פחות מנוחה: ${tired.slice(0,3).map(([id,{stretch}])=>`${nameOf(id)} ${inHours(stretch)} שעות ברצף`).join(', ')}${tired.length>3?` ועוד ${tired.length-3}`:''}. הרצף הרגיל בצוות הוא עד ${inHours(longest)} שעות.`)
      // Uneven work is a warning only when the difference grows by more than one shift.
      const present=workspace.roster({role:'owner'}).filter(person=>person.team_id===team&&person.role==='employee'&&person.id!==request.account_id)
      const range=duty=>{
        const hours=present.map(({id})=>duty.get(id)?.hours||0)
        return Math.max(0,...hours)-Math.min(...hours,Infinity)
      }
      const step=Math.max(0,...after.map(shift=>shift.stop-shift.start))/hourMs,[was,is]=[range(old),range(now)]
      if(present.length>1&&is-was>step)worse.push(`עומס לא מאוזן: הפער בין חברי הצוות יגיע ל־${inHours(is)} שעות בשבוע, במקום ${inHours(was)}.`)
      const kept=new Map(before.map(shift=>[slotKey(shift),shift]))
      const same=(a,b)=>a.people.length===b.people.length&&a.people.every(({id})=>b.people.some(person=>person.id===id))
      const changed=after.filter(shift=>!kept.has(slotKey(shift))||!same(shift,kept.get(slotKey(shift)))).length
      const token=gaps.length||worse.length?createHash('sha256').update(JSON.stringify([gaps,worse])).digest('hex').slice(0,32):''
      return {gaps,worse,changed,token,...replacementsFor(mine,request),
        tired:tired.map(([id,{stretch}])=>({name:names.get(id)||nameOf(id),hours:stretch})),longest,uneven:present.length>1&&is-was>step?[is,was]:null}
    }
  }
  // Who took over the shifts that a person had during a leave, in words for a notice.
  function replacementsFor(before,{leaves_at,returns_at}) {
    const starts=Date.parse(leaves_at+'Z'),stops=Date.parse(returns_at+'Z')
    const affected=before.filter(shift=>shift.start<stops&&shift.stop>starts)
    if(!affected.length)return {replacements:'לא היו משמרות בזמן הזה, ולכן אין צורך במחליפים.',swaps:[]}
    const now=new Map(workspace.savedShifts({role:'owner'},{from:affected[0].date,end:affected.at(-1).date}).map(shift=>[slotKey(shift),shift]))
    const swaps=affected.map(shift=>{
      const after=now.get(slotKey(shift)),had=new Set(shift.people.map(({id})=>id))
      const found=after?.people.filter(({id})=>!had.has(id))||[],other=after?.missing>shift.missing?'נשאר מקום פנוי':'השעות חולקו מחדש'
      return {title:shift.task.title,starts:shift.start,stops:shift.stop,who:found.map(nameInTeam).join(', ')||other,full:found.map(({id})=>nameOf(id)).join(', ')||other}
    })
    const rows=swaps.slice(0,6).map(({title,starts,full})=>`${title} ${readableStamp(new Date(starts).toISOString().slice(0,16))}: ${full}`)
    return {swaps,replacements:'מחליפים: '+rows.join('; ')+(affected.length>6?`; ועוד ${affected.length-6} משמרות`:'')+'.'}
  }
  // Someone on approved leave cannot take part, so whoever sent the invitation learns about it now.
  function declineInvites({account_id,leaves_at,returns_at}){
    for(const event of workspace.pendingInvites(account_id).filter(event=>event.start_at<returns_at&&event.end_at>leaves_at)){
      db.prepare("UPDATE event_replies SET status='declined',answered_at=CURRENT_TIMESTAMP WHERE event_id=? AND account_id=?").run(event.id,account_id)
      db.prepare('UPDATE event_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND event_id=? AND read_at IS NULL').run(account_id,event.id)
      alert.run(event.created_by,event.team_id,'דחיית זימון עקב היעדרות מאושרת · '+nameOf(account_id)+' · '+event.title)
    }
  }
  // Save the resulting schedule in the same transaction as the change that caused it.
  function reschedule(actor,action,callback) {
    return atomic(()=>{
      const error=callback()
      if(!error)shifts.sync(actor,action)
      return error
    })
  }
  const addCeilings=()=>db.prepare(`INSERT INTO account_task_ceilings SELECT s.task_id,? FROM account_task_staffing s
    WHERE s.task_id NOT IN (SELECT task_id FROM account_task_ceilings) AND s.task_id NOT IN (SELECT task_id FROM account_task_coverage)
      AND s.task_id NOT IN (SELECT task_id FROM account_task_full_attendance)`).run(defaultCeilingMinutes).changes
  // The main manager stops managing the team directly, and does not become one of its employees.
  function stepDown(id,team) {
    db.prepare('DELETE FROM team_permissions WHERE team_id=?').run(team)
    db.prepare('DELETE FROM account_memberships WHERE account_id=?').run(id)
  }
  const workspace={
    savedShifts:(context,range)=>shifts.list(context,range),
    shiftChanges:shift=>shifts.changes(shift),
    takenShifts:list=>shifts.taken(list),
    // When each person came to the team they are in now, in local time.
    joinedTeams:()=>new Map(db.prepare(`SELECT account_id,to_team,max(created_at) AS at FROM account_membership_history
      WHERE to_team IS NOT from_team GROUP BY account_id`).all().map(row=>[row.account_id,{team:row.to_team,at:localNow(Date.parse(row.at.replace(' ','T')+'Z'))}])),
    openPlaces:()=>shifts.openPlaces(),
    explainGaps:team=>shifts.explainGaps(team),
    // How long people are on duty without a real break, for the teams that this person can see.
    stretches:(context,range)=>shifts.stretches(context,range),
    passedLimits:context=>shifts.passedLimits(context),
    // Planning can take seconds. "plansFor" runs a change on a copy of the database for its plans, and "withPlans" makes the
    // same change here with them.
    plansFor:(name,args)=>shifts.collectPlans(()=>workspace[name](...args)),
    withPlans:(plans,change)=>shifts.withPlans(plans,change),
    teamState:team=>shifts.stateOf(team),
    // Every saved shift with the ids of its people, to compare the schedule before and after a change.
    shiftRows,
    // Makes a change only if "check" accepts what it did to the shifts. It gets the rows before and after, inside the
    // transaction, and a text that it returns undoes everything.
    withCheck(check,change) {
      watching=check
      try{return change()}
      finally{watching=null}
    },
    syncShifts:(actor,action)=>shifts.sync(actor,action),
    // Gives shifts to people who joined with a code. They are already in the team.
    planJoined:actor=>reschedule(actor,'roster',()=>{}),
    // Runs when a database opens. Automatic tasks from before the ceiling was required get the default one.
    importShifts(){
      atomic(()=>{
        const capped=addCeilings()
        if(shifts.needsImport())shifts.sync(null,'import')
        else if(capped)shifts.sync(null,'ceiling',undefined,true)
        // A plan saved by an older version may break a rule that was added since.
        else if(shifts.outdated())shifts.sync(null,'rules',undefined,true)
        else if(!shifts.inputsKnown())shifts.rememberInputs()
      })
    },
    moment,
    appointManager(actor,data){
      const team=Number(data.get('team')),id=data.get('accountId')
      return reschedule(actor,'roster',()=>{
        if(!isOwner(actor)||!activeTeam.get(team)||id===null)return 'אין הרשאה למנות מנהל.'
        const prior=managerFor.get(team)?.account_id||''
        if(prior!==data.get('previousManager'))return 'מנהל המסגרת השתנה. יש לרענן את הדף.'
        if(prior===id)return
        const member=id&&membership.get(id),self=id===actor
        if(self&&member)return 'אפשר לנהל ישירות צוות אחד. בטלו קודם את הניהול הישיר של הצוות הנוכחי.'
        if(id&&!self&&(member?member.team_id!==team||member.role!=='employee':
          !db.prepare('SELECT 1 FROM accounts WHERE id=? AND id NOT IN (SELECT account_id FROM workspace_owner)').get(id)||removal.get(id)))
          return 'יש לבחור אדם מתוך המסגרת או חשבון ללא שיוך.'
        if(isOwner(prior))stepDown(prior,team)
        else if(prior){
          db.prepare("UPDATE account_memberships SET role='employee' WHERE account_id=?").run(prior)
          membershipLog.run(prior,actor,team,team,'manager','employee')
        }
        if(id){
          if(member)db.prepare("UPDATE account_memberships SET role='manager' WHERE account_id=?").run(id)
          else db.prepare("INSERT INTO account_memberships VALUES (?,?,'manager')").run(id,team)
          membershipLog.run(id,actor,member?team:null,team,member?'employee':null,'manager')
          const moved=db.prepare(`UPDATE account_requests SET status='final' WHERE account_id=? AND status='review'
            AND NOT EXISTS(SELECT 1 FROM account_request_cancellations c WHERE c.request_id=account_requests.id) RETURNING id`).all(id)
          for(const r of moved){
            log.run(r.id,actor,'final')
            notify([id],actor,r.id,'בקשת היציאה שלך הועברה למנהל הראשי בעקבות המינוי.')
          }
        }
      })
    },
    canDeputyApprove(id){return this.context(id).role==='employee'&&rights.read(id).includes('approve')},
    setPermissions(actor,data){return atomic(()=>rights.update(actor,data))},
    setDeputyApproval(actor,data){
      const fields=new URLSearchParams(data)
      fields.set('target','deputy')
      return atomic(()=>rights.update(actor,fields,'approve'))
    },
    appointDeputy(actor,data){
      const team=Number(data.get('team')),id=data.get('accountId')
      return atomic(()=>{
        if(!isOwner(actor)||!activeTeam.get(team)||id===null)return 'אין הרשאה למינוי סגן.'
        if(!id){db.prepare('DELETE FROM team_deputies WHERE team_id=?').run(team);return}
        const member=membership.get(id)
        if(member?.team_id!==team||member.role!=='employee')return 'יש לבחור עובד מהצוות.'
        db.prepare('INSERT INTO team_deputies VALUES (?,?) ON CONFLICT(team_id) DO UPDATE SET account_id=excluded.account_id').run(team,id)
      })
    },
    canApprove(id){return this.context(id).role==='manager'&&rights.read(id).includes('approve')},
    setApproval(actor,data){
      const fields=new URLSearchParams(data)
      fields.set('target','manager')
      return atomic(()=>rights.update(actor,fields,'approve'))
    },
    // Teams that main managers manage directly. The roster lists only people who can be assigned.
    ownerLed:()=>db.prepare(`SELECT m.team_id AS led_team,a.id,a.first_name,a.last_name,'owner' AS role,d.photo IS NOT NULL AS has_photo
      FROM account_memberships m JOIN workspace_owner o ON o.account_id=m.account_id JOIN accounts a ON a.id=m.account_id
      LEFT JOIN account_profile_details d ON d.account_id=a.id`).all(),
    context(id) {
      const team = membership.get(id)
      const deputy=team?.role==='employee' && Boolean(deputySeat.get(team.team_id,id))
      return {accountId:id,rights:rights.read(id),role:isOwner(id)?'owner':team?.role||'employee',team,deputy}
    },
    roster(context) {
      const rows=db.prepare(`
        SELECT a.id,a.first_name,a.last_name,m.team_id,m.role,EXISTS(SELECT 1 FROM team_deputies dep WHERE dep.account_id=a.id) AS deputy,t.name AS team_name,d.photo IS NOT NULL AS has_photo FROM accounts a
        LEFT JOIN account_memberships m ON m.account_id=a.id LEFT JOIN account_teams t ON t.id=m.team_id
        LEFT JOIN account_profile_details d ON d.account_id=a.id
        WHERE a.id NOT IN (SELECT account_id FROM workspace_owner)
          AND a.id NOT IN (SELECT account_id FROM account_removals WHERE restored_at IS NULL) AND (?='owner' OR m.team_id=?)
        ORDER BY t.name,CASE m.role WHEN 'manager' THEN 0 ELSE 1 END,a.first_name,a.last_name
      `).all(context.role,context.team?.team_id??null)
      const places=new Map([...new Set(rows.map(row=>row.team_name))].sort((a,b)=>teamOrder(a||'',b||'')).map((name,index)=>[name,index]))
      return rows.sort((a,b)=>places.get(a.team_name)-places.get(b.team_name))
    },
    visibleProfile(viewer,target,context) {
      return db.prepare(`
        SELECT a.id,a.first_name,a.last_name,m.team_id,t.name AS team_name,
          CASE WHEN o.account_id IS NOT NULL THEN 'owner' ELSE COALESCE(m.role,'employee') END AS role,
          EXISTS(SELECT 1 FROM team_deputies dep WHERE dep.team_id=m.team_id AND dep.account_id=a.id) AS deputy,
          (SELECT removed_at FROM account_removals x WHERE x.account_id=a.id AND x.restored_at IS NULL) AS removed_at,
          manager.id AS manager_id,manager.first_name AS manager_first_name,manager.last_name AS manager_last_name,
          d.photo IS NOT NULL AS has_photo
        FROM accounts a LEFT JOIN account_memberships m ON m.account_id=a.id
        LEFT JOIN workspace_owner o ON o.account_id=a.id LEFT JOIN account_teams t ON t.id=m.team_id
        LEFT JOIN account_memberships lead ON lead.team_id=m.team_id AND lead.role='manager'
        LEFT JOIN accounts manager ON manager.id=lead.account_id
        LEFT JOIN account_profile_details d ON d.account_id=a.id
        WHERE a.id=? AND (a.id=? OR ?='owner' OR m.team_id=?)
      `).get(target,viewer,context.role,context.team?.team_id??null)
    },
    owners:()=>db.prepare(`SELECT a.id,a.first_name,a.last_name,'owner' AS role,d.photo IS NOT NULL AS has_photo
      FROM workspace_owner o JOIN accounts a ON a.id=o.account_id
      LEFT JOIN account_profile_details d ON d.account_id=a.id ORDER BY o.position`).all(),
    ownerChanges:()=>db.prepare(`SELECT c.action,c.created_at,trim(a.first_name||' '||a.last_name) AS name,
      trim(b.first_name||' '||b.last_name) AS actor FROM owner_changes c JOIN accounts a ON a.id=c.account_id
      JOIN accounts b ON b.id=c.actor_id ORDER BY c.id DESC LIMIT 10`).all(),
    removedPeople:()=>db.prepare(`SELECT a.id,a.first_name,a.last_name,x.removed_at FROM account_removals x
      JOIN accounts a ON a.id=x.account_id WHERE x.restored_at IS NULL ORDER BY x.id DESC`).all(),
    isRemoved:id=>Boolean(removal.get(id)),
    // The account and its history stay. Pilot sign-in details live in another database, so its caller
    // passes a step that runs in the same transaction and may refuse before anything is written.
    removePerson(actor,data,step=()=>{}) {
      const id=data.get('accountId')
      return reschedule(actor,'removal',()=>{
        const person=account.get(id)
        if(!isOwner(actor)||!person||removal.get(id))return 'האדם לא נמצא או שכבר הוסר.'
        if(isOwner(id))return 'כדי להסיר מנהל ראשי, יש לבטל קודם את התפקיד שלו.'
        const refused=step(id)
        if(refused)return refused
        leaveTeam(actor,id)
        db.prepare('INSERT INTO account_removals(account_id,actor_id) VALUES (?,?)').run(id,actor)
        db.prepare('DELETE FROM account_sessions WHERE account_id=?').run(id)
        db.prepare('DELETE FROM assistant_keys WHERE account_id=?').run(id)
        // Declining keeps the original invitation list. A deleted list would open the activity to the whole team.
        const upcoming=db.prepare(`SELECT e.* FROM event_participants p JOIN account_events e ON e.id=p.event_id
          LEFT JOIN event_replies r ON r.event_id=e.id AND r.account_id=p.account_id
          WHERE p.account_id=? AND e.cancelled_at IS NULL AND e.start_at>? AND COALESCE(r.status,'')<>'declined'`)
          .all(id,moment())
        for(const event of upcoming){
          db.prepare(`INSERT INTO event_replies VALUES (?,?,'declined',CURRENT_TIMESTAMP)
            ON CONFLICT(event_id,account_id) DO UPDATE SET status='declined',answered_at=CURRENT_TIMESTAMP`).run(event.id,id)
          if(event.created_by!==id)alert.run(event.created_by,event.team_id,`חסר משתתף עקב הסרה מהארגון · ${person.name} · ${event.title}`)
        }
      })
    },
    restorePerson(actor,data,step=()=>{}) {
      const id=data.get('accountId')
      return atomic(()=>{
        if(!isOwner(actor)||!removal.get(id))return 'האדם לא נמצא ברשימת המוסרים.'
        const refused=step(id)
        if(refused)return refused
        db.prepare('UPDATE account_removals SET restored_by=?,restored_at=CURRENT_TIMESTAMP WHERE account_id=? AND restored_at IS NULL').run(actor,id)
      })
    },
    // Transfer appoints the other person and releases the actor in one step.
    appointOwner(actor,data) {
      const id=data.get('accountId')
      return reschedule(actor,'owner',()=>{
        if(!isOwner(actor)||!account.get(id)||removal.get(id))return 'יש לבחור אדם פעיל מהארגון.'
        if(isOwner(id))return 'האדם שנבחר כבר מנהל ראשי.'
        leaveTeam(actor,id)
        db.prepare('INSERT INTO workspace_owner(account_id) VALUES (?)').run(id)
        ownerLog.run(id,actor,'appointed')
        if(data.get('transfer')==='1')release(actor,actor)
      })
    },
    releaseOwner(actor,data) {
      const id=data.get('accountId')
      return reschedule(actor,'owner',()=>{
        if(!isOwner(actor)||!isOwner(id))return 'האדם שנבחר אינו מנהל ראשי.'
        if(ownerIds().length===1)return 'בארגון חייב להיות לפחות מנהל ראשי אחד. מנו קודם מנהל נוסף.'
        release(actor,id)
      })
    },
    rename(id,data) {
      const first=data.get('firstName')?.trim(),last=data.get('lastName')?.trim()
      if(!first||!last||first.length>60||last.length>60)return 'יש להזין שם פרטי ושם משפחה באורך תקין.'
      db.prepare('UPDATE accounts SET first_name=?,last_name=? WHERE id=?').run(first,last,id)
    },
    teams:()=>db.prepare('SELECT id,name FROM account_teams WHERE id NOT IN (SELECT team_id FROM account_team_archives) ORDER BY name').all().sort((a,b)=>teamOrder(a.name,b.name)),
    archivedTeams:()=>db.prepare(`SELECT t.id,t.name,a.archived_at FROM account_team_archives a
      JOIN account_teams t ON t.id=a.team_id ORDER BY a.archived_at DESC,t.name`).all(),
    membershipHistory(id) {
      return db.prepare(`SELECT h.from_role,h.to_role,h.created_at,previous.name AS from_name,destination.name AS to_name,
        actor.first_name,actor.last_name FROM account_membership_history h
        LEFT JOIN account_teams previous ON previous.id=h.from_team JOIN account_teams destination ON destination.id=h.to_team
        JOIN accounts actor ON actor.id=h.actor_id WHERE h.account_id=? ORDER BY h.id DESC`).all(id)
    },
    profileDetails(id) {
      return db.prepare('SELECT identity_number,personal_number,photo IS NOT NULL AS has_photo FROM account_profile_details WHERE account_id=?').get(id)
    },
    registrationDetails(viewer,target) {
      if(viewer!==target&&!isOwner(viewer))return undefined
      return db.prepare(`SELECT a.email,d.identity_number,d.personal_number FROM accounts a
        LEFT JOIN account_profile_details d ON d.account_id=a.id WHERE a.id=?`).get(target)
    },
    profilePhoto(id) {
      return db.prepare('SELECT photo_type,photo FROM account_profile_details WHERE account_id=? AND photo IS NOT NULL').get(id)
    },
    async savePhoto(id,data) {
      const remove=data.has('removePhoto'),file=data.get('photo')
      if(!remove&&!file?.size)return 'יש לבחור תמונה.'
      let photo=null,type=null
      if(!remove){
        if(file.size>256*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))return 'יש לבחור תמונת PNG, JPEG או WebP עד 256 ק״ב.'
        photo=Buffer.from(await file.arrayBuffer());type=file.type
        if(!photoMatches(type,photo))return 'תוכן הקובץ אינו תואם לסוג התמונה.'
      }
      db.prepare(`INSERT INTO account_profile_details(account_id,identity_number,personal_number,photo_type,photo) VALUES (?,'','',?,?)
        ON CONFLICT(account_id) DO UPDATE SET photo_type=excluded.photo_type,photo=excluded.photo`).run(id,type,photo)
    },
    async saveProfile(id,data) {
      const first=data.get('firstName')?.trim(),last=data.get('lastName')?.trim()
      if(!first||!last||first.length>60||last.length>60)return 'יש להזין שם פרטי ושם משפחה באורך תקין.'
      const identity=data.get('identityNumber')?.trim()??null,personal=data.get('personalNumber')?.trim()??null
      if((identity?.length||0)>30||(personal?.length||0)>30)return 'מספר זיהוי יכול לכלול עד 30 תווים.'
      const file=data.get('photo')
      let photo=null,type=null
      if(file?.size){
        if(file.size>256*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))return 'יש לבחור תמונת PNG, JPEG או WebP עד 256 ק״ב.'
        photo=Buffer.from(await file.arrayBuffer());type=file.type
        if(!photoMatches(type,photo))return 'תוכן הקובץ אינו תואם לסוג התמונה.'
      }
      atomic(()=>{
        db.prepare('UPDATE accounts SET first_name=?,last_name=? WHERE id=?').run(first,last,id)
        db.prepare(`INSERT INTO account_profile_details(account_id,identity_number,personal_number)
          VALUES (?,COALESCE(?,''),COALESCE(?,'')) ON CONFLICT(account_id) DO UPDATE SET
          identity_number=COALESCE(?,account_profile_details.identity_number),personal_number=COALESCE(?,account_profile_details.personal_number)`)
          .run(id,identity,personal,identity,personal)
        if(photo||data.has('removePhoto'))db.prepare('UPDATE account_profile_details SET photo_type=?,photo=? WHERE account_id=?').run(type,photo,id)
      })
    },
    createTeam(data,actor=null) {
      const name=data.get('name')?.trim(),lead=data.get('lead')==='1'
      if(!name||name.length>80)return 'יש להזין שם צוות עד 80 תווים.'
      return atomic(()=>{
        if(lead&&!isOwner(actor))return 'רק המנהל הראשי יכול לפתוח צוות בניהולו.'
        if(lead&&membership.get(actor))return 'כבר יש צוות בניהולך הישיר.'
        const team=db.prepare('INSERT INTO account_teams (name) VALUES (?) ON CONFLICT(name) DO NOTHING RETURNING id').get(name)
        if(!team)return 'כבר קיים צוות בשם זה.'
        if(!lead)return
        db.prepare("INSERT INTO account_memberships VALUES (?,?,'manager')").run(actor,team.id)
        membershipLog.run(actor,actor,null,team.id,null,'manager')
      })
    },
    renameTeam(data) {
      const id=Number(data.get('teamId')),name=data.get('name')?.trim()
      if(!Number.isSafeInteger(id)||!name||name.length>80)return 'יש להזין שם צוות עד 80 תווים.'
      const result=db.prepare(`UPDATE account_teams SET name=? WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives)
        AND NOT EXISTS (SELECT 1 FROM account_teams WHERE name=? AND id<>?)`).run(name,id,name,id)
      if(!result.changes)return 'הצוות לא נמצא או שהשם כבר בשימוש.'
    },
    archiveTeam(actor,data) {
      const team=Number(data.get('teamId'))
      if(!isOwner(actor)||!Number.isSafeInteger(team))return 'אין הרשאה למחוק את הצוות.'
      return reschedule(actor,'team',()=>{
        const alone=!db.prepare('SELECT 1 FROM account_memberships WHERE team_id=? AND account_id<>?').get(team,actor)
        if(alone&&ownerLeads(team))stepDown(actor,team)
        const result=db.prepare(`INSERT INTO account_team_archives(team_id,actor_id) SELECT id,? FROM account_teams t
          WHERE id=? AND NOT EXISTS(SELECT 1 FROM account_memberships WHERE team_id=t.id)
          ON CONFLICT(team_id) DO NOTHING`).run(actor,team)
        if(!result.changes)return 'הצוות אינו זמין למחיקה. אם עדיין יש בו אנשים, יש להעביר אותם תחילה.'
      })
    },
    restoreTeam(actor,data) {
      const team=Number(data.get('teamId'))
      if(!isOwner(actor)||!Number.isSafeInteger(team))return 'אין הרשאה לשחזר את הצוות.'
      return reschedule(actor,'team',()=>{
        if(!db.prepare('DELETE FROM account_team_archives WHERE team_id=?').run(team).changes)return 'הצוות לא נמצא בארכיון.'
      })
    },
    changeMembership(actor,data,transfer=false) {
      const id=data.get('accountId'),team=Number(data.get('team')),role=data.get('role')
      if(!isOwner(actor)||isOwner(id)||removal.get(id))return 'אין הרשאה לשנות את השיוך של החשבון הזה.'
      if(!Number.isSafeInteger(team)||!['employee','manager'].includes(role))return 'יש לבחור צוות ותפקיד תקינים.'
      return reschedule(actor,'roster',()=>{
        if(!activeTeam.get(team)||!db.prepare('SELECT 1 FROM accounts WHERE id=?').get(id))return 'הצוות או החשבון לא נמצאו.'
        const current=membership.get(id),lead=managerFor.get(team)
        if(transfer&&(!current||String(current.team_id)!==data.get('previousTeam')||current.role!==data.get('previousRole')))return 'השיוך השתנה. פתחו את הפרופיל מחדש לפני השמירה.'
        if(!transfer&&current)return 'החשבון כבר משויך. אפשר לשנות את השיוך מתוך הפרופיל.'
        if(current?.team_id===team&&current.role===role)return
        if(role==='manager'&&lead&&lead.account_id!==id)return 'כבר קיים מנהל בצוות היעד. כדי למנות מנהל אחר, עדכנו קודם את התפקיד של המנהל הקיים.'
        db.prepare(`INSERT INTO account_memberships VALUES (?,?,?) ON CONFLICT(account_id)
          DO UPDATE SET team_id=excluded.team_id,role=excluded.role`).run(id,team,role)
        membershipLog.run(id,actor,current?.team_id??null,team,current?.role??null,role)
        if(current&&(current.team_id!==team||current.role==='employee'&&role==='manager')){
          const stage=role==='manager'?'final':'review'
          const moved=db.prepare(`UPDATE account_requests SET team_id=?,status=? WHERE account_id=? AND status IN ('review','final')
            AND NOT EXISTS (SELECT 1 FROM account_request_cancellations c WHERE c.request_id=account_requests.id) RETURNING id`).all(team,stage,id)
          for(const request of moved){
            log.run(request.id,actor,stage==='final'?'final':'reassigned')
            if(stage==='final')notify([id],actor,request.id,'בקשת היעדרות פתוחה הועברה להחלטה של המנהל הראשי לאחר שינוי התפקיד.')
            else notify([id,managerFor.get(team)?.account_id],actor,request.id,'בקשת היעדרות פתוחה הועברה לבדיקה ראשונית בצוות החדש.')
          }
        }
      })
    },
    requests(id,context) {
      const team=context.team?.team_id??null
      return requests.all(id,context.role==='owner'&&team?'manager':context.role,team,rights.read(id).some(k=>k==='approve'||k==='reject')?'deputy':'',team,context.role)
    },
    unreadRequests(id,context) {
      const seen=new Map(db.prepare('SELECT request_id,status FROM account_request_views WHERE account_id=?').all(id).map(row=>[row.request_id,row.status]))
      return this.requests(id,context).filter(r=>seen.get(r.id)!==(r.cancelled?'cancelled':r.status)).length
    },
    readRequests(id,context) {
      const visible=this.requests(id,context)
      if(!visible.length)return
      const remember=db.prepare(`INSERT INTO account_request_views VALUES (?,?,?)
        ON CONFLICT(account_id,request_id) DO UPDATE SET status=excluded.status WHERE status<>excluded.status`)
      atomic(()=>{
        for(const r of visible)remember.run(id,r.id,r.cancelled?'cancelled':r.status)
      })
    },
    approvedAbsences(id,context,start,end) {
      return db.prepare(`
        SELECT r.start_date,r.end_date,${leavesAt} AS leaves_at,${returnsAt} AS returns_at,r.account_id,t.id AS team_id,a.first_name,a.last_name,t.name AS team_name,r.id
        FROM account_requests r LEFT JOIN account_request_times x ON x.request_id=r.id JOIN accounts a ON a.id=r.account_id
        LEFT JOIN account_memberships current ON current.account_id=r.account_id
        JOIN account_teams t ON t.id=COALESCE(current.team_id,r.team_id)
        WHERE r.status='approved' AND r.start_date<=? AND r.end_date>=?
          AND NOT EXISTS(SELECT 1 FROM account_request_cancellations c WHERE c.request_id=r.id)
          AND NOT EXISTS(SELECT 1 FROM account_removals x WHERE x.account_id=r.account_id
            AND x.restored_at IS NULL AND r.end_date>=substr(x.removed_at,1,10))
          AND (r.account_id=? OR (?='manager' AND current.team_id=?) OR ?='owner')
        UNION ALL SELECT substr(u.leaves_at,1,10),substr(u.returns_at,1,10),u.leaves_at,u.returns_at,u.account_id,t.id,a.first_name,a.last_name,t.name,'urgent-'||u.id
        FROM urgent_absences u JOIN accounts a ON a.id=u.account_id JOIN account_memberships m ON m.account_id=u.account_id JOIN account_teams t ON t.id=m.team_id
        WHERE u.cancelled_at IS NULL AND substr(u.leaves_at,1,10)<=? AND substr(u.returns_at,1,10)>=?
          AND (u.account_id=? OR (?='manager' AND m.team_id=?) OR ?='owner')
        ORDER BY 1,7,8
      `).all(...[1,2].flatMap(()=>[end,start,id,context.role,context.team?.team_id??null,context.role]))
        .map(row=>({...row,starts:Date.parse(row.leaves_at+'Z'),stops:Date.parse(row.returns_at+'Z')}))
    },
    tasks(context,start='0001-01-01',end='9999-12-31') {
      return db.prepare(`SELECT q.*,t.name AS team_name,i.start_at,i.end_at,s.headcount,c.max_shift_minutes,l.minutes AS ceiling_minutes,w.task_id IS NOT NULL AS standby,z.task_id IS NOT NULL AS sleep,b.id AS follows_task_id,b.title AS follows_title,f.task_id IS NOT NULL AS all_present,x.longest_minutes AS stretch_minutes,x.off_minutes FROM account_tasks q JOIN account_teams t ON t.id=q.team_id
        LEFT JOIN account_task_intervals i ON i.task_id=q.id
        LEFT JOIN account_task_staffing s ON s.task_id=q.id
        LEFT JOIN account_task_coverage c ON c.task_id=q.id
        LEFT JOIN account_task_ceilings l ON l.task_id=q.id
        LEFT JOIN account_task_standby w ON w.task_id=q.id
        LEFT JOIN account_task_sleep z ON z.task_id=q.id AND w.task_id IS NOT NULL
        LEFT JOIN account_tasks b ON b.id=w.follows_task_id AND b.cancelled_at IS NULL AND b.team_id=q.team_id
          AND b.id NOT IN (SELECT task_id FROM account_task_full_attendance)
        LEFT JOIN account_task_full_attendance f ON f.task_id=q.id
        LEFT JOIN account_task_stretch x ON x.task_id=q.id
        WHERE q.cancelled_at IS NULL AND q.team_id NOT IN (SELECT team_id FROM account_team_archives)
          AND q.start_date<=? AND q.end_date>=? AND (i.end_at IS NULL OR i.end_at>?) AND (?='owner' OR q.team_id=?)
        ORDER BY q.start_date,COALESCE(substr(i.start_at,12),q.start_time),q.id`).all(end,start,start+'T00:00',context.role,context.team?.team_id??null)
    },
    saveTask(id,context,data,editId=null) {
      if(!rights.read(id).includes(editId===null?'createTask':'editTask'))return 'אין הרשאה להוסיף או לערוך משימה.'
      const title=data.get('title')?.trim(),start=parseDateInput(data.get('start')),end=parseDateInput(data.get('end'))
      const fromTime=parseTimeInput(data.get('fromTime')),toTime=parseTimeInput(data.get('toTime')),team=Number(data.get('team'))
      const mode=data.get('mode')||'daily'
      const locked=editId!==null&&!rights.read(id).includes('staff')
      if(locked){
        const existing=this.tasks(context).find(t=>t.id===editId)
        if(!existing)return 'המשימה אינה זמינה.'
        data=new URLSearchParams(data)
        data.set('allPresent',existing.all_present?'1':'0')
        data.set('headcount',existing.headcount||1)
        data.set('durationMode',existing.max_shift_minutes?'preferred':'automatic')
        data.set('shiftHours',(existing.max_shift_minutes||0)/60)
        data.set('ceilingHours',(existing.ceiling_minutes||defaultCeilingMinutes)/60)
        data.delete('standby')
      }
      const allPresent=data.get('allPresent')==='1'
      const staffing=data.get('headcount')?.trim()||'1'
      const headcount=Number(staffing)
      if(!/^\d+$/.test(staffing)||headcount<1||headcount>20)return 'יש לבחור בין 1 ל־20 עובדים למשמרת.'
      const standby=!allPresent&&data.get('standby')==='1'
      const sleep=standby&&data.get('sleep')==='1'
      const follows=standby&&data.get('follows')?Number(data.get('follows')):null
      // A task that takes over from another one changes shifts together with it, so it has no length of its own.
      const durationMode=follows===null&&data.get('durationMode')||'automatic'
      const shiftHours=Number(data.get('shiftHours'))
      if(!['automatic','preferred'].includes(durationMode))return 'יש לבחור איך לקבוע את משך השיבוץ.'
      if(durationMode==='preferred'&&(!Number.isInteger(shiftHours*2)||shiftHours<1||shiftHours>8))
        return 'יש להזין משך מועדף בין שעה ל־8 שעות, בקפיצות של חצי שעה.'
      const capped=durationMode==='automatic'&&!allPresent
      const ceilingHours=Number(follows===null?data.get('ceilingHours')??defaultCeilingMinutes/60:defaultCeilingMinutes/60)
      if(capped&&(!Number.isInteger(ceilingHours*2)||ceilingHours<1||ceilingHours>8))
        return 'בשיבוץ אוטומטי חובה להזין תקרה בין שעה ל־8 שעות, בקפיצות של חצי שעה.'
      // An empty field goes back to the default limit. Without the fields the rotation keeps its limits.
      const limited=sleep&&follows!==null&&data.has('stretchHours')&&data.has('offHours')
      const stretch=['stretchHours','offHours'].map(name=>limited&&data.get(name).trim()?Number(data.get(name)):null)
      if(stretch.some(hours=>hours!==null&&(!Number.isInteger(hours*2)||hours<1||hours>24)))
        return 'יש להזין רצף בסבב וזמן חופש בין שעה ל־24 שעות, בקפיצות של חצי שעה.'
      if(!title||title.length>100||!start||!end||start>end||!fromTime||!toTime||!['daily','continuous'].includes(mode)||!Number.isSafeInteger(team))
        return 'יש להזין שם, צוות וטווח תאריכים ושעות תקין.'
      if(context.role!=='owner'&&team!==context.team?.team_id)return 'אפשר להוסיף משימה רק לצוות שלך.'
      const startAt=start+'T'+fromTime,endAt=end+'T'+toTime
      if(mode==='daily'&&fromTime>=toTime)return 'במשימה שחוזרת בכל יום, שעת הסיום צריכה להיות אחרי שעת ההתחלה. למשימה שחוצה חצות, בחרו ״טווח רציף״.'
      if(mode==='continuous'&&startAt>=endAt)return 'תאריך ושעת הסיום צריכים להיות אחרי תאריך ושעת ההתחלה.'
      const windowHours=(Date.parse((mode==='daily'?start+'T'+toTime:endAt)+'Z')-Date.parse(startAt+'Z'))/3600000
      if(allPresent&&(windowHours>8||mode==='continuous'&&start!==end))return 'השתתפות כל הצוות אפשרית בחלון של עד 8 שעות בתוך אותו יום, או בחלון כזה שחוזר מדי יום.'
      if(Date.parse(end)-Date.parse(start)>365*86400000)return 'אפשר לשבץ משימה בטווח של עד 366 ימים.'
      if(follows!==null){
        const others=this.tasks({role:'owner'}).filter(task=>task.id!==editId&&task.team_id===team)
        const before=others.find(task=>task.id===follows)
        if(!before||before.all_present)return 'יש לבחור משימה קודמת מאותו צוות.'
        const taken=others.find(task=>task.follows_task_id===follows)
        if(taken)return `אחרי ״${before.title}״ כבר עוברים אל ״${taken.title}״. אפשר לבחור את המשימה האחרונה בסבב.`
        for(let task=before;task;task=others.find(other=>other.id===task.follows_task_id))
          if(editId!==null&&task.follows_task_id===editId)return 'הסדר שנבחר חוזר לאותה משימה. יש לבחור משימה קודמת אחרת.'
      }
      return reschedule(id,'task',()=>{
        // Existing task rows keep the daily envelope; continuous tasks have exact endpoints in their own table.
        const times=mode==='daily'?[fromTime,toTime]:['00:00','24:00']
        const task=editId===null?db.prepare(`INSERT INTO account_tasks(team_id,title,start_date,end_date,start_time,end_time,created_by)
          SELECT id,?,?,?,?,?,? FROM account_teams WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives)
          RETURNING id`).get(title,start,end,...times,id,team):
          db.prepare(`UPDATE account_tasks SET team_id=?,title=?,start_date=?,end_date=?,start_time=?,end_time=?
            WHERE id=? AND cancelled_at IS NULL AND (?='owner' OR team_id=?)
            AND team_id NOT IN (SELECT team_id FROM account_team_archives)
            AND EXISTS(SELECT 1 FROM account_teams WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives))
            RETURNING id`).get(team,title,start,end,...times,editId,context.role,context.team?.team_id??null,team)
        if(!task)return 'המשימה או הצוות אינם זמינים לעריכה.'
        if(mode==='continuous')db.prepare(`INSERT INTO account_task_intervals VALUES (?,?,?)
          ON CONFLICT(task_id) DO UPDATE SET start_at=excluded.start_at,end_at=excluded.end_at`).run(task.id,startAt,endAt)
        else if(editId!==null)db.prepare('DELETE FROM account_task_intervals WHERE task_id=?').run(task.id)
        if(locked)return
        db.prepare(`INSERT INTO account_task_staffing VALUES (?,?)
          ON CONFLICT(task_id) DO UPDATE SET headcount=excluded.headcount`).run(task.id,headcount)
        if(durationMode==='preferred')db.prepare(`INSERT INTO account_task_coverage(task_id,max_shift_minutes) VALUES (?,?)
          ON CONFLICT(task_id) DO UPDATE SET max_shift_minutes=excluded.max_shift_minutes`).run(task.id,shiftHours*60)
        else if(editId!==null)db.prepare('DELETE FROM account_task_coverage WHERE task_id=?').run(task.id)
        if(capped)db.prepare(`INSERT INTO account_task_ceilings VALUES (?,?)
          ON CONFLICT(task_id) DO UPDATE SET minutes=excluded.minutes`).run(task.id,ceilingHours*60)
        else if(editId!==null)db.prepare('DELETE FROM account_task_ceilings WHERE task_id=?').run(task.id)
        if(standby)db.prepare(`INSERT INTO account_task_standby VALUES (?,?)
          ON CONFLICT(task_id) DO UPDATE SET follows_task_id=excluded.follows_task_id`).run(task.id,follows)
        else if(editId!==null)db.prepare('DELETE FROM account_task_standby WHERE task_id=?').run(task.id)
        if(sleep)db.prepare('INSERT OR IGNORE INTO account_task_sleep VALUES (?)').run(task.id)
        else if(editId!==null)db.prepare('DELETE FROM account_task_sleep WHERE task_id=?').run(task.id)
        if(limited){
          const tasks=this.tasks({role:'owner'})
          let first=tasks.find(item=>item.id===task.id)
          while(first.follows_task_id)first=tasks.find(item=>item.id===first.follows_task_id)
          db.prepare(`INSERT INTO account_task_stretch VALUES (?,?,?)
            ON CONFLICT(task_id) DO UPDATE SET longest_minutes=excluded.longest_minutes,off_minutes=excluded.off_minutes`)
            .run(first.id,...stretch.map(hours=>hours===null?null:hours*60))
        }
        if(allPresent)db.prepare('INSERT OR IGNORE INTO account_task_full_attendance VALUES (?)').run(task.id)
        else if(editId!==null)db.prepare('DELETE FROM account_task_full_attendance WHERE task_id=?').run(task.id)
        if(allPresent)db.prepare('DELETE FROM account_shift_overrides WHERE task_id=?').run(task.id)
        if(allPresent)db.prepare('UPDATE account_task_standby SET follows_task_id=NULL WHERE follows_task_id=?').run(task.id)
      })
    },
    createTask(id,context,data) {
      return this.saveTask(id,context,data)
    },
    editTask(id,context,data) {
      const taskId=Number(data.get('taskId'))
      if(!Number.isSafeInteger(taskId)||taskId<1)return 'יש לבחור משימה לעריכה.'
      return this.saveTask(id,context,data,taskId)
    },
    setTaskStaffing(context,data) {
      const id=Number(data.get('taskId')), staffing=data.get('headcount')?.trim()||''
      const headcount=Number(staffing)
      if(!Number.isSafeInteger(id)||!rights.read(context.accountId).includes('staff'))return 'אין הרשאה לעדכן את המשימה.'
      if(!/^\d+$/.test(staffing)||headcount<1||headcount>20)return 'יש לבחור בין 1 ל־20 עובדים למשמרת.'
      return reschedule(context.accountId,'staffing',()=>{
        const result=db.prepare(`INSERT INTO account_task_staffing(task_id,headcount)
          SELECT id,? FROM account_tasks WHERE id=? AND cancelled_at IS NULL
            AND (?='owner' OR team_id=?) AND team_id NOT IN (SELECT team_id FROM account_team_archives)
            AND julianday(end_date)-julianday(start_date)<=365
          ON CONFLICT(task_id) DO UPDATE SET headcount=excluded.headcount`).run(headcount,id,context.role,context.team?.team_id??null)
        if(!result.changes)return 'יש לבחור משימה פעילה של הצוות שלך, בטווח של עד 366 ימים.'
        addCeilings()
      })
    },
    shiftOverrides(context) {
      return db.prepare(`SELECT o.* FROM account_shift_overrides o JOIN account_tasks t ON t.id=o.task_id
        WHERE t.cancelled_at IS NULL AND (?='owner' OR t.team_id=?)`).all(context.role,context.team?.team_id??null)
        .map(row=>({...row,people:JSON.parse(row.people)}))
    },
    setShiftStaffing(actor,context,data) {
      if(!rights.read(actor).includes('staff'))return 'אין הרשאה לערוך כוח אדם.'
      const taskId=Number(data.get('staff')),starts=Number(data.get('starts')),stops=Number(data.get('stops'))
      const date=parseDateInput(data.get('shiftDate')||data.get('date'))
      if(!date||![taskId,starts,stops].every(Number.isSafeInteger)||taskId<1||stops<=starts)return 'המשבצת אינה זמינה.'
      return atomic(()=>{
        const matches=shift=>shift.task.id===taskId&&shift.start===starts&&shift.stop===stops&&shift.date===date
        const saved=this.savedShifts(context,{from:date,end:date}).find(matches)
        if(!saved)return 'המשבצת השתנתה או אינה זמינה לעריכה. רעננו את הלוח.'
        if(saved.task.all_present)return 'משבצת לכל הצוות נקבעת אוטומטית.'
        const clear=Boolean(data.get('reset'))
        const people=[...new Set(data.getAll('person'))]
        if(saved.locked)return clear?'המשבצת כבר התחילה ולכן השיבוץ שלה נעול.':shifts.correct(actor,context,saved,people)
        const before=limitBreaks(this,{role:'owner'}),earlier=this.savedShifts({role:'owner'})
        const same=row=>row.task_id===taskId&&row.starts===starts&&row.stops===stops
        // Choosing someone by hand replaces an earlier decision to take them off this shift.
        if(!clear)for(const id of people)db.prepare('DELETE FROM shift_refusals WHERE account_id=? AND task_id=? AND starts=? AND stops=?').run(id,taskId,starts,stops)
        const others=this.shiftOverrides({role:'owner'}).filter(row=>!same(row))
        const proposed={task_id:taskId,starts,stops,people}
        const schedule=shifts.plan(clear?others:[...others,proposed],clear?`${taskId}:${starts}:${stops}`:null)
        const planned=schedule.find(matches)
        if(!planned)throw new Unconfirmed('המשבצת השתנתה או אינה זמינה לעריכה. רעננו את הלוח.')
        const {clashes}=restRules(this.tasks({role:'owner'}).filter(task=>task.team_id===saved.task.team_id))
        // A choice made for hours that no longer exist does not hold anyone.
        const current=new Set(schedule.map(shift=>`${shift.task.id}:${shift.start}:${shift.stop}`))
        const chosenFor=id=>{
          const diary=new Diary()
          for(const row of others.filter(row=>row.people.includes(id)&&current.has(`${row.task_id}:${row.starts}:${row.stops}`)))
            diary.add({task:{id:row.task_id},start:row.starts,stop:row.stops})
          return diary
        }
        if(!clear&&(planned.pinned.length!==people.length||people.some(id=>clashes(chosenFor(id),{task:{id:taskId},start:starts,stop:stops}))))
          throw new Unconfirmed('אחד העובדים אינו זמין, קיימת חפיפה או מנוחה לא מספקת, או שנבחרו יותר עובדים מהנדרש.')
        if(clear)db.prepare('DELETE FROM account_shift_overrides WHERE task_id=? AND starts=? AND stops=?').run(taskId,starts,stops)
        else db.prepare(`INSERT INTO account_shift_overrides VALUES (?,?,?,?)
          ON CONFLICT(task_id,starts,stops) DO UPDATE SET people=excluded.people`).run(taskId,starts,stops,JSON.stringify(people))
        shifts.sync(actor,'staffing',schedule)
        // What the choice does to others is shown before it is saved.
        const breaks=newsSince(before),after=this.savedShifts({role:'owner'}),gaps=newGaps(earlier.filter(shift=>!matches(shift)),after.filter(shift=>!matches(shift)))
        if(!breaks.length&&!gaps.length)return
        const names=shift=>shift.people.map(({id})=>id).sort().join(),had=new Map(earlier.map(shift=>[slotKey(shift),names(shift)]))
        const moved=after.filter(shift=>!matches(shift)&&!shift.locked&&had.get(slotKey(shift))!==names(shift))
        const token=createHash('sha256').update(JSON.stringify([breaks.map(breakText),gaps,moved.map(shift=>[slotKey(shift),names(shift)])])).digest('hex').slice(0,16)
        if((data.get('confirmed')||data.get('reset'))===token)return
        const list=(items,text)=>items.slice(0,3).map(text).join('; ')+(items.length>3?`; ועוד ${items.length-3}`:'')
        const text=[breaks.length&&`חריגה חדשה: ${list(breaks,breakText)}.`,
          gaps.length&&`מקום ריק חדש: ${list(gaps,gap=>`${gap.title}, ${readableStamp(new Date(gap.starts).toISOString().slice(0,16))}`)}.`,
          moved.length&&(moved.length===1?'משמרת אחת נוספת תשתנה.':`${moved.length} משמרות נוספות ישתנו.`)].filter(Boolean).join(' ')
        const stop=new Unconfirmed(text)
        stop.effect={warning:{text,token,people,reset:clear}}
        throw stop
      })
    },
    mayReplan:(actor,context,team)=>rights.read(actor).includes('staff')&&(context.role==='owner'||context.team?.team_id===team)&&Boolean(activeTeam.get(team)),
    // Plans the upcoming shifts of a team again. Started shifts and manual choices stay as they are.
    // Returns an error text, or the number of shifts that changed.
    replan(actor,context,data) {
      const team=Number(data.get('team'))
      if(!this.mayReplan(actor,context,team))return 'אין הרשאה לתכנן מחדש את המשמרות של הצוות הזה.'
      return atomic(()=>{
        const planned=shifts.replanned(team),changed=shifts.compare(planned).length
        shifts.sync(actor,'replan',planned)
        return changed
      })
    },
    // Ways out of one exception in the workload, for whoever may change the shifts of that team.
    solutions(actor,context,exception) {
      return context.rights.includes('staff')?solveException(this,{id:actor},context,exception):null
    },
    // Makes the changes of one solution, exactly as they were shown.
    applySolution(actor,context,data) {
      if(!rights.read(actor).includes('staff'))return 'אין הרשאה לערוך כוח אדם.'
      return atomic(()=>{
        const option=this.solutions(actor,context,{kind:data.get('kind'),personId:data.get('person'),start:Number(data.get('start'))||0})
          ?.options.find(option=>option.token===data.get('token'))
        if(!option)throw outOfDate()
        movePeople(actor,option.opens?'refusal':'staffing',option.moves)
      })
    },
    // The approval of each of these passed limits. "breaks" holds all of a person's, because one approval covers only one.
    approvalsFor(breaks) {
      const rows=[...new Map(breaks.map(({person})=>[person.id,person])).values()].flatMap(person=>
        approvals.all(person.id).map(row=>({...row,person,start:row.starts,stop:row.stops})))
      return sameBreaks(breaks,rows)
    },
    // The schedule stays as it was planned, and the commander is not asked about this again.
    approveException(actor,context,data) {
      if(!rights.read(actor).includes('staff'))return 'אין הרשאה להחליט על חריגה.'
      return atomic(()=>{
        const personId=data.get('person'),breaks=limitBreaks(this,context),item=breaks.find(item=>item.kind===data.get('kind')&&item.person.id===personId&&
          item.start===Number(data.get('start'))&&item.length===Number(data.get('length')))
        if(!item)throw outOfDate()
        const known=()=>this.approvalsFor(breaks).get(item)
        // An older approval of the same hours must not take the place of the one that is undone.
        if(data.get('undo')==='1')for(let row=known();row;row=known())db.prepare('DELETE FROM exception_approvals WHERE id=?').run(row.id)
        else if(!known())db.prepare('INSERT INTO exception_approvals(account_id,kind,starts,stops,length,actor_id) VALUES (?,?,?,?,?,?)').run(personId,item.kind,item.start,item.stop,item.length,actor)
      })
    },
    // People of these teams who were marked as unavailable and are not back yet.
    urgentAbsences(context) {
      return db.prepare(`SELECT u.id,u.account_id,u.leaves_at,u.returns_at,u.created_at,a.first_name,a.last_name,t.name AS team_name,m.team_id
        FROM urgent_absences u JOIN accounts a ON a.id=u.account_id JOIN account_memberships m ON m.account_id=u.account_id JOIN account_teams t ON t.id=m.team_id
        WHERE u.cancelled_at IS NULL AND u.returns_at>? AND (?='owner' OR m.team_id=?) ORDER BY u.leaves_at,u.id`)
        .all(moment(),context.role,context.team?.team_id??null)
    },
    // Someone fell ill or cannot come. It is planned like an approved leave, for a short time and without a request.
    markAway(actor,context,data) {
      if(!rights.read(actor).includes('away'))return 'אין הרשאה לסמן חייל כלא זמין.'
      const id=data.get('person'),person=this.roster(context).find(person=>person.id===id&&person.team_id!==null)
      if(!person||id===actor)return 'יש לבחור אדם מהצוות שלך.'
      const now=moment(),[leaves,returns]=['from','until'].map(name=>stampOf(data.get(name)))
      if(!leaves||!returns)return 'יש להזין מתי אי־הזמינות מתחילה ומתי היא מסתיימת.'
      const from=leaves<now?now:leaves
      if(returns<=from)return 'הסיום צריך להיות אחרי ההתחלה, ואחרי השעה הנוכחית.'
      if(Date.parse(returns+'Z')-Date.parse(from+'Z')>urgentDays*dayMs)return `אפשר לסמן עד ${urgentDays} ימים. להיעדרות ארוכה יותר צריך בקשת יציאה.`
      return reschedule(actor,'leave',()=>{
        const row={account_id:id,leaves_at:from,returns_at:closing(returns)}
        if(this.approvedAbsences(id,{role:'employee'},from.slice(0,10),row.returns_at.slice(0,10)).some(other=>other.leaves_at<row.returns_at&&other.returns_at>from))
          return `${nameOf(id)} כבר בהיעדרות בחלק מהזמן הזה.`
        const blocked=activityDuring(row)
        if(blocked)return blocked
        db.prepare('INSERT INTO urgent_absences(account_id,leaves_at,returns_at,actor_id) VALUES (?,?,?,?)').run(id,from,row.returns_at,actor)
        declineInvites(row)
        const by=nameOf(actor),when=timesOf(from,row.returns_at)
        alert.run(id,person.team_id,`סומנת כלא זמין על ידי ${by} · ${when}`)
        for(const other of new Set([managerFor.get(person.team_id)?.account_id,...ownerIds()]))
          if(other&&other!==actor&&other!==id)alert.run(other,person.team_id,`${nameOf(id)} סומן כלא זמין על ידי ${by} · ${when}`)
      })
    },
    // Ends it now, or takes it back when it has not started. The hours that passed stay on record.
    endAway(actor,context,data) {
      if(!rights.read(actor).includes('away'))return 'אין הרשאה לעדכן את הזמינות.'
      return reschedule(actor,'leave',()=>{
        const row=this.urgentAbsences(context).find(row=>row.id===Number(data.get('absence'))),now=moment()
        if(!row)return 'הסימון כבר הסתיים.'
        if(row.leaves_at<now)db.prepare('UPDATE urgent_absences SET returns_at=? WHERE id=?').run(closing(now),row.id)
        else db.prepare('UPDATE urgent_absences SET cancelled_at=CURRENT_TIMESTAMP WHERE id=?').run(row.id)
        alert.run(row.account_id,row.team_id,`סומנת שוב כזמין על ידי ${nameOf(actor)}`)
      })
    },
    // Hours in which someone was taken off a shift. For planning they are not available then.
    refusals() {
      return db.prepare(`SELECT r.*,trim(a.first_name||' '||a.last_name) AS name FROM shift_refusals r JOIN accounts a ON a.id=r.account_id`).all()
        .map(row=>({...row,refused:true,start_date:new Date(row.starts).toISOString().slice(0,10),end_date:new Date(row.stops-1).toISOString().slice(0,10)}))
    },
    // Places that are open because a commander took someone off, soonest first.
    placesToFill(context,team=null) {
      const now=Date.parse(moment()+'Z'),refused=Map.groupBy(this.refusals().filter(row=>row.starts>now),row=>`${row.task_id}:${row.starts}:${row.stops}`)
      if(!refused.size)return []
      return this.savedShifts(context,{team,from:moment().slice(0,10)}).filter(shift=>shift.missing&&!shift.locked&&refused.has(slotKey(shift)))
        .map(shift=>({shift,names:refused.get(slotKey(shift)).map(row=>row.name)}))
    },
    freeFor(actor,context,shift) {return context.rights.includes('staff')?freeFor(this,{id:actor},context,shift):[]},
    fillPlace(actor,context,data) {
      if(!rights.read(actor).includes('staff'))return 'אין הרשאה לערוך כוח אדם.'
      return atomic(()=>{
        const place=this.placesToFill(context).find(({shift})=>slotKey(shift)===data.get('place'))
        const person=place&&this.freeFor(actor,context,place.shift).find(person=>person.id===data.get('person'))
        if(!person)throw outOfDate()
        movePeople(actor,'staffing',[{shift:place.shift,out:null,in:person}])
      })
    },
    cancelTask(context,data) {
      const id=Number(data.get('taskId'))
      if(!Number.isSafeInteger(id)||!rights.read(context.accountId).includes('deleteTask'))return 'אין הרשאה להסיר את המשימה.'
      return reschedule(context.accountId,'task',()=>{
        const result=db.prepare(`UPDATE account_tasks SET cancelled_at=CURRENT_TIMESTAMP
          WHERE id=? AND cancelled_at IS NULL AND (?='owner' OR team_id=?)`).run(id,context.role,context.team?.team_id??null)
        if(!result.changes)return 'המשימה כבר אינה פעילה או שאינה שייכת לצוות שלך.'
      })
    },
    pendingInvites(id){
      return db.prepare(`SELECT e.*,a.first_name,a.last_name FROM event_replies r JOIN account_events e ON e.id=r.event_id
        JOIN accounts a ON a.id=e.created_by
        WHERE r.account_id=? AND r.status='pending' AND e.cancelled_at IS NULL
        AND (EXISTS(SELECT 1 FROM workspace_owner o WHERE o.account_id=r.account_id)
          OR EXISTS(SELECT 1 FROM account_memberships m WHERE m.account_id=r.account_id AND m.team_id=e.team_id))
        ORDER BY e.start_at`).all(id)
    },
    replyToInvite(id,data){
      const eventId=Number(data.get('eventId')),answer=data.get('answer')
      if(!['accepted','declined'].includes(answer))return 'יש לבחור אישור או דחייה.'
      return reschedule(id,'event',()=>{
        const event=this.pendingInvites(id).find(e=>e.id===eventId)
        if(!event)return 'הזימון כבר נענה או בוטל.'
        if(answer==='accepted'){
          if(event.end_at<=moment())return 'הפעילות כבר הסתיימה.'
          const starts=Date.parse(event.start_at+'Z'),stops=Date.parse(event.end_at+'Z')
          if(this.savedShifts({role:'owner'},{person:id}).some(shift=>shift.locked&&shift.start<stops&&shift.stop>starts))
            return 'כבר התחילה משמרת שלך שחופפת לפעילות. יש לפנות למנהל.'
          const first=event.start_at.slice(0,10)
          const last=new Date(Date.parse(event.end_at+'Z')-1).toISOString().slice(0,10)
          if(this.approvedAbsences(id,{role:'employee'},first,last).some(absence=>absence.starts<stops&&absence.stops>starts))
            return 'לא ניתן לאשר השתתפות בזמן היעדרות מאושרת.'
        }
        if(answer==='accepted'&&db.prepare(`SELECT 1 FROM event_participants p JOIN account_events e ON e.id=p.event_id
          LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
          WHERE p.account_id=? AND e.id<>? AND e.cancelled_at IS NULL AND e.start_at<? AND e.end_at>?
            AND COALESCE(r.status,'accepted')='accepted'`).get(id,eventId,event.end_at,event.start_at))
          return 'כבר אישרת פעילות אחרת בשעות האלה.'
        db.prepare("UPDATE event_replies SET status=?,answered_at=CURRENT_TIMESTAMP WHERE event_id=? AND account_id=? AND status='pending'").run(answer,eventId,id)
        db.prepare('UPDATE event_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND event_id=?').run(id,eventId)
        const person=db.prepare('SELECT first_name,last_name FROM accounts WHERE id=?').get(id)
        const result=answer==='accepted'?'אישור השתתפות':'דחיית זימון'
        alert.run(event.created_by,event.team_id,result+' · '+person.first_name+' '+person.last_name+' · '+event.title)
      })
    },
    // Everyone invited, including people who declined and still need a replacement.
    eventPeople(eventId){
      return db.prepare(`SELECT a.id,a.first_name,a.last_name,r.status FROM event_participants p JOIN accounts a ON a.id=p.account_id
        LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
        WHERE p.event_id=? ORDER BY COALESCE(r.status,'')='declined' DESC,a.first_name,a.last_name`).all(eventId)
    },
    eventResponses(eventId){
      return db.prepare(`SELECT a.first_name,a.last_name,r.status FROM event_replies r
        JOIN accounts a ON a.id=r.account_id WHERE r.event_id=? ORDER BY a.first_name,a.last_name`).all(eventId)
    },
    // With a person, only that person's activities are returned, in every team.
    eventAssignments(context,start,end,person=null){
      return db.prepare(`SELECT a.id,a.first_name,a.last_name,m.role,e.id AS event_id,e.title,e.team_id,t.name AS team_name,e.start_at,e.end_at
        FROM event_participants p JOIN account_events e ON e.id=p.event_id
        JOIN accounts a ON a.id=p.account_id JOIN account_teams t ON t.id=e.team_id
        LEFT JOIN account_memberships m ON m.account_id=a.id AND m.team_id=e.team_id
        LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
        WHERE e.cancelled_at IS NULL AND e.team_id NOT IN (SELECT team_id FROM account_team_archives)
          AND substr(e.start_at,1,10)<=? AND e.end_at>?
          AND CASE WHEN ? IS NULL THEN ?='owner' OR e.team_id=? ELSE p.account_id=? END
          AND COALESCE(r.status,'accepted')='accepted'
        ORDER BY e.start_at,a.first_name,a.last_name`).all(end,start+'T00:00',person,context.role,context.team?.team_id??null,person)
    },
    // A confirmed activity stays on the person's own calendar after a promotion or a transfer.
    personalEvents(context,start,end) {
      const team=context.team?.team_id??null,id=context.accountId
      return db.prepare(`SELECT e.*,t.name AS team_name,r.status AS my_reply FROM account_events e
        JOIN account_teams t ON t.id=e.team_id
        LEFT JOIN event_participants p ON p.event_id=e.id AND p.account_id=?
        LEFT JOIN event_replies r ON r.event_id=e.id AND r.account_id=p.account_id
        WHERE e.cancelled_at IS NULL AND e.team_id NOT IN (SELECT team_id FROM account_team_archives)
          AND substr(e.start_at,1,10)<=? AND e.end_at>? AND CASE WHEN p.account_id IS NULL
            THEN ?='employee' AND e.team_id=? AND NOT EXISTS(SELECT 1 FROM event_participants o WHERE o.event_id=e.id)
            ELSE COALESCE(r.status,'accepted')='accepted' OR r.status='pending' AND (?='owner' OR e.team_id=?) END
        ORDER BY e.start_at,e.id`).all(id,end,start+'T00:00',context.role,team,context.role,team)
    },
    events(context,start='0001-01-01',end='9999-12-31') {
      return db.prepare(`SELECT e.*,t.name AS team_name,
        (SELECT status FROM event_replies WHERE event_id=e.id AND account_id=?) AS my_reply,
        (SELECT needed FROM event_requirements WHERE event_id=e.id) AS needed,
        CASE WHEN ?<>'employee' THEN (SELECT group_concat(a.first_name||' '||a.last_name, ', ') FROM event_requirements r,json_each(r.mandatory) j JOIN accounts a ON a.id=j.value WHERE r.event_id=e.id) END AS required_names,
        CASE WHEN ?<>'employee' THEN (SELECT group_concat(a.first_name||' '||a.last_name, ', ')
          FROM event_participants p JOIN accounts a ON a.id=p.account_id
          LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
          WHERE p.event_id=e.id AND COALESCE(r.status,'accepted')='accepted') END AS participants
        FROM account_events e JOIN account_teams t ON t.id=e.team_id
        WHERE e.cancelled_at IS NULL AND e.team_id NOT IN (SELECT team_id FROM account_team_archives)
          AND substr(e.start_at,1,10)<=? AND e.end_at>? AND (?='owner' OR e.team_id=?)
          AND (?<>'employee' OR NOT EXISTS (SELECT 1 FROM event_participants p WHERE p.event_id=e.id)
            OR EXISTS (SELECT 1 FROM event_participants p WHERE p.event_id=e.id AND p.account_id=?))
          AND (?<>'employee' OR COALESCE(my_reply,'')<>'declined')
        ORDER BY e.start_at,e.id`).all(context.accountId??null,context.role,context.role,end,start+'T00:00',context.role,context.team?.team_id??null,context.role,context.accountId??null,context.role)
    },
    staffingQueue(context){
      if(!context.rights?.includes('fillEvent'))return []
      return db.prepare("SELECT s.*,t.name AS team_name FROM staffing_requests s JOIN account_teams t ON t.id=s.team_id WHERE closed_at IS NULL AND (?='owner' OR s.team_id=?) ORDER BY start_at").all(context.role,context.team?.team_id??null)
    },
    dismissStaffing(actor,data){
      if(!isOwner(actor))return 'רק המנהל הראשי יכול לבטל בקשה.'
      if(!db.prepare('UPDATE staffing_requests SET closed_at=CURRENT_TIMESTAMP WHERE id=? AND closed_at IS NULL').run(Number(data.get('draft'))).changes)return 'הבקשה כבר נסגרה.'
    },
    createEvent(id,context,data) {
      if(!rights.read(id).includes(data.get('draft')?'fillEvent':'createEvent'))return 'אין הרשאה להוסיף פעילות.'
      const title=data.get('title')?.trim(),team=Number(data.get('team'))
      const start=parseDateInput(data.get('start')),end=parseDateInput(data.get('end')),from=parseTimeInput(data.get('fromTime')),to=parseTimeInput(data.get('toTime'))
      if(!title||title.length>100||!start||!end||!from||!to||!Number.isSafeInteger(team))return 'יש להזין שם, צוות ותאריכים ושעות תקינים.'
      const startAt=start+'T'+from,endAt=end+'T'+to
      if(startAt>=endAt)return 'שעת הסיום צריכה להיות אחרי שעת ההתחלה.'
      if(start<today()||endAt<=moment())return 'אי אפשר להוסיף פעילות שכבר עברה.'
      if(context.role==='manager'&&team!==context.team?.team_id)return 'אפשר להוסיף פעילות רק לצוות שלך.'
      return withPreview(propose=>reschedule(id,'event',()=>{
        const current=this.context(id)
        if(current.role!=='owner'&&current.team?.team_id!==team)return 'אין הרשאה לצוות הזה.'
        const draft=data.get('draft')
        const needed=Number(data.get('needed'))
        if((draft||data.has('needed')||data.get('send'))&&(!Number.isSafeInteger(needed)||needed<1))return 'יש להזין מספר משתתפים חיובי.'
        if(draft){
          const pending=this.staffingQueue(current).find(s=>String(s.id)===draft)
          if(!pending||pending.team_id!==team||pending.needed!==needed||pending.title!==title||pending.start_at!==startAt||pending.end_at!==endAt)
            return 'הבקשה נסגרה או שפרטיה השתנו. יש לפתוח אותה מחדש.'
        }
        if(data.get('send')){
          if(draft||current.role!=='owner'||!managerFor.get(team))return 'יש לבחור צוות עם מנהל כדי להעביר אליו את השיבוץ.'
          const manager=managerFor.get(team).account_id
          if(manager===id)return 'הצוות הזה בניהולך. אפשר לבחור את המשתתפים ולשמור את הפעילות ישירות.'
          if(!rights.read(manager).includes('fillEvent'))return 'יש להעניק למנהל הרשאה לשיבוץ פעילות שהתקבלה.'
          alert.run(manager,team,'משימה חדשה לשיבוץ · '+title+' · '+readableStamp(startAt)+' · נדרשים '+needed)
          db.prepare('INSERT INTO staffing_requests(team_id,title,start_at,end_at,needed,created_by) VALUES (?,?,?,?,?,?)').run(team,title,startAt,endAt,needed,id)
          return
        }
        const mode=data.get('audience')||'all'
        const available=new Set(db.prepare("SELECT account_id FROM account_memberships WHERE team_id=? AND role='employee'").all(team).map(row=>row.account_id))
        const chosen=mode==='all'?[...available]:[...new Set(data.getAll('participant'))]
        const requestReplies=current.role!=='owner'&&!draft
        const invitedOwners=requestReplies?[...new Set(data.getAll('inviteOwner'))]:[]
        if(invitedOwners.some(key=>!isOwner(key)))return 'המנהל הראשי שנבחר השתנה. יש לרענן את הדף.'
        if(!['all','selected'].includes(mode)||(!chosen.length&&!invitedOwners.length)||chosen.some(key=>!available.has(key)))
          return 'יש לבחור לפחות משתתף אחד מהצוות שנבחר.'
        chosen.push(...invitedOwners)
        const mandatory=[...new Set(data.getAll('mandatory'))]
        if(mandatory.some(key=>!chosen.includes(key)))return 'כל משתתפי החובה צריכים להיות משובצים.'
        if(needed&&chosen.length!==needed)return 'מספר המשתתפים שנבחרו צריך להתאים לכמות הנדרשת.'
        const ranked=rankStaff(db,this,id,data)
        if(!ranked)return 'טווח הפעילות אינו תקין.'
        const blocked=ranked.find(p=>chosen.includes(p.id)&&p.reason&&!p.movable)
        if(blocked)return 'לא ניתן לשבץ את '+nameOf(blocked.id)+' עקב '+blocked.reason+'. יש לרענן את ההמלצות.'
        const inserted=db.prepare(`INSERT INTO account_events(team_id,title,start_at,end_at,created_by)
        SELECT id,?,?,?,? FROM account_teams WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives) RETURNING *`).get(title,startAt,endAt,id,team)
        if(!inserted)return 'הצוות שנבחר לא קיים.'
        const invite=db.prepare('INSERT INTO event_participants VALUES (?,?)')
        const ask=db.prepare('INSERT INTO event_replies(event_id,account_id) VALUES (?,?)')
        for(const key of chosen){
          invite.run(inserted.id,key)
          if(requestReplies)ask.run(inserted.id,key)
        }
        db.prepare('INSERT INTO event_requirements VALUES (?,?,?)').run(inserted.id,chosen.length,JSON.stringify(mandatory))
        const movable=ranked.filter(p=>chosen.includes(p.id)&&p.movable).map(p=>p.id)
        propose(inserted,movable,requestReplies,data)
        if(draft)db.prepare('UPDATE staffing_requests SET closed_at=CURRENT_TIMESTAMP WHERE id=?').run(Number(draft))
        announce(inserted)
      }))
    },
    // Puts someone else in an activity that has not started. The other participants keep their places and replies.
    replaceParticipant(id,data) {
      const eventId=Number(data.get('eventId')),out=data.get('out'),into=data.get('in')
      return withPreview(propose=>reschedule(id,'event',()=>{
        const current=this.context(id)
        const event=db.prepare(`SELECT * FROM account_events WHERE id=? AND cancelled_at IS NULL
          AND team_id NOT IN (SELECT team_id FROM account_team_archives)`).get(eventId)
        if(!event||!current.rights.some(key=>key==='createEvent'||key==='fillEvent')||current.role!=='owner'&&current.team?.team_id!==event.team_id)
          return 'אין הרשאה להחליף משתתפים בפעילות הזאת.'
        if(event.start_at<=moment())return 'הפעילות כבר התחילה, ולכן המשתתפים שלה נעולים.'
        const people=db.prepare('SELECT p.account_id,r.status FROM event_participants p LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id WHERE p.event_id=?').all(eventId)
        const leaving=people.find(person=>person.account_id===out)
        if(!leaving||people.some(person=>person.account_id===into))return 'רשימת המשתתפים השתנתה. יש לרענן את הדף.'
        const chosen=rankStaff(db,this,id,new URLSearchParams({team:event.team_id,start:event.start_at.slice(0,10),end:event.end_at.slice(0,10),
          fromTime:event.start_at.slice(11),toTime:event.end_at.slice(11)}))?.find(person=>person.id===into)
        if(!chosen)return 'יש לבחור מחליף מתוך הצוות.'
        if(chosen.reason&&!chosen.movable)return 'לא ניתן לשבץ את '+nameOf(into)+' עקב '+chosen.reason+'.'
        for(const table of ['event_replies','event_participants'])db.prepare(`DELETE FROM ${table} WHERE event_id=? AND account_id=?`).run(eventId,out)
        db.prepare('INSERT INTO event_participants VALUES (?,?)').run(eventId,into)
        const ask=leaving.status!==null&&current.role!=='owner'
        if(ask)db.prepare('INSERT INTO event_replies(event_id,account_id) VALUES (?,?)').run(eventId,into)
        const {mandatory}=db.prepare('SELECT mandatory FROM event_requirements WHERE event_id=?').get(eventId)||{}
        if(mandatory)db.prepare('UPDATE event_requirements SET mandatory=? WHERE event_id=?').run(JSON.stringify(JSON.parse(mandatory).filter(key=>key!==out)),eventId)
        propose(event,chosen.movable?[into]:[],ask,data)
        const when=event.title+' · '+timesOf(event.start_at,event.end_at)
        db.prepare('UPDATE event_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND event_id=? AND read_at IS NULL').run(out,eventId)
        if(leaving.status!=='declined')alert.run(out,event.team_id,'הוסרת מהפעילות · '+when)
        db.prepare('INSERT INTO event_notices(account_id,event_id,message) VALUES (?,?,?)').run(into,eventId,'זימון · '+when)
      }))
    },
    cancelEvent(context,data) {
      const id=Number(data.get('eventId'))
      if(!Number.isSafeInteger(id)||!rights.read(context.accountId).includes('cancelEvent'))return 'אין הרשאה להסיר את הפעילות.'
      return reschedule(context.accountId,'event',()=>{
        const event=this.events({...context,role:context.role==='owner'?'owner':'manager'}).find(row=>row.id===id),at=moment()
        if(event?.end_at<=at)return 'הפעילות כבר הסתיימה והשעות שלה נשמרות בעומסים.'
        // The hours already worked stay in the workload, so an activity under way ends now instead of disappearing.
        if(event?.start_at<at){
          db.prepare('UPDATE account_events SET end_at=? WHERE id=?').run(at,id)
          const message='הפעילות הסתיימה מוקדם · '+event.title+' · '+readableStamp(at)
          for(const {account_id} of db.prepare(`SELECT p.account_id FROM event_participants p LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
            WHERE p.event_id=? AND COALESCE(r.status,'accepted')='accepted'`).all(id))db.prepare('INSERT INTO event_notices(account_id,event_id,message) VALUES (?,?,?)').run(account_id,id,message)
          return
        }
        const result=db.prepare(`UPDATE account_events SET cancelled_at=CURRENT_TIMESTAMP
        WHERE id=? AND cancelled_at IS NULL AND (?='owner' OR team_id=?) RETURNING *`).get(id,context.role,context.team?.team_id??null)
        if(!result)return 'הפעילות כבר אינה מוצגת או שאינה שייכת לצוות שלך.'
        announce(result,true)
      })
    },
    unread(id) {
      return db.prepare('SELECT COUNT(*) AS count FROM all_workspace_notices WHERE account_id=? AND read_at IS NULL').get(id).count
    },
    notifications(id) {
      const readable=new Map(this.requests(id,this.context(id)).map(r=>[r.id,r]))
      return db.prepare(`SELECT v.message,v.created_at,v.read_at,v.event_date,(SELECT n.request_id FROM account_notifications n
          WHERE n.id=v.id AND n.account_id=v.account_id AND n.message=v.message AND n.created_at=v.created_at) AS request_id
        FROM all_workspace_notices v WHERE v.account_id=? ORDER BY v.created_at DESC,v.id DESC LIMIT 100`).all(id)
        .map(({request_id,...notice})=>({...notice,request:readable.get(request_id)||null}))
    },
    readNotifications(id) {
      db.prepare('UPDATE shift_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL').run(id)
      db.prepare('UPDATE activity_alerts SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL').run(id)
      db.prepare('UPDATE event_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL').run(id)
      db.prepare('UPDATE account_notifications SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL').run(id)
    },
    history(id) {
      return db.prepare(`SELECT h.action,h.at,COALESCE(x.asked_from,r.start_date||'T00:00') AS asked_from,COALESCE(x.asked_until,r.end_date||'T24:00') AS asked_until,a.first_name,a.last_name,o.account_id IS NOT NULL AS by_owner FROM account_request_history h
        JOIN account_requests r ON r.id=h.request_id LEFT JOIN account_request_times x ON x.request_id=h.request_id
        LEFT JOIN workspace_owner o ON o.account_id=h.actor_id JOIN accounts a ON a.id=h.actor_id WHERE h.request_id=? ORDER BY h.id`).all(id)
    },
    // The people an open request waits for now. It is empty when the team has no manager.
    waitingFor(request) {
      if(request.cancelled||!['review','final'].includes(request.status))return null
      const ids=request.status==='final'?ownerIds():[managerFor.get(request.team_id)?.account_id].filter(Boolean)
      return ids.map(id=>db.prepare('SELECT first_name,last_name FROM accounts WHERE id=?').get(id))
    },
    // A shift that has already begun stays as it is, even when a leave starts in the middle of it.
    startedShiftDuring(request) {
      if(request.cancelled||!['review','final','approved'].includes(request.status))return
      const now=Date.parse(moment()+'Z'),starts=Date.parse(request.leaves_at+'Z'),stops=Date.parse(request.returns_at+'Z')
      if(starts>now+86400000*2||stops<=now)return
      return this.savedShifts({role:'owner'},{person:request.account_id}).find(shift=>shift.locked&&shift.stop>now&&shift.start<stops&&shift.stop>starts)
    },
    // What approving a request would do to the schedule. The token stands for its warnings and is empty when there are none.
    leaveEffect(id,context,request) {
      if(!mayDecide(context,request)||request.returns_at<=moment())return null
      const blocked=activityDuring(request)
      if(blocked)return {blocked}
      const effect=tryApproval([request]),others=besides(request)
      if(effect.blocked)return effect
      // Each request may be fine alone and still not fit together with the others.
      const together=others.length?tryTogether([request,...others]).effect:{gaps:[]}
      return {...effect,others:others.length,names:others.map(r=>nameOf(r.account_id)),together:together.gaps||[],...unknown(together)?{unsure:true}:{}}
    },
    // The same answer, worked out in advance. "updating" marks an answer from before the last change,
    // and "combining" one that still misses what happens together with the other open requests.
    savedEffect(id,context,request) {
      if(!mayDecide(context,request)||request.returns_at<=moment())return null
      const blocked=activityDuring(request)
      if(blocked)return {blocked}
      return answerFor(request)
    },
    // What still has to be worked out: every open request alone, those that leave first before the others,
    // and then the requests of a team for the same time together.
    missingChecks() {
      const open=openLeaves().filter(request=>request.returns_at>moment()&&!activityDuring(request))
      const jobs=new Map([...open.map(request=>[request]),...open.map(request=>[request,...besides(request)])]
        .map(requests=>[checkKey(requests),requests.length===2?requests.map(({id})=>id):requests.map(({id})=>id).sort((a,b)=>a-b)]))
      // An answer for after an approval stays as long as the pair it was worked out with.
      for(const [key,pair] of ahead)if(!jobs.has(pair))ahead.delete(key)
      for(const known of [checks,shifts.prepared])for(const key of known.keys())if(!jobs.has(key)&&!ahead.has(key))known.delete(key)
      for(const id of shown.keys())if(!open.some(request=>request.id===id))shown.delete(id)
      return [...jobs].filter(([key])=>!checks.has(key)).map(([key,ids])=>({key,ids}))
    },
    // The check that the approval of this request still needs. A leave that is under way starts from the minute it is
    // approved, so an earlier plan doesn't fit it.
    ownCheck(id) {
      const request=openLeaves().find(row=>row.id===id),now=moment()
      if(!request||request.returns_at<=now||activityDuring(request))return null
      const key=checkKey([request])
      return !checks.has(key)||request.leaves_at<now?{key,ids:[id]}:null
    },
    // Tries these requests on a copy of the database.
    checkLeaves(ids) {
      const open=new Map(openLeaves().map(row=>[row.id,row])),requests=ids.map(id=>open.get(id))
      if(!requests.every(Boolean))return null
      const key=checkKey(requests)
      if(requests.length>1)return {key,...tryTogether(requests)}
      let plan=null
      const effect=tryApproval(requests,()=>{plan=shifts.latestPlan()})
      return {key,effect,plan}
    },
    keepCheck({key,effect,plan,next}) {
      checks.set(key,{effect})
      if(next){
        checks.set(next.key,{effect:next.effect})
        shifts.prepared.set(next.key,next.plan)
        ahead.set(next.key,key)
      }
      if(plan)shifts.prepared.set(key,plan)
      // Remembers the finished answers, to show them while the next ones are worked out.
      for(const request of openLeaves())answerFor(request)
    },
    submitRequest(id,context,data) {
      if(context.role!=='employee'||!context.team)return 'אפשר להגיש בקשה מחשבון עובד שמשויך לצוות.'
      const start=parseDateInput(data.get('start')),end=parseDateInput(data.get('end')),reason=data.get('reason')?.trim()
      if(!start||!end||start>end||!reason||reason.length>300)return 'יש להזין טווח תאריכים וסיבה עד 300 תווים.'
      const typed=['fromTime','toTime'].map(name=>data.get(name)?.trim()),[fromTime,toTime]=typed.map(parseTimeInput)
      if(typed.some(Boolean)&&!(fromTime&&toTime))return 'יש להזין גם שעת יציאה וגם שעת חזרה.'
      // Without times the request covers whole days, from midnight to midnight.
      const leaves=start+'T'+(fromTime||'00:00'),returns=toTime?closing(end+'T'+toTime):end+'T24:00'
      if(returns<=leaves)return 'החזרה צריכה להיות אחרי היציאה.'
      if(start<today()||returns<=moment())return 'אפשר לבקש יציאה מהיום והלאה. זמן שכבר עבר לא משתנה.'
      return atomic(()=>{
        const added=db.prepare(`
        INSERT INTO account_requests(account_id,team_id,start_date,end_date,reason,status)
        SELECT m.account_id,m.team_id,?,?,?,'review' FROM account_memberships m
        WHERE m.account_id=? AND m.role='employee'
          AND EXISTS (SELECT 1 FROM account_memberships manager WHERE manager.team_id=m.team_id AND manager.role='manager')
          AND NOT EXISTS (SELECT 1 FROM account_requests r LEFT JOIN account_request_times x ON x.request_id=r.id WHERE r.account_id=m.account_id AND r.status IN ('review','final','approved') AND ${leavesAt}<? AND ${returnsAt}>?
            AND NOT EXISTS (SELECT 1 FROM account_request_cancellations c WHERE c.request_id=r.id))
        RETURNING id,team_id
      `).get(start,returns.slice(0,10),reason,id,returns,leaves)
        if(!added)return 'חסר מנהל צוות או שכבר קיימת בקשה חופפת.'
        db.prepare('INSERT INTO account_request_times VALUES (?,?,?,?,?)').run(added.id,leaves,returns,leaves,returns)
        log.run(added.id,id,'submitted')
        notify([managerFor.get(added.team_id)?.account_id],id,added.id,
          `בקשת היעדרות חדשה של ${nameOf(id)} (${leaveOf(leaves,returns)}) ממתינה להחלטה שלך.`)
      })
    },
    decide(id,context,data) {
      const request=Number(data.get('requestId')),action=data.get('decision')
      const current=this.context(id)
      if(current.role!=='owner'&&action!=='forward'&&!current.rights.includes(action))return 'אין הרשאה לפעולה זו.'
      const deputy=current.role==='employee'&&['approve','reject'].includes(action)&&current.rights.includes(action)&&current.team
      const next=deputy?(action==='approve'?'approved':'rejected_initial'):context.role==='manager'&&action==='forward'?'final':['owner','manager'].includes(context.role)&&action==='approve'?'approved':action==='reject'?(context.role==='manager'?'rejected_initial':'rejected'):null
      if(!next||!Number.isSafeInteger(request))return 'יש לבחור פעולה מותרת.'
      const why=action==='reject'&&data.get('rejection')?.trim()||''
      if(why.length>300)return 'סיבת הדחייה יכולה לכלול עד 300 תווים.'
      return atomic(()=>{
        const delegated=context.role==='manager'&&next==='approved'
        if(delegated&&!this.canApprove(id))return 'אין הרשאה לאישור סופי.'
        const pending=this.requests(id,current).find(r=>r.id===request&&mayDecide(current,r))
        if(!pending)return 'הבקשה כבר השתנתה או שאין הרשאה להחליט עליה.'
        const now=moment(),late=next==='approved'&&pending.leaves_at<now
        if(['final','approved'].includes(next)&&pending.returns_at<=now)return 'הזמן של הבקשה כבר עבר. אפשר רק לדחות אותה.'
        // The person was on duty while the request waited, so the time that passed stays as it is.
        const from=late?now:pending.leaves_at
        if(next==='approved'){
          const blocked=activityDuring({...pending,leaves_at:from})
          if(blocked)return blocked
        }
        const updated=db.prepare(`
        UPDATE account_requests SET status=?,start_date=COALESCE(?,start_date) WHERE id=? AND account_id<>?
        AND NOT EXISTS (SELECT 1 FROM account_request_cancellations c WHERE c.request_id=account_requests.id) AND (
          (status='review' AND EXISTS (SELECT 1 FROM account_memberships m WHERE m.account_id=? AND m.team_id=account_requests.team_id AND m.role='manager')) OR
          (status='review' AND team_id=? AND EXISTS (SELECT 1 FROM account_memberships m
            WHERE m.account_id=account_requests.account_id AND m.team_id=account_requests.team_id AND m.role='employee')) OR
          (status='final' AND EXISTS (SELECT 1 FROM workspace_owner WHERE account_id=?))
        ) RETURNING account_id,team_id
      `).get(next,late?from.slice(0,10):null,request,id,['manager','owner'].includes(current.role)?id:null,deputy?.team_id??null,context.role==='owner'?id:null)
        if(!updated)return 'הבקשה כבר השתנתה או שאין הרשאה להחליט עליה.'
        const span={account_id:updated.account_id,leaves_at:from,returns_at:pending.returns_at}
        if(late)saveTimes(request,pending,span)
        log.run(request,id,next)
        if(why)db.prepare('INSERT INTO account_request_rejections VALUES (?,?)').run(request,why)
        const later=why?` סיבה: ${why}`:late?` היא חלה מ־${readableStamp(from)}, כי הזמן שלפני כן כבר עבר.`:''
        const dates=leaveOf(from,pending.returns_at),step=requestSteps(this.history(request)).at(-1).text
        notify([updated.account_id],id,request,`בקשת ההיעדרות שלך (${dates}) ${step}.${later}`)
        notify([deputy&&next==='approved'&&ownerLeads(updated.team_id)?null:managerFor.get(updated.team_id)?.account_id],id,request,
          `בקשת ההיעדרות של ${nameOf(updated.account_id)} (${dates}) ${step}.${later}`)
        if(next==='approved')declineInvites(span)
        if(next==='final')notify(ownerIds(),id,request,`בקשת ההיעדרות של ${nameOf(updated.account_id)} (${pending.team_name}, ${dates}) הומלצה לאישור על ידי ${nameOf(id)} וממתינה לאישור הסופי שלך. סיבת הבקשה: ${pending.reason}.`)
        if(next!=='approved')return
        const compared=compareTeam({...pending,...span})
        shifts.syncLeave(id,request,membership.get(updated.account_id)?.team_id??updated.team_id)
        // The schedule may have changed since the page was opened, so what counts is the plan that is saved now.
        const effect=compared()
        if(effect.token&&data.get('confirmed')!==effect.token){
          shown.set(request,{others:0,names:[],together:[],...shown.get(request),...effect})
          throw new Unconfirmed(`האישור ישפיע על הצוות: ${effectWarnings(effect).join(' ')} כדי לאשר בכל זאת, יש לאשר מתוך האזהרה שבבקשה.`)
        }
        // Nothing is left for the main manager to decide here, so the notice carries every detail.
        if(delegated||deputy)notify(ownerIds(),id,request,
          `בקשת ההיעדרות של ${nameOf(updated.account_id)} (${pending.team_name}, ${dates}) ${step}.${deputy?' האישור ניתן על ידי סגן הצוות.':''}${later} סיבת הבקשה: ${pending.reason}. ${effect.replacements}`)
      })
    },
    // An approved leave that is not over can be cancelled by the commander of the team or by the main manager.
    mayCancel(context,r) {
      return !r.cancelled&&r.status==='approved'&&r.returns_at>moment()&&r.account_id!==context.accountId&&
        ['owner','manager'].includes(context.role)&&rights.read(context.accountId).includes('reject')
    },
    cancelRequest(id,data) {
      const request=Number(data.get('requestId')),why=data.get('why')?.trim()||''
      if(!Number.isSafeInteger(request))return 'בקשה לא תקינה.'
      if(why.length>300)return 'סיבת הביטול יכולה לכלול עד 300 תווים.'
      return atomic(()=>{
        const context=this.context(id),row=this.requests(id,context).find(r=>r.id===request),now=moment()
        const own=row?.account_id===id,refused='הבקשה כבר השתנתה או שאין הרשאה לבטל אותה.'
        if(!row||row.cancelled||!['review','final','approved'].includes(row.status))return refused
        const started=row.status==='approved'&&row.leaves_at<now
        if(started&&row.returns_at<=now)return 'ההיעדרות כבר הסתיימה ונשמרת כפי שהייתה.'
        if(!own&&!this.mayCancel(context,row))return refused
        const who=row.account_id,by=own?'':` על ידי ${nameOf(id)}`,because=!own&&why?` סיבה: ${why}`:''
        const managers=[managerFor.get(membership.get(who)?.team_id??row.team_id)?.account_id,...(row.status!=='review'?ownerIds():[])].filter(other=>other!==who)
        if(started){
          // The time already spent away stays on record. The person is available again from now.
          const returns_at=closing(now)
          db.prepare('UPDATE account_requests SET end_date=? WHERE id=?').run(returns_at.slice(0,10),request)
          saveTimes(request,row,{leaves_at:row.leaves_at,returns_at})
          log.run(request,id,'shortened')
          if(!own)notify([who],id,request,`היציאה שלך הסתיימה${by}, ב־${readableStamp(now)}. מעכשיו אפשר לשבץ אותך.${because}`)
          notify(managers,id,request,own?`${nameOf(who)}: חזרה מוקדמת מהיעדרות, ב־${readableStamp(now)}.`:`${nameOf(who)}: היציאה הסתיימה${by}, ב־${readableStamp(now)}.${because}`)
        }else{
          db.prepare('INSERT INTO account_request_cancellations(request_id) VALUES (?)').run(request)
          log.run(request,id,'cancelled')
          if(!own&&why)db.prepare('INSERT INTO account_request_rejections VALUES (?,?)').run(request,why)
          const dates=leaveOf(row.leaves_at,row.returns_at)
          if(!own)notify([who],id,request,`היציאה שלך (${dates}) בוטלה${by}.${because}`)
          notify(managers,id,request,`${nameOf(who)}: בקשת ההיעדרות (${dates}) בוטלה${by}.${because}`)
        }
        const freed={team_id:membership.get(who)?.team_id??row.team_id,from:Math.max(Date.parse(now+'Z'),Date.parse(row.leaves_at+'Z')),until:Date.parse(row.returns_at+'Z')}
        const moved=row.status==='approved'?shifts.syncReturn(id,request,freed):0
        // For the page that answers.
        data.set('moved',moved)
      })
    }
  }
  const shifts=savedShifts(db,workspace,clock)
  return workspace
}
