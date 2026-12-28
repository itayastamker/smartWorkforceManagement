import { createHash } from 'node:crypto'
import { better, evenness } from './after-leave.mjs'
import { stretchesOf } from './duty-stretch.mjs'
import { checkPlan, PlanMissing, PlanRefused } from './plan-check.mjs'
import { openCost, planShifts, ratePlan, worthMoving } from './shift-optimizer.mjs'
import { absenceSpan, allowsSleep, defaultCeilingMinutes, nightMs, rotationLinks, staffingPool, stretchLimits } from './workspace-calendar.mjs'

// Schedule times are local wall-clock values stored as if they were UTC.
const wallClock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'medium'})
const wallTime=now=>Date.parse(wallClock.format(now).replace(' ','T')+'Z')
// When summer time ends, the clock shows one hour twice. The second time counts as the end of that hour, because a shift
// that has started must not become a coming one again.
export function localNow(now=Date.now()) {
  const local=wallTime(now)
  return wallTime(now-3600000)===local?Math.floor(local/3600000)*3600000+3599999:local
}

const everything={role:'owner'}
const keyOf=row=>`${row.task_id}:${row.starts}:${row.stops}`
const sameList=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id))
const slotOf=(title,row)=>({key:keyOf(row),title,starts:row.starts,stops:row.stops})
const stamp=value=>new Date(value).toISOString()
// Isolate the date and time so the range keeps its order inside Hebrew text.
const slotText=({title,starts,stops})=>{
  const end=stamp(stops).slice(11,16)
  return `${title} \u2066${stamp(starts).slice(0,10).split('-').reverse().join('/')} ${stamp(starts).slice(11,16)}–${end==='00:00'?'24:00':end}\u2069`
}
const slotList=slots=>slots.slice(0,3).map(slotText).join(', ')+(slots.length>3?` ועוד ${slots.length-3}`:'')
const parse=row=>({...row,people:JSON.parse(row.people)})

// The week that is under way a day from now, so from Saturday on the coming week too. People already count on these shifts.
const hour=3600000,dayMs=24*hour
function settledUntil(moment) {
  const midnight=Math.floor(moment/dayMs)*dayMs+dayMs
  return midnight+(7-new Date(midnight).getUTCDay())*dayMs
}

export function savedShifts(db,workspace,clock) {
  const now=()=>localNow(clock())
  const record=db.prepare('INSERT INTO shift_changes(actor_id,action,team_id,task_id,starts,stops,before,after) VALUES (?,?,?,?,?,?,?,?)')
  const log=(actor,action,row,after)=>record.run(actor,action,row.team_id,row.task_id,row.starts,row.stops,
    JSON.stringify(row.people),after?JSON.stringify(after):null)

  const unread=db.prepare('SELECT * FROM shift_notices WHERE account_id=? AND read_at IS NULL')
  const post=db.prepare(`INSERT INTO shift_notices(account_id,message,added,removed,event_date) VALUES (?,?,?,?,?)
    ON CONFLICT(account_id) WHERE read_at IS NULL DO UPDATE SET message=excluded.message,added=excluded.added,
    removed=excluded.removed,event_date=excluded.event_date,created_at=CURRENT_TIMESTAMP`)
  // Each person has one unread notice. It is updated to the net change since they last cleared their notices.
  function announce(changes) {
    for(const [id,change] of changes){
      const open=unread.get(id)
      const before=open?{added:JSON.parse(open.added),removed:JSON.parse(open.removed)}:{added:[],removed:[]}
      const without=(slots,others)=>slots.filter(slot=>!others.some(other=>other.key===slot.key))
      const order=(a,b)=>a.starts-b.starts
      const added=[...without(before.added,change.removed),...without(change.added,before.removed)].sort(order)
      const removed=[...without(before.removed,change.added),...without(change.removed,before.added)].sort(order)
      const parts=[added.length&&'נוספו: '+slotList(added),removed.length&&'הוסרו: '+slotList(removed)].filter(Boolean)
      post.run(id,parts.length?'שינוי במשמרות שלך · '+parts.join(' · '):'המשמרות שלך חזרו לשיבוץ הקודם.',
        JSON.stringify(added),JSON.stringify(removed),added.length?stamp(added[0].starts).slice(0,10):null)
    }
  }
  function changesByPerson(before,after) {
    const result=new Map()
    const collect=(rows,others,kind)=>{
      const people=new Map(others.map(row=>[keyOf(row),row.people]))
      for(const row of rows)for(const id of row.people){
        if(people.get(keyOf(row))?.includes(id))continue
        if(!result.has(id))result.set(id,{added:[],removed:[]})
        result.get(id)[kind].push(slotOf(row.title,row))
      }
    }
    collect(after,before,'added')
    collect(before,after,'removed')
    return result
  }

  // Shifts that have started keep their recorded people. Only later shifts are planned.
  // They keep the people they have now unless a rule, an open place or a real difference in load needs a change.
  // With "fresh", the shifts of that team are planned as if nobody had seen them yet. "again" plans a team around the
  // shifts people know, also when nothing it depends on has changed. "kept" leaves a team exactly as it is saved.
  function plan(overrides=workspace.shiftOverrides(everything),released=null,fresh=null,again=null,kept=null) {
    const inputs=planInputs(overrides,released,fresh)
    if(!inputs)return []
    // A team whose tasks, people, leave, activities and manual choices are the same keeps its saved shifts exactly.
    const digests=digestsOf(inputs),saved=new Map(savedDigests.all().map(row=>[row.team_id,row.digest]))
    const same=new Set([...digests].filter(([team,digest])=>team===kept||team!==fresh&&team!==again&&saved.get(team)===digest).map(([team])=>team))
    const [tasks,people,...rest]=inputs,changed=tasks.filter(task=>!same.has(task.team_id))
    // A team whose tasks changed may get a new plan. For any other change people keep what they know as far as possible.
    const retasked=new Set([...digests].filter(([team,digest])=>saved.has(team)&&saved.get(team).split(':')[0]!==digest.split(':')[0]).map(([team])=>team))
    const settings={...rest.pop(),retasked}
    return [...changed.length?planOnce(changed,people,[...rest,settings]):[],...keptShifts(tasks.filter(task=>same.has(task.team_id)),people)]
      .sort((a,b)=>a.start-b.start||a.task.id-b.task.id)
  }
  // Planning a team again. People keep the schedule they know unless another plan is worth moving them for: first a plan
  // around the shifts they have, then one from the start.
  function replanned(team) {
    const inputs=planInputs(workspace.shiftOverrides(everything)),of=rows=>rows.filter(row=>row.team_id===team)
    if(!inputs)return []
    const tasks=of(inputs[0]),ids=new Set(tasks.map(task=>task.id)),limits=stretchLimits(tasks)
    const locked=inputs[6].filter(row=>ids.has(row.task_id)),recent=inputs[6].filter(row=>row.team_id===team&&row.stops>now()-2*dayMs)
    const passed=shifts=>{
      if(!limits)return 0
      const mine=new Map(),book=(id,item)=>mine.set(id,[...mine.get(id)||[],item])
      for(const row of recent)for(const id of row.people)book(id,{start:row.starts,stop:row.stops})
      for(const shift of shifts)for(const {id} of shift.people)book(id,shift)
      return [...mine.values()].flatMap(items=>stretchesOf(items,limits.least)).filter(({start,stop})=>stop-start>limits.longest).length
    }
    const rate=plan=>{
      const own=plan.filter(shift=>shift.task.team_id===team)
      return ratePlan(own,passed(own),{tasks,people:of(inputs[1]),absences:inputs[2],locked})
    }
    let best=plan(),rating=rate(best)
    for(const make of [()=>plan(undefined,null,null,team),()=>plan(undefined,null,team)]){
      // Nothing could be better enough.
      if(!worthMoving({open:0,passed:0,uneven:0},rating))break
      const other=make(),found=rate(other)
      if(worthMoving(found,rating)){best=other;rating=found}
    }
    return best
  }
  // A plan made in advance for exactly this situation is used as it is. Every plan is still checked before it is saved.
  const prepared=new Map()
  // The last few plans that changes were shown with. A change that waits for a confirmation needs the same plan again.
  let latest=null,made=null,ready=null,recent=[]
  // Runs a change and returns the plans it needed, for "withPlans" on the real database.
  function collectPlans(change) {
    made=[]
    try{change();return made}
    finally{made=null}
  }
  // Runs a change with plans made in advance. If it needs any other plan it stops with PlanMissing.
  function withPlans(plans,change) {
    ready=plans
    recent=[...new Map([...plans,...recent].map(plan=>[plan.key,plan])).values()].slice(0,8)
    try{return change()}
    finally{ready=null}
  }
  function planOnce(tasks,people,rest) {
    const [absences,end,overrides,events,locked,previous,{settled,retasked,fixed}]=rest
    // The moment someone joined is rounded, because the same change on a copy of the database is made some seconds earlier.
    const digests=digestsOf([tasks,people.map(person=>({...person,joined:person.joined&&Math.floor(person.joined/600000)})),absences,end,overrides,events])
    const teams=new Set(tasks.map(task=>task.team_id)),members=new Set(people.filter(person=>teams.has(person.team_id)).map(person=>person.id))
    const mine=rows=>rows.filter(row=>teams.has(row.team_id)||row.people.some(id=>members.has(id)))
      .map(({task_id,starts,stops,people,missing,manual})=>[task_id,starts,stops,people,missing,manual])
    // Only what concerns these teams, so that a change in another team leaves the plan good.
    const own=new Set(tasks.map(task=>String(task.id))),hours=[...fixed].filter(([key])=>own.has(key.split(':')[0]))
    const last=tasks.reduce((latest,task)=>task.end_date>latest?task.end_date:latest,''),until=last<end?last:end
    const key=createHash('sha256').update(JSON.stringify([[...teams].map(team=>[team,digests.get(team),retasked.has(team)]),until,settled,mine(locked),mine(previous),hours])).digest('hex')
    const known=[...ready||[],...made||[],...recent,...prepared.values()].find(plan=>plan.key===key)
    if(known){
      latest=known
      const byTask=new Map(tasks.map(task=>[task.id,task])),byId=new Map(people.map(person=>[person.id,person]))
      return known.shifts.map(shift=>({...shift,task:byTask.get(shift.task),people:shift.people.map(id=>byId.get(id))}))
    }
    if(ready)throw new PlanMissing([...teams])
    const planned=planShifts(tasks,people,...rest)
    latest={key,shifts:planned.map(shift=>({...shift,task:shift.task.id,people:shift.people.map(person=>person.id)}))}
    made?.push(latest)
    return planned
  }
  // The schedule of a team and everything it was planned from. As long as this is the same, so is any plan made from it.
  function stateOf(team) {
    const moment=now(),tasks=workspace.tasks(everything).filter(task=>task.team_id===team)
    return createHash('sha256').update(JSON.stringify([savedDigests.all().find(row=>row.team_id===team)?.digest,settledUntil(moment),
      tasks.map(task=>[task.id,task.title]),workspace.roster(everything).filter(person=>person.team_id===team).map(person=>[person.id,person.first_name,person.last_name]),
      db.prepare('SELECT * FROM saved_shifts WHERE team_id=? ORDER BY starts,task_id').all(team)
        .map(row=>[row.task_id,row.starts,row.stops,row.people,row.missing,row.manual,row.starts<=moment])])).digest('hex')
  }
  const savedDigests=db.prepare('SELECT * FROM team_plan_inputs')
  function digestsOf([tasks,people,absences,,overrides,events]) {
    const digests=new Map()
    for(const team of new Set(tasks.map(task=>task.team_id))){
      const own=tasks.filter(task=>task.team_id===team),ids=new Set(own.map(task=>task.id))
      const members=people.filter(person=>person.team_id===team),mine=new Set(members.map(person=>person.id))
      const pick=(rows,...keys)=>rows.map(row=>keys.map(key=>row[key]??null)).map(row=>JSON.stringify(row)).sort()
      const hash=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')
      digests.set(team,hash(pick(own,'id','start_date','end_date','start_time','end_time','start_at','end_at','headcount','max_shift_minutes','ceiling_minutes',
          'standby','sleep','follows_task_id','all_present','stretch_minutes','off_minutes'))+':'+hash([
        pick(members,'id','role','joined'),
        pick(absences.filter(row=>mine.has(row.account_id)),'account_id','start_date','end_date','starts','stops'),
        pick(overrides.filter(row=>ids.has(row.task_id)),'task_id','starts','stops','people'),
        pick(events.filter(row=>mine.has(row.id)),'id','start_at','end_at')]))
    }
    return digests
  }
  function keptShifts(tasks,people,rows=db.prepare('SELECT * FROM saved_shifts WHERE starts>?').all(now())) {
    const byTask=new Map(tasks.map(task=>[task.id,task])),byId=new Map(people.map(person=>[person.id,person]))
    return rows.map(parse).filter(row=>byTask.has(row.task_id)).map(row=>({
      task:byTask.get(row.task_id),date:row.date,start:row.starts,stop:row.stops,night:nightMs(row.starts,row.stops),required:row.required,
      missing:row.missing,excused:row.excused,pinned:row.manual?row.people.filter(id=>byId.has(id)):false,people:row.people.map(id=>byId.get(id)).filter(Boolean)}))
  }
  function rememberInputs() {
    db.exec('DELETE FROM team_plan_inputs')
    const inputs=planInputs(workspace.shiftOverrides(everything)),save=db.prepare('INSERT INTO team_plan_inputs VALUES (?,?)')
    if(inputs)for(const row of digestsOf(inputs))save.run(...row)
  }
  function planInputs(overrides,released=null,fresh=null) {
    const moment=now()
    const locked=db.prepare('SELECT * FROM saved_shifts WHERE starts<=?').all(moment).map(parse)
    const tasks=workspace.tasks(everything).filter(task=>task.headcount)
    if(!tasks.length)return null
    const first=tasks[0].start_date
    const last=tasks.reduce((end,task)=>task.end_date>end?task.end_date:end,first)
    const joined=new Map(db.prepare('SELECT account_id,max(created_at) AS at FROM account_membership_history GROUP BY account_id')
      .all().map(row=>[row.account_id,localNow(Date.parse(row.at.replace(' ','T')+'Z'))]))
    const previous=db.prepare('SELECT * FROM saved_shifts WHERE starts>?').all(moment).map(parse)
      .filter(row=>keyOf(row)!==released&&row.team_id!==fresh)
    const fixed=fixedHours(tasks,[...overrides.map(keyOf),...released?[released]:[]])
    return [tasks,workspace.roster(everything).map(person=>({...person,joined:joined.get(person.id)})),
      [...workspace.approvedAbsences(null,everything,first,last),...workspace.refusals()],last,overrides,
      workspace.eventAssignments(everything,'0001-01-01',last),locked,previous,{settled:settledUntil(moment),soon:moment+dayMs,fixed}]
  }
  // A manual choice belongs to one shift, so the task keeps its hours on that day whatever else is planned again.
  // Tasks that hand people on to each other keep them together.
  function fixedHours(tasks,chosen) {
    const byId=new Map(tasks.map(task=>[task.id,task])),links=rotationLinks(tasks),hours=new Map(),days=new Set(),keys=new Set(chosen)
    const head=id=>{
      const path=[id]
      while(links.has(path.at(-1))&&!path.includes(links.get(path.at(-1))))path.push(links.get(path.at(-1)))
      return path.at(-1)
    }
    const rows=db.prepare('SELECT task_id,date,starts,stops FROM saved_shifts WHERE starts>? ORDER BY starts').all(now()).filter(row=>byId.has(row.task_id))
    for(const row of rows)if(keys.has(keyOf(row)))days.add(head(row.task_id)+':'+row.date)
    for(const row of rows){
      const first=byId.get(head(row.task_id)),key=row.task_id+':'+row.date
      // Hours that the commander set for the task come before the ones that were saved.
      if(first.max_shift_minutes||!days.has(first.id+':'+row.date))continue
      if(!hours.has(key))hours.set(key,[])
      hours.get(key).push([row.starts,row.stops])
    }
    const tooLong=[...hours].filter(([key,slots])=>slots.some(([start,stop])=>stop-start>(byId.get(head(Number(key.split(':')[0]))).ceiling_minutes||defaultCeilingMinutes)*60000))
    for(const [key] of tooLong)hours.delete(key)
    return hours
  }

  // Open places in shifts that have not started, by team.
  const openPlaces=()=>db.prepare(`SELECT s.team_id,t.name AS team_name,sum(s.missing) AS missing FROM saved_shifts s
    JOIN account_teams t ON t.id=s.team_id WHERE s.starts>? AND s.missing>0 GROUP BY s.team_id ORDER BY s.team_id`).all(now())

  // Explains a team's first open place and tries the changes that could close the open places. Nothing is saved.
  // Two weeks from the first one are enough to see the effect, also when a task lasts a year.
  function explainGaps(team) {
    const gap=db.prepare('SELECT * FROM saved_shifts WHERE starts>? AND missing>0 AND team_id=? ORDER BY starts,task_id').all(now(),team).map(parse)[0]
    if(!gap)return null
    const [allTasks,allPeople,absences,last,overrides,events,locked,,{fixed}]=planInputs(workspace.shiftOverrides(everything))
    const horizon=new Date(gap.starts+13*86400000).toISOString().slice(0,10),end=last<horizon?last:horizon
    const tasks=allTasks.filter(task=>task.team_id===team&&task.start_date<=end)
    const people=allPeople.filter(person=>person.team_id===team)
    const attempt=(changed,extra=0)=>{
      const added=Array.from({length:extra},(_,i)=>({id:`+${i}`,first_name:'',last_name:'',role:'employee',team_id:team}))
      const shifts=planShifts(changed,[...people,...added],absences,end,overrides,events,locked,[],{quick:true,fixed})
      return {cost:openCost(shifts),places:shifts.reduce((sum,shift)=>sum+shift.missing,0)}
    }
    const current=attempt(tasks)
    const options=[]
    for(let extra=1;extra<=6;extra++){
      const result=attempt(tasks,extra)
      if(result.cost&&extra<6)continue
      if(result.cost<current.cost)options.push({kind:'people',extra,places:result.places})
      break
    }
    // Only the manager knows if people can really sleep on standby.
    const awake=tasks.filter(task=>task.standby&&!task.sleep)
    if(awake.length){
      const result=attempt(tasks.map(task=>awake.includes(task)?{...task,sleep:1}:task))
      if(result.cost<current.cost-1e-6)options.push({kind:'sleep',tasks:awake.map(({id,title})=>({id,title})),places:result.places})
    }
    // Longer shifts leave fewer rest breaks to cover. The manager decides if they are acceptable.
    const links=rotationLinks(tasks)
    const lengthOf=task=>task.max_shift_minutes||task.ceiling_minutes||defaultCeilingMinutes
    const extended=(task,minutes)=>task.max_shift_minutes?{...task,max_shift_minutes:minutes}:{...task,ceiling_minutes:minutes}
    const flexible=tasks.filter(task=>!task.all_present&&!links.has(task.id)&&lengthOf(task)<480)
    const groups=flexible.map(task=>[task])
    if(flexible.length>1)groups.push(flexible)
    for(const group of groups){
      // Changing several tasks is worth offering only when changing one is not enough.
      if(group.length>1&&options.some(option=>option.kind==='length'&&!option.places))break
      for(const minutes of [360,480]){
        if(!group.some(task=>lengthOf(task)<minutes))continue
        const ids=new Set(group.map(task=>task.id))
        const result=attempt(tasks.map(task=>ids.has(task.id)&&lengthOf(task)<minutes?extended(task,minutes):task))
        if(result.cost<current.cost-1e-6)options.push({kind:'length',tasks:group.map(({id,title})=>({id,title})),hours:minutes/60,places:result.places})
        if(!result.cost)break
      }
    }
    const {places}=db.prepare('SELECT sum(missing) AS places FROM saved_shifts WHERE starts>? AND team_id=? AND date<=?').get(now(),team,end)
    options.sort((a,b)=>Boolean(a.places)-Boolean(b.places)||a.places-b.places)

    // What each person is doing around the first open place.
    const rest=8*3600000,why={busy:0,resting:0,timeOff:0,absent:0,activity:0}
    const near=db.prepare('SELECT * FROM saved_shifts WHERE starts<? AND stops>?').all(gap.stops+rest,gap.starts-rest).map(parse)
    const limits=stretchLimits(tasks),around=db.prepare('SELECT * FROM saved_shifts WHERE starts<? AND stops>?').all(gap.stops+2*dayMs,gap.starts-2*dayMs).map(parse)
    const pool=staffingPool(people),sleeping=new Set(tasks.filter(allowsSleep).map(task=>task.id))
    for(const {id} of pool){
      const own=near.filter(row=>row.people.includes(id))
      const activity=events.some(event=>event.id===id&&Date.parse(event.start_at+'Z')<gap.stops+rest&&Date.parse(event.end_at+'Z')>gap.starts-rest)
      if(absences.some(row=>row.refused&&row.account_id===id&&row.starts<gap.stops&&row.stops>gap.starts))why.timeOff++
      else if(absences.some(row=>row.account_id===id&&absenceSpan(row).starts<gap.stops&&absenceSpan(row).stops>gap.starts))why.absent++
      else if(own.some(row=>row.starts<gap.stops&&row.stops>gap.starts))why.busy++
      else if(activity)why.activity++
      else if(!sleeping.has(gap.task_id)&&own.some(row=>!sleeping.has(row.task_id)))why.resting++
      else if(limits&&stretchesOf([...around.filter(row=>row.people.includes(id)).map(row=>({start:row.starts,stop:row.stops})),{start:gap.starts,stop:gap.stops}],limits.least)
        .some(({start,stop})=>stop-start>limits.longest))why.timeOff++
    }
    return {gap,team:pool.length,why,until:end,places,options:options.filter(option=>option.places<places).slice(0,4)}
  }

  // Every plan passes a separate check before it is saved.
  function problemsIn(planned) {
    const moment=now(),started=db.prepare('SELECT * FROM saved_shifts WHERE starts<=?').all(moment).map(parse)
    return checkPlan({planned,started,tasks:workspace.tasks(everything),people:workspace.roster(everything),
      absences:workspace.approvedAbsences(null,everything,'0001-01-01','9999-12-31'),
      activities:workspace.eventAssignments(everything,'0001-01-01','9999-12-31')})
  }
  const outdated=()=>problemsIn(list(everything).filter(shift=>!shift.locked)).length>0
  // A plan that fails is made again around the shifts people know, and then once more from the start. If that fails too
  // nothing is saved, and the change is undone.
  function checked(planned) {
    let good=planned,problems=problemsIn(good)
    for(const make of [team=>plan(undefined,null,null,team),team=>plan(undefined,null,team)]){
      if(!problems.length)break
      for(const team of new Set(problems.map(problem=>problem.team)))
        good=[...good.filter(shift=>shift.task.team_id!==team),...make(team).filter(shift=>shift.task.team_id===team)]
      problems=problemsIn(good)
    }
    if(problems.length)throw new PlanRefused(problems)
    return good===planned?planned:good.sort((a,b)=>a.start-b.start||a.task.id-b.task.id)
  }

  const upcoming=team=>db.prepare('SELECT * FROM saved_shifts WHERE team_id=? AND starts>? ORDER BY starts,task_id,stops').all(team,now())
  // Saves the plan of an approved leave, and keeps what the team had before it for as long as the leave can be cancelled.
  function syncLeave(actor,request,team) {
    const before=upcoming(team)
    sync(actor,'leave')
    db.prepare('DELETE FROM leave_plans WHERE request_id IN (SELECT id FROM account_requests WHERE end_date<?)').run(stamp(now()).slice(0,10))
    const digest=savedDigests.all().find(row=>row.team_id===team)?.digest
    if(digest)db.prepare('INSERT OR REPLACE INTO leave_plans VALUES (?,?,?,?,?)').run(request,team,digest,JSON.stringify(before),JSON.stringify(upcoming(team)))
  }
  // The shifts from before the approval, or null when something else changed since and they no longer fit.
  // Call after the leave was taken back and before the new plan is saved.
  function beforeLeave(request) {
    const note=db.prepare('SELECT * FROM leave_plans WHERE request_id=?').get(request)
    if(!note||savedDigests.all().find(row=>row.team_id===note.team_id)?.digest!==note.digest)return null
    const moment=now(),[before,after]=[note.before,note.after].map(rows=>JSON.parse(rows)),ahead=rows=>rows.filter(row=>row.starts>moment)
    const text=rows=>JSON.stringify(rows.map(row=>[row.task_id,row.starts,row.stops,row.people,row.missing,row.manual]))
    if(text(ahead(after))!==text(upcoming(note.team_id)))return null
    // A shift under way must end where it would have ended before, or hours would be left out or covered twice.
    const running=rows=>JSON.stringify(rows.filter(row=>row.starts<=moment&&row.stops>moment).map(keyOf))
    if(running(before)!==running(after))return null
    const tasks=workspace.tasks(everything).filter(task=>task.team_id===note.team_id)
    const planned=[...plan(undefined,null,null,null,note.team_id).filter(shift=>shift.task.team_id!==note.team_id),...keptShifts(tasks,workspace.roster(everything),ahead(before))]
      .sort((a,b)=>a.start-b.start||a.task.id-b.task.id)
    return problemsIn(planned).some(problem=>problem.team===note.team_id)?null:planned
  }
  // The coming schedule after a leave was taken back. It may start from the shifts that people know now, from a plan around
  // them, or from the shifts before the approval if nothing else changed since. Each is also evened out, and the best one
  // for its number of changes is taken.
  function planReturn(team,{from,until},request) {
    const moment=now(),inputs=planInputs(workspace.shiftOverrides(everything))
    if(!inputs)return []
    const ownOf=plan=>plan.filter(shift=>shift.task.team_id===team),own=plan=>ownOf(plan).map(shift=>({...shift,task:shift.task.id,people:shift.people.map(({id})=>id)}))
    const earlier=beforeLeave(request)
    // It can take a while, so it is made ahead on a copy like any other plan.
    const key=createHash('sha256').update(JSON.stringify(['return',team,until,earlier&&own(earlier),upcoming(team),Math.floor(moment/hour),[...digestsOf(inputs)]])).digest('hex')
    const known=[...ready||[],...made||[],...recent].find(plan=>plan.key===key)
    const tasks=workspace.tasks(everything),people=workspace.roster(everything)
    const others=plan(undefined,null,null,null,team).filter(shift=>shift.task.team_id!==team)
    const whole=shifts=>[...others,...shifts].sort((a,b)=>a.start-b.start||a.task.id-b.task.id)
    if(known){
      const byTask=new Map(tasks.map(task=>[task.id,task])),byId=new Map(people.map(person=>[person.id,person]))
      return whole(known.shifts.map(shift=>({...shift,task:byTask.get(shift.task),people:shift.people.map(id=>byId.get(id))})))
    }
    if(ready)throw new PlanMissing([team])
    const current=keptShifts(tasks.filter(task=>task.team_id===team),people)
    // What people know now is not enough when the whole team is needed, or when a manual choice holds again.
    const around=ownOf(plan()),pins=plan=>JSON.stringify(plan.filter(shift=>shift.pinned).map(shift=>[shift.task.id,shift.start,...shift.pinned].join()).sort())
    const stays=!current.some(shift=>shift.task.all_present)&&pins(current)===pins(around)
    const plans=[...stays?[current]:[],around,...earlier?[ownOf(earlier)]:[]]
    const {rate,evenOut}=evenness({team,moment,from,until,plans,current,
      started:db.prepare('SELECT * FROM saved_shifts WHERE starts<=? AND team_id=?').all(moment,team).map(parse),tasks,people,
      absences:[...workspace.approvedAbsences(null,everything,'0001-01-01','9999-12-31'),...workspace.refusals()],
      activities:workspace.eventAssignments(everything,'0001-01-01','9999-12-31')})
    const rated=[...plans,...plans.flatMap(evenOut)].map(plan=>({plan,rating:rate(plan)}))
    const best=rated.reduce((a,b)=>better(b.rating,a.rating)?b:a).plan
    made?.push({key,shifts:own(best)})
    return whole(best)
  }
  // Saves the schedule after a leave was taken back, and returns how many shifts changed.
  function syncReturn(actor,request,{team_id,from,until}) {
    const planned=planReturn(team_id,{from,until},request),last=db.prepare('SELECT COALESCE(max(id),0) AS id FROM shift_changes').get().id
    sync(actor,'leave',planned)
    db.prepare('DELETE FROM leave_plans WHERE request_id=?').run(request)
    return db.prepare('SELECT count(*) AS n FROM shift_changes WHERE id>?').get(last).n
  }

  // The stretches on duty of everyone in the teams whose rotation limits them, one-off activities included.
  function stretches(context,{team=null,from='0001-01-01',end='9999-12-31',after=null}={}) {
    const begin=Date.parse(from+'T00:00Z'),finish=Date.parse(end+'T00:00Z')+dayMs,result=new Map()
    const tasks=workspace.tasks(everything),rows=db.prepare('SELECT * FROM saved_shifts WHERE stops>? AND starts<?').all(begin-2*dayMs,finish+2*dayMs).map(parse)
    const people=new Map(workspace.roster(context).map(person=>[person.id,person]))
    const activities=workspace.eventAssignments(everything,'0001-01-01','9999-12-31')
    for(const id of new Set(tasks.map(task=>task.team_id))){
      const limits=(team===null||team===id)&&(context.role==='owner'||context.team?.team_id===id)&&stretchLimits(tasks.filter(task=>task.team_id===id))
      if(!limits)continue
      const mine=new Map()
      const book=(person,item)=>{if(people.has(person))mine.set(person,[...mine.get(person)||[],item])}
      for(const row of rows)if(row.team_id===id)for(const person of row.people)book(person,{start:row.starts,stop:row.stops})
      for(const event of activities)if(event.team_id===id)book(event.id,{start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')})
      const members=[],passed=[]
      for(const [person,items] of mine){
        const own=stretchesOf(items,limits.least).filter(({start,stop})=>stop>(after??begin)&&start<finish)
        if(!own.length)continue
        const breaks=own.slice(1).map((next,i)=>next.start-own[i].stop)
        members.push({longest:Math.max(...own.map(({start,stop})=>stop-start)),off:breaks.length?Math.min(...breaks):null})
        for(const {start,stop} of own)if(stop-start>limits.longest)passed.push({person:people.get(person),start,stop})
      }
      if(members.length)result.set(id,{limit:limits.longest,least:limits.least,members,passed:passed.sort((a,b)=>a.start-b.start)})
    }
    return result
  }
  // People over the usual limit from now on, by team. It happens only where a place would otherwise stay open.
  const passedLimits=context=>stretches(context,{from:stamp(now()).slice(0,10),after:now()})

  // Call inside the transaction that changed the schedule.
  function sync(actor,action,proposed=plan(),notify=Boolean(actor)) {
    const moment=now(),planned=checked(proposed)
    const previous=db.prepare('SELECT * FROM saved_shifts WHERE starts>?').all(moment).map(parse)
    db.prepare('DELETE FROM saved_shifts WHERE starts>?').run(moment)
    const save=db.prepare('INSERT INTO saved_shifts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    const current=new Map()
    for(const shift of planned){
      const people=shift.people.map(person=>person.id)
      save.run(shift.task.id,shift.date,shift.start,shift.stop,shift.task.team_id,shift.task.title,
        Number(Boolean(shift.task.all_present)),Number(Boolean(shift.pinned)),shift.required,shift.missing,
        shift.excused,shift.night,JSON.stringify(people))
      current.set(`${shift.task.id}:${shift.start}:${shift.stop}`,people)
    }
    for(const row of previous){
      const after=current.get(keyOf(row))
      if(!after||!sameList(row.people,after))log(actor,action,row,after)
    }
    rememberInputs()
    // The first stored plan of an existing database is not a change anyone made.
    if(notify)announce(changesByPerson(previous,planned.map(shift=>({task_id:shift.task.id,title:shift.task.title,
      starts:shift.start,stops:shift.stop,people:shift.people.map(person=>person.id)}))))
  }

  // With a person, the list holds that person's own shifts in every team, including teams they have left.
  // Upcoming shifts whose people would differ if the schedule were planned now.
  function compare(planned=plan()) {
    const next=new Map(planned.map(shift=>[`${shift.task.id}:${shift.start}:${shift.stop}`,shift]))
    return db.prepare('SELECT * FROM saved_shifts WHERE starts>? ORDER BY starts,task_id').all(now()).map(parse).flatMap(row=>{
      const shift=next.get(keyOf(row)),after=shift?shift.people.map(person=>person.id):[]
      return shift&&sameList(row.people,after)?[]:
        [{task_id:row.task_id,title:row.title,starts:row.starts,stops:row.stops,before:row.people,after,missing:shift?.missing??0}]
    })
  }

  function list(context,{team=null,from='0001-01-01',end='9999-12-31',person=null}={}) {
    const moment=now()
    const people=new Map(db.prepare(`SELECT a.id,a.first_name,a.last_name,m.role FROM accounts a
      LEFT JOIN account_memberships m ON m.account_id=a.id`).all().map(person=>[person.id,person]))
    return db.prepare(`SELECT s.*,t.name AS team_name,w.task_id IS NOT NULL AS standby,z.task_id IS NOT NULL AS sleep FROM saved_shifts s JOIN account_teams t ON t.id=s.team_id
      LEFT JOIN account_task_standby w ON w.task_id=s.task_id
      LEFT JOIN account_task_sleep z ON z.task_id=s.task_id AND w.task_id IS NOT NULL
      WHERE s.date>=? AND s.date<=? AND (? IS NULL OR s.team_id=?) AND CASE WHEN ? IS NULL
        THEN (?='owner' OR s.team_id=?) AND s.team_id NOT IN (SELECT team_id FROM account_team_archives)
        ELSE EXISTS(SELECT 1 FROM json_each(s.people) j WHERE j.value=?) END
      ORDER BY s.starts,s.all_present DESC,s.task_id`)
      .all(from,end,team,team,person,context.role,context.team?.team_id??null,person).map(row=>({
        task:{id:row.task_id,title:row.title,team_id:row.team_id,team_name:row.team_name,all_present:Boolean(row.all_present),standby:Boolean(row.standby),sleep:Boolean(row.sleep)},
        date:row.date,start:row.starts,stop:row.stops,night:nightMs(row.starts,row.stops),required:row.required,missing:row.missing,
        excused:row.excused,manual:Boolean(row.manual),locked:row.starts<=moment,
        people:JSON.parse(row.people).map(id=>({...people.get(id),team_id:row.team_id,team_name:row.team_name}))
      }))
  }

  // A manager may correct who worked a shift that already started. Rest rules no longer apply, overlaps still do.
  function correct(actor,context,shift,people) {
    const members=workspace.roster(context).filter(person=>person.team_id===shift.task.team_id).map(person=>person.id)
    const known=new Set([...members,...shift.people.map(person=>person.id)])
    if(people.length>shift.required||people.some(id=>!known.has(id)))return 'אפשר לבחור עובדים מהצוות, עד הכמות הנדרשת למשבצת.'
    const overlapping=db.prepare('SELECT people FROM saved_shifts WHERE starts<? AND stops>? AND NOT (task_id=? AND starts=? AND stops=?)')
      .all(shift.stop,shift.start,shift.task.id,shift.start,shift.stop).flatMap(row=>JSON.parse(row.people))
    if(people.some(id=>overlapping.includes(id)))return 'אחד העובדים רשום במשבצת אחרת באותו זמן.'
    const before=shift.people.map(person=>person.id)
    if(sameList(before,people))return
    db.prepare('UPDATE saved_shifts SET people=?,missing=?,manual=1 WHERE task_id=? AND starts=? AND stops=?')
      .run(JSON.stringify(people),shift.required-people.length,shift.task.id,shift.start,shift.stop)
    // The recorded people replace any earlier manual choice for this shift.
    db.prepare('DELETE FROM account_shift_overrides WHERE task_id=? AND starts=? AND stops=?').run(shift.task.id,shift.start,shift.stop)
    log(actor,'correction',{team_id:shift.task.team_id,task_id:shift.task.id,starts:shift.start,stops:shift.stop,people:before},people)
    const recorded={task_id:shift.task.id,title:shift.task.title,starts:shift.start,stops:shift.stop}
    announce(changesByPerson([{...recorded,people:before}],[{...recorded,people}]))
    // Who worked before changes the load and the rest that the next shifts are planned from.
    db.prepare('DELETE FROM team_plan_inputs WHERE team_id=?').run(shift.task.team_id)
    sync(actor,'correction')
  }

  function changes(shift) {
    const names=new Map(db.prepare("SELECT id,trim(first_name||' '||last_name) AS name FROM accounts").all().map(row=>[row.id,row.name]))
    return db.prepare('SELECT * FROM shift_changes WHERE task_id=? AND starts=? AND stops=? ORDER BY id DESC LIMIT 20')
      .all(shift.task.id,shift.start,shift.stop).map(row=>({
        action:row.action,at:Date.parse(row.created_at.replace(' ','T')+'Z'),actor:names.get(row.actor_id)||'',
        before:JSON.parse(row.before).map(id=>names.get(id)),after:JSON.parse(row.after||'[]').map(id=>names.get(id))
      }))
  }

  // Who holds a shift because one other person left it, by the last change that brought them in. A change of several
  // people at once does not say who replaced whom, so it is left out.
  function taken(list) {
    if(!list.length)return []
    const bySlot=new Map(list.map(shift=>[`${shift.task.id}:${shift.start}:${shift.stop}`,shift])),found=new Map()
    const names=new Map(db.prepare('SELECT id,first_name,last_name FROM accounts').all().map(person=>[person.id,person]))
    const starts=list.map(shift=>shift.start),first=starts.reduce((a,b)=>Math.min(a,b)),last=starts.reduce((a,b)=>Math.max(a,b))
    for(const row of db.prepare('SELECT * FROM shift_changes WHERE starts>=? AND starts<=? ORDER BY id').all(first,last)){
      const shift=bySlot.get(keyOf(row))
      if(!shift)continue
      const before=JSON.parse(row.before),after=JSON.parse(row.after||'[]')
      const came=after.filter(id=>!before.includes(id)),left=before.filter(id=>!after.includes(id))
      for(const id of came)found.set(keyOf(row)+':'+id,came.length===1&&left.length===1?{shift,from:names.get(left[0])}:null)
    }
    return list.flatMap(shift=>shift.people.flatMap(person=>{
      const change=found.get(`${shift.task.id}:${shift.start}:${shift.stop}:${person.id}`)
      return change?.from?[{person,...change}]:[]
    }))
  }

  // Databases from before shifts were saved have nothing to read until the first plan is stored.
  const needsImport=()=>!db.prepare('SELECT 1 FROM saved_shifts LIMIT 1').get()
  // A database from before this was kept in its present form: its saved plan counts as made from what is there now.
  const inputsKnown=()=>Boolean(db.prepare("SELECT 1 FROM team_plan_inputs WHERE digest LIKE '%:%' LIMIT 1").get())
  return {prepared,collectPlans,withPlans,latestPlan:()=>latest,stateOf,rememberInputs,inputsKnown,outdated,stretches,passedLimits,plan,replanned,openPlaces,explainGaps,sync,syncLeave,syncReturn,compare,list,correct,changes,taken,needsImport}
}
