import { escapeHtml as escape } from './workspace-layout.mjs'
import { parseDateInput } from './date-time-input.mjs'
import { workspacePicker } from './workspace-inputs.mjs'
import { dateSpan, teamTone, timeSpan } from './workspace-ui.mjs'

const millisPerDay=86400000
const dateKey=day=>day.toISOString().slice(0,10)
const plus=(day,offset)=>new Date(+day+offset*millisPerDay)
const sunday=day=>plus(day,-day.getUTCDay())
const asDate=value=>{const iso=parseDateInput(value);return iso?new Date(iso+'T12:00:00Z'):null}
const localDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'})
const today=()=>asDate(localDate.format(new Date()))
const labels=new Intl.DateTimeFormat('he-IL',{dateStyle:'medium',timeZone:'UTC'})
const changeTime=new Intl.DateTimeFormat('he-IL',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jerusalem'})
const changeLabels={task:'שינוי במשימה',staffing:'שיבוץ ידני',correction:'תיקון ידני',leave:'שינוי בהיעדרות',
  ceiling:'תקרת שעות בשיבוץ אוטומטי',roster:'שינוי בצוות',team:'ארכיון צוות',event:'שינוי בפעילות'}
const weekday=new Intl.DateTimeFormat('he-IL',{weekday:'long',timeZone:'UTC'})
const weekdayLetter=new Intl.DateTimeFormat('he-IL',{weekday:'narrow',timeZone:'UTC'})
const monthShort=new Intl.DateTimeFormat('he-IL',{month:'short',timeZone:'UTC'})
const monthTitle=new Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric',timeZone:'UTC'})
const dayTitle=new Intl.DateTimeFormat('he-IL',{dateStyle:'full',timeZone:'UTC'})
const monthCellLimit=5

export function calendarPeriod(params) {
  const mode=['day','month','range'].includes(params?.get('mode'))?params.get('mode'):'week'
  const current=today(),monthValue=params?.get('month')
  const monthAnchor=mode==='month'&&/^\d{4}-\d{2}$/.test(monthValue||'')?asDate(monthValue+'-01'):null
  const anchor=monthAnchor||asDate(params?.get('date')||params?.get('week'))||current
  const first=sunday(anchor)
  if(mode==='day')return {mode,start:anchor,end:anchor,previous:plus(anchor,-1),next:plus(anchor,1),current}
  if(mode==='month'){
    const start=new Date(anchor),end=new Date(anchor),previous=new Date(anchor),next=new Date(anchor)
    start.setUTCDate(1);end.setUTCMonth(anchor.getUTCMonth()+1,0)
    previous.setUTCMonth(anchor.getUTCMonth()-1,1);next.setUTCMonth(anchor.getUTCMonth()+1,1)
    return {mode,start,end,previous,next,current}
  }
  if(mode==='range'){
    const from=asDate(params?.get('from')),to=asDate(params?.get('to'))
    if(from&&to&&to>=from&&to<=plus(from,365))return {mode,start:from,end:to,current}
    return {mode,start:first,end:plus(first,6),current,invalid:Boolean(params?.has('from')||params?.has('to'))}
  }
  return {mode,start:first,end:plus(first,6),previous:plus(first,-7),next:plus(first,7),current}
}

export function taskWindowOnDay(task,date) {
  if(date<task.start_date||date>task.end_date)return null
  if(!task.start_at)return [task.start_time,task.end_time]
  const start=task.start_at.slice(0,10)===date?task.start_at.slice(11):'00:00'
  const end=task.end_at.slice(0,10)===date?task.end_at.slice(11):'24:00'
  return start<end?[start,end]:null
}

export function taskMinutesInPeriod(task,start,end) {
  const from=task.start_date>start?task.start_date:start,to=task.end_date<end?task.end_date:end
  if(from>to)return 0
  if(task.start_at){
    const begins=Math.max(Date.parse(task.start_at+'Z'),Date.parse(start+'T00:00Z'))
    const finishes=Math.min(Date.parse(task.end_at+'Z'),Date.parse(end+'T24:00Z'))
    return Math.max(0,finishes-begins)/60000
  }
  const minute=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
  return (minute(task.end_time)-minute(task.start_time))*((Date.parse(to)-Date.parse(from))/millisPerDay+1)
}

const shiftKey=(task,start,stop)=>`${task}:${start}:${stop}`
export const shiftClock=(value,date)=>new Date(value).toISOString().slice(0,10)===date?new Date(value).toISOString().slice(11,16):'24:00'

// Opens the shift window on top of the calendar view described by params.
export const shiftLink=(shift,params)=>escape('/calendar?'+new URLSearchParams({...params,staff:shift.task.id,starts:shift.start,stops:shift.stop}))+'#shift-editor'

export function staffingPool(people){
  const employeeTeams=new Set(people.filter(person=>person.role==='employee').map(person=>person.team_id))
  return people.filter(person=>person.role==='employee'||person.role==='manager'&&!employeeTeams.has(person.team_id))
}

function nightMs(from,until){
  let total=0
  for(let cursor=from;cursor<until;){
    const dayStart=Math.floor(cursor/millisPerDay)*millisPerDay,dayEnd=dayStart+millisPerDay
    total+=Math.max(0,Math.min(until,dayStart+6*3600000)-cursor)+Math.max(0,Math.min(until,dayEnd)-Math.max(cursor,dayStart+22*3600000))
    cursor=Math.min(until,dayEnd)
  }
  return total
}

// Someone who joined later starts from the average load the team had at that moment, not from zero.
// Work done before joining is replaced by that average, so it is not counted twice.
function startingLoads(candidates,normalPool,worked){
  const sum=(candidate,until)=>(worked.get(candidate.person.id)||[]).reduce((load,item)=>
    item.start>=candidate.joined&&item.start<until?{minutes:load.minutes+item.minutes,night:load.night+item.night,lead:load.lead+item.lead}:load,
    {minutes:candidate.minutes,night:candidate.night,lead:candidate.lead})
  for(const team of candidates.values())for(const candidate of [...team].sort((a,b)=>a.joined<b.joined?-1:a.joined>b.joined?1:0)){
    const peers=team.filter(peer=>normalPool.has(peer.person.id)&&peer.joined<candidate.joined).map(peer=>sum(peer,candidate.joined))
    if(!peers.length)continue
    candidate.minutes=peers.reduce((total,load)=>total+load.minutes,0)/peers.length
    candidate.night=peers.reduce((total,load)=>total+load.night,0)/peers.length
    candidate.lead=peers.reduce((total,load)=>total+load.lead,0)/peers.length
  }
}

// The longest automatic shift of a task that has no ceiling of its own.
export const defaultCeilingMinutes=240

// Standby tasks that take their people straight from another task: task id to the id of the task before it.
export function rotationLinks(tasks){
  const byId=new Map(tasks.filter(task=>task.headcount&&!task.all_present).map(task=>[task.id,task]))
  return new Map([...byId.values()].filter(task=>byId.get(task.follows_task_id)?.team_id===task.team_id)
    .map(task=>[task.id,task.follows_task_id]))
}

// What one person is booked for, kept by day so that long schedules stay quick to search.
export class Diary {
  #days=new Map()
  #items=new Set()
  add(item){
    this.#items.add(item)
    for(let day=Math.floor(item.start/millisPerDay);day<=Math.floor(item.stop/millisPerDay);day++){
      if(!this.#days.has(day))this.#days.set(day,new Set())
      this.#days.get(day).add(item)
    }
  }
  delete(item){
    this.#items.delete(item)
    for(let day=Math.floor(item.start/millisPerDay);day<=Math.floor(item.stop/millisPerDay);day++)this.#days.get(day)?.delete(item)
  }
  // Everything close enough to matter for the rest before and after this shift.
  near(shift,margin=8*3600000){
    const found=new Set()
    for(let day=Math.floor((shift.start-margin)/millisPerDay);day<=Math.floor((shift.stop+margin)/millisPerDay);day++)
      for(const item of this.#days.get(day)||[])found.add(item)
    return found
  }
  [Symbol.iterator](){return this.#items.values()}
}

// The rest rule. No rest is needed when a shift ends exactly as the standby shift that follows it begins.
export function restRules(links){
  const rest=8*3600000
  const straight=(a,b)=>a.stop===b.start&&b.task!==undefined&&links.has(b.task.id)&&links.get(b.task.id)===a.task?.id
  const conflicts=(a,b)=>a.start<b.stop+rest&&b.start<a.stop+rest&&!straight(a,b)&&!straight(b,a)
  // Whether a shift can join what a person already has. Only the nearest items count,
  // so someone who works through a whole rotation is not blocked by its first shift.
  const clashes=(items,shift)=>{
    let before=null,after=null
    for(const item of items){
      if(item.start<shift.stop&&shift.start<item.stop)return true
      if(item.start<shift.start){if(!before||item.stop>before.stop)before=item}
      else if(!after||item.start<after.start)after=item
    }
    return Boolean(before&&conflicts(before,shift)||after&&conflicts(shift,after))
  }
  return {rest,conflicts,clashes}
}

// All tasks of a rotation change shifts at the same moments, set by the first task.
function rotationGrid(first,date){
  const minutes=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
  const [from,to]=first.start_at?['00:00','24:00']:[first.start_time,first.end_time]
  const length=minutes(to)-minutes(from)
  return {anchor:Date.parse(date+'T'+from+'Z'),
    duration:(first.max_shift_minutes||Math.ceil(length/Math.ceil(length/(first.ceiling_minutes||defaultCeilingMinutes))))*60000}
}

export function planCivilianShifts(tasks,people,absences,end,overrides=[],events=[],locked=[],{previous=null,hold=()=>false,improve=null}={}) {
  const shifts=[]
  const hour=3600000
  const candidates=new Map()
  const normalPool=new Set(staffingPool(people).map(person=>person.id))
  for(const person of people.filter(person=>['employee','manager'].includes(person.role))){
    if(!candidates.has(person.team_id))candidates.set(person.team_id,[])
    candidates.get(person.team_id).push({person,joined:person.joined??-Infinity,minutes:0,night:0,lead:0,lastEnd:-Infinity})
  }
  const links=rotationLinks(tasks),taskById=new Map(tasks.map(task=>[task.id,task]))
  const rotating=new Set([...links.keys(),...links.values()])
  // The path from a task back to the first task of its rotation.
  const pathToFirst=id=>{
    const path=[id]
    while(links.has(path.at(-1))&&!path.includes(links.get(path.at(-1))))path.push(links.get(path.at(-1)))
    return path
  }
  const lockedUntil=new Map()
  for(const row of locked)lockedUntil.set(row.task_id,Math.max(row.stops,lockedUntil.get(row.task_id)??-Infinity))
  const unavailable=new Map()
  for(const absence of absences){
    if(!unavailable.has(absence.account_id))unavailable.set(absence.account_id,[])
    unavailable.get(absence.account_id).push(absence)
  }
  const isAbsent=(person,date)=>(unavailable.get(person.id)||[]).some(absence=>absence.start_date<=date&&date<=absence.end_date)
  for(const task of tasks){
    if(!task.headcount)continue
    const last=asDate(task.end_date<end?task.end_date:end)
    for(let day=asDate(task.start_date);day<=last;day=plus(day,1)){
      const date=dateKey(day),window=taskWindowOnDay(task,date)
      if(!window)continue
      const midnight=Date.parse(date+'T00:00Z')
      const begin=Date.parse(date+'T'+window[0]+'Z')
      const finish=Date.parse(date+'T'+window[1]+'Z')
      const concurrent=tasks.filter(other=>other.headcount&&other.team_id===task.team_id).reduce((needed,other)=>{
        const overlap=taskWindowOnDay(other,date)
        return overlap&&overlap[0]<window[1]&&overlap[1]>window[0]?needed+other.headcount:needed
      },0)
      const teamMembers=candidates.get(task.team_id)||[]
      const present=teamMembers.filter(({person})=>!isAbsent(person,date))
      const available=present.filter(({person})=>normalPool.has(person.id)).length
      // The rest rule keeps one person off consecutive shifts, so limiting the shift limits the person.
      const longest=(task.ceiling_minutes||defaultCeilingMinutes)*60000
      const minimumSegments=Math.ceil((finish-begin)/longest)
      const rotations=available>=2*concurrent&&finish-begin>=4*hour?2:1
      const automaticMinutes=Math.ceil((finish-begin)/60000/Math.max(minimumSegments,rotations))
      const grid=rotating.has(task.id)?rotationGrid(taskById.get(pathToFirst(task.id).at(-1)),date):null
      const shiftDuration=task.all_present?finish-begin:grid?grid.duration:(task.max_shift_minutes||automaticMinutes)*60000
      const beforeBegin=grid?((begin-grid.anchor)%shiftDuration+shiftDuration)%shiftDuration:0
      for(let segment=begin-beforeBegin;segment<finish;segment+=shiftDuration){
        const stop=Math.min(segment+shiftDuration,finish)
        // Time already covered by a locked shift of this task is not planned again.
        const start=Math.max(segment,begin,lockedUntil.get(task.id)??segment)
        if(start>=stop)continue
        const night=Math.max(0,Math.min(stop,midnight+6*hour)-start)+Math.max(0,stop-Math.max(start,midnight+22*hour))
        shifts.push({task,date,start,stop,night,
          excused:task.all_present?teamMembers.length-present.length:0,
          required:task.all_present?present.length:task.headcount})
      }
    }
  }
  // The first task of a rotation picks before the tasks after it, because its people stay on for the whole rotation.
  const position=new Map(tasks.map(task=>[task.id,pathToFirst(task.id).length]))
  shifts.sort((a,b)=>a.start-b.start||Boolean(b.task.all_present)-Boolean(a.task.all_present)||
    position.get(a.task.id)-position.get(b.task.id)||a.task.id-b.task.id)
  const overridesByKey=new Map(overrides.map(row=>[shiftKey(row.task_id,row.starts,row.stops),row.people]))
  const reservations=new Map()
  const diaryOf=id=>{
    if(!reservations.has(id))reservations.set(id,new Diary())
    return reservations.get(id)
  }
  const {rest,conflicts,clashes}=restRules(links)
  for(const event of events){
    diaryOf(event.id).add({start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')})
  }
  const everyone=new Map([...candidates.values()].flat().map(candidate=>[candidate.person.id,candidate]))
  const worked=new Map()
  // Time in the first task of a rotation is counted on its own, so that people take turns at it.
  const leads=id=>rotating.has(id)&&!links.has(id)
  const remember=(id,start,stop,night,task)=>{
    if(!worked.has(id))worked.set(id,[])
    worked.get(id).push({start,minutes:(stop-start)/60000,night:night/60000,lead:leads(task)?(stop-start)/60000:0})
  }
  for(const row of locked)for(const id of row.people){
    diaryOf(id).add({start:row.starts,stop:row.stops,task:{id:row.task_id}})
    remember(id,row.starts,row.stops,row.night,row.task_id)
  }
  const activities=events.map(event=>({id:event.id,start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')}))
    .sort((a,b)=>a.start-b.start)
  for(const activity of activities)remember(activity.id,activity.start,activity.stop,nightMs(activity.start,activity.stop))
  startingLoads(candidates,normalPool,worked)
  const add=(id,start,minutes,night,task)=>{
    const candidate=everyone.get(id)
    if(!candidate||start<candidate.joined)return
    candidate.minutes+=minutes
    candidate.night+=night
    if(leads(task))candidate.lead+=minutes
  }
  for(const row of locked)for(const id of row.people)add(id,row.starts,(row.stops-row.starts)/60000,row.night/60000,row.task_id)
  // An activity counts from a week ahead, so a distant one does not change the shifts planned now.
  let counted=0
  const countActivities=moment=>{
    for(;counted<activities.length&&activities[counted].start<=moment+7*millisPerDay;counted++){
      const {id,start,stop}=activities[counted]
      add(id,start,(stop-start)/60000,nightMs(start,stop)/60000)
    }
  }
  for(const shift of shifts){
    const selected=overridesByKey.get(shiftKey(shift.task.id,shift.start,shift.stop))
    if(!selected||shift.task.all_present)continue
    shift.pinned=[]
    shift.pinnedCount=Math.min(selected.length,shift.task.headcount)
    for(const candidate of candidates.get(shift.task.team_id)||[]){
      if(shift.pinned.length>=shift.task.headcount)break
      const person=candidate.person
      if(!selected.includes(person.id)||isAbsent(person,shift.date))continue
      const diary=diaryOf(person.id)
      if(clashes(diary.near(shift),shift))continue
      diary.add(shift)
      shift.pinned.push(candidate)
    }
  }
  // People stay in the shifts to hold as long as the rules allow it. In the others they only come first.
  if(previous)for(const shift of shifts){
    if(shift.pinned||!hold(shift))continue
    const before=previous.get(shiftKey(shift.task.id,shift.start,shift.stop))
    shift.kept=[]
    if(before||shift.task.all_present)for(const candidate of candidates.get(shift.task.team_id)||[]){
      const person=candidate.person
      if(shift.kept.length>=shift.required)break
      if(!shift.task.all_present&&!(before.includes(person.id)&&normalPool.has(person.id))||isAbsent(person,shift.date))continue
      const diary=diaryOf(person.id)
      if(clashes(diary.near(shift),shift))continue
      diary.add(shift)
      shift.kept.push(candidate)
    }
  }
  const before=new Map()
  if(previous)for(const shift of shifts)if(!shift.kept)for(const id of previous.get(shiftKey(shift.task.id,shift.start,shift.stop))||[]){
    if(!before.has(id))before.set(id,[])
    before.get(id).push(shift)
  }
  // Best is someone who already has this shift, then someone who gives up nothing for it.
  const disturbance=(id,shift)=>{
    const own=before.get(id)||[]
    return own.includes(shift)?0:own.some(other=>other.start>=shift.start&&conflicts(shift,other))?2:1
  }
  // Who finished each shift, by task and end time, for the standby task that follows it.
  const finished=new Map(locked.map(row=>[row.task_id+':'+row.stops,row.people]))
  for(const shift of shifts){
    countActivities(shift.start)
    const arriving=new Set(links.has(shift.task.id)?finished.get(links.get(shift.task.id)+':'+shift.start):[])
    const available=(candidates.get(shift.task.team_id)||[]).filter(candidate=>
      (shift.task.all_present||normalPool.has(candidate.person.id))&&candidate.lastEnd+(arriving.has(candidate.person.id)?0:rest)<=shift.start&&!isAbsent(candidate.person,shift.date)&&
      !clashes(diaryOf(candidate.person.id).near(shift),shift))
    const cost=new Map(before.size?available.map(({person})=>[person.id,disturbance(person.id,shift)]):[])
    available.sort((a,b)=>arriving.has(b.person.id)-arriving.has(a.person.id)||
      (cost.size?cost.get(a.person.id)-cost.get(b.person.id):0)||
      (leads(shift.task.id)?a.lead-b.lead:0)||(shift.night?a.night-b.night:0)||a.minutes-b.minutes||a.person.id.localeCompare(b.person.id))
    const assigned=shift.pinned?
      [...shift.pinned,...available.slice(0,shift.pinnedCount-shift.pinned.length)]:
      [...shift.kept||[],...available.slice(0,shift.required-(shift.kept?.length||0))]
    for(const candidate of assigned){
      candidate.lastEnd=shift.stop
      candidate.minutes+=(shift.stop-shift.start)/60000
      candidate.night+=shift.night/60000
      if(leads(shift.task.id))candidate.lead+=(shift.stop-shift.start)/60000
    }
    shift.people=assigned.map(candidate=>candidate.person)
    finished.set(shift.task.id+':'+shift.stop,shift.people.map(person=>person.id))
    shift.missing=shift.required-assigned.length
  }
  improve?.({shifts,candidates,normalPool,reservations,conflicts,clashes,isAbsent,leads})
  return shifts
}

export function renderWorkspaceCalendar(workspace,account,context,params) {
  const {mode,start,end,previous,next,current,invalid}=calendarPeriod(params)
  const owner=context.role==='owner',requestedScope=params?.get('scope')
  const canEditTask=owner||context.rights?.includes('staff')
  const teams=owner?workspace.teams():[]
  const team=teams.find(item=>requestedScope===`team-${item.id}`)
  const personal=requestedScope==='personal'
  const scope=personal?'personal':owner?(team?`team-${team.id}`:'all'):'team'
  const choices=owner?[['all','כל הצוותים'],['personal','לוח אישי'],...teams.map(item=>[`team-${item.id}`,item.name])]:[['team','לוח צוות'],['personal','לוח אישי']]
  const belongs=item=>!team||item.team_id===team.id
  const teamLabel=item=>owner&&!team?`<small class="event-team">${escape(item.team_name)}</small>`:''
  const startKey=dateKey(start),endKey=dateKey(end)
  const anchorKey=dateKey(asDate(params?.get('date')||params?.get('week'))||current)
  const tasks=workspace.tasks(context).filter(belongs)
  const shiftsByDay=new Map()
  const shifts=workspace.savedShifts(context,{team:team?.id,from:startKey,end:endKey,person:personal?account.id:null})
  for(const shift of shifts){
    if(!shiftsByDay.has(shift.date))shiftsByDay.set(shift.date,[])
    shiftsByDay.get(shift.date).push(shift)
  }
  const viewParams=new URLSearchParams({mode,scope,date:anchorKey})
  if(mode==='range'){viewParams.set('from',startKey);viewParams.set('to',endKey)}
  const calendarLink=escape('/calendar?'+viewParams)
  const workloadLink=escape('/workload?'+viewParams)
  const selected=shifts.find(shift=>String(shift.task.id)===params?.get('staff')&&String(shift.start)===params?.get('starts')&&String(shift.stop)===params?.get('stops'))
  const attendance=selected?.task.all_present&&canEditTask&&!personal
    ?`<p>השתתפות חובה · בהיעדרות מאושרת: <bdi>${selected.excused}</bdi></p>`:''
  const canCorrect=selected&&canEditTask&&!personal&&!selected.task.all_present
  const choicesFor=shift=>{
    const team=staffingPool(workspace.roster(context)).filter(p=>p.team_id===shift.task.team_id)
    return shift.locked?[...team,...shift.people.filter(p=>!team.some(member=>member.id===p.id))]:team
  }
  const lockNote=selected?.locked&&canEditTask&&!personal?`<p class="muted">המשבצת כבר התחילה ולכן השיבוץ נעול.${canCorrect?' אפשר לתקן ידנית מי עבד בפועל.':''}</p>`:''
  const changes=selected&&canEditTask&&!personal?workspace.shiftChanges(selected):[]
  const nameList=names=>names.length?names.map(escape).join(', '):'ללא שיבוץ'
  const changeLog=changes.length?`<details class="shift-changes"><summary>היסטוריית שינויים</summary><ol>${changes.map(change=>
    `<li><bdi>${changeTime.format(change.at)}</bdi> · ${changeLabels[change.action]||''}${change.actor?' · '+escape(change.actor):''}<br>${nameList(change.before)} ← ${nameList(change.after)}</li>`).join('')}</ol></details>`:''
  const editor=selected?`<dialog open class="panel shift-dialog" id="shift-editor" aria-labelledby="shift-title">
    <div class="shift-dialog-heading"><h2 id="shift-title">${escape(selected.task.title)}</h2><a class="dialog-close" href="${calendarLink}" data-shift-close aria-label="סגירה"></a></div>
    <p><span class="team-chip ${teamTone(selected.task.team_id)}">${escape(selected.task.team_name)}</span> ${dateSpan(selected.date)} · <bdi dir="ltr">${shiftClock(selected.start,selected.date)}–${shiftClock(selected.stop,selected.date)}</bdi></p>
    ${attendance}${lockNote}
    ${personal?'':`<p>שובצו ${selected.people.length} מתוך ${selected.required}${selected.missing?` · <strong class="workspace-staffing-gap">חסרים: ${selected.missing}</strong>`:''}</p>
    ${selected.people.length?`<ul class="shift-people">${selected.people.map(p=>`<li>${escape(p.first_name)} ${escape(p.last_name)}</li>`).join('')}</ul>`:selected.task.all_present?'<p>אין משתתפים משובצים.</p>':'<p>המשבצת פנויה.</p>'}`}
    ${canCorrect?`<details class="shift-edit-options"${params?.has('staffError')?' open':''}><summary>${selected.locked?'תיקון השיבוץ':selected.missing?'השלמת כוח אדם':'עריכת כוח אדם'}</summary>
    <form method="post" action="/calendar/staffing"><input type="hidden" name="staff" value="${selected.task.id}">
    <input type="hidden" name="starts" value="${selected.start}"><input type="hidden" name="stops" value="${selected.stop}">
    <input type="hidden" name="shiftDate" value="${selected.date}">
    ${[...viewParams].map(([name,value])=>`<input type="hidden" name="${name}" value="${escape(value)}">`).join('')}
    <fieldset><legend>בחירת עובדים למשבצת</legend>${choicesFor(selected).map(p=>
      `<label><input type="checkbox" name="person" value="${escape(p.id)}"${selected.people.some(member=>member.id===p.id)?' checked':''}> ${escape(p.first_name)} ${escape(p.last_name)}</label>`).join('')||'<p>אין עובדים משויכים לצוות הזה.</p>'}</fieldset>
    <button class="primary">שמירת כוח אדם</button>${selected.manual&&!selected.locked?'<button name="reset" value="1">חזרה לשיבוץ אוטומטי</button>':''}
    </form></details>`:''}${changeLog}</dialog>`:''
  const events=personal?workspace.personalEvents(context,startKey,endKey):workspace.events(context,startKey,endKey).filter(belongs)
  const absences=workspace.approvedAbsences(account.id,personal?{role:'employee'}:context,startKey,endKey).filter(belongs)
  const href=day=>`/calendar?mode=${mode}&amp;scope=${scope}&amp;date=${dateKey(day)}`
  const periods={day:'יומי',week:'שבועי',month:'חודשי',range:'טווח תאריכים'}
  const stepLabels={day:['היום הקודם','היום הבא'],week:['השבוע הקודם','השבוע הבא'],month:['החודש הקודם','החודש הבא']}[mode]
  const title=mode==='day'?dayTitle.format(start):mode==='month'?monthTitle.format(start):labels.formatRange(start,end)
  const showsToday=start<=current&&current<=end
  const toolbar=`<div class="view-toolbar">
    <nav class="view-period" aria-label="דפדוף בלוח">
      ${stepLabels?`<a class="view-step prev" href="${href(previous)}" aria-label="${stepLabels[0]}" title="${stepLabels[0]}"></a>`:''}<h2>${title}</h2>${stepLabels?`<a class="view-step next" href="${href(next)}" aria-label="${stepLabels[1]}" title="${stepLabels[1]}"></a>`:''}
      ${stepLabels&&!showsToday?`<a class="view-current" href="${href(current)}">היום</a>`:''}
    </nav>
    <nav class="view-modes" aria-label="טווח התצוגה">${Object.entries(periods).map(([id,text])=>
      `<a href="/calendar?mode=${id}&amp;scope=${scope}&amp;date=${mode==='range'?startKey:anchorKey}"${mode===id?' aria-current="page"':''}>${text}</a>`).join('')}</nav></div>`
  const controls=`<form class="view-form" method="get" action="/calendar" data-auto-submit><input type="hidden" name="mode" value="${mode}">
    <label>לוח<select name="scope">${choices.map(([id,text])=>`<option value="${id}"${id===scope?' selected':''}>${escape(text)}</option>`).join('')}</select></label>${mode==='day'?workspacePicker({name:'date',label:'תאריך',kind:'date',value:startKey}):`<input type="hidden" name="date" value="${anchorKey}">`}
    ${mode==='range'?workspacePicker({name:'from',label:'מתאריך',kind:'date',value:params?.get('from')||startKey,next:'to'})+workspacePicker({name:'to',label:'עד תאריך',kind:'date',value:params?.get('to')||endKey}):''}<button>הצגה</button><a class="view-link" href="${workloadLink}">עומסים בטווח הזה</a></form>`
  const legend=owner&&!team&&teams.length>1?`<nav class="team-legend" aria-label="סינון הלוח לפי צוות">${teams.map(item=>
    `<a class="team-chip ${teamTone(item.id)}" href="/calendar?mode=${mode}&amp;scope=team-${item.id}&amp;date=${anchorKey}${mode==='range'?`&amp;from=${startKey}&amp;to=${endKey}`:''}">${escape(item.name)}</a>`).join('')}</nav>`:''
  const days=[],strip=[]
  for(let day=start;day<=end;day=plus(day,1)){
    const date=dateKey(day),after=dateKey(plus(day,1))+'T00:00'
    const taskItems=personal?[]:tasks.flatMap(task=>{const window=task.headcount?null:taskWindowOnDay(task,date);return window?[{task,window}]:[]})
    const shiftItems=(shiftsByDay.get(date)||[]).map(shift=>({task:shift.task,window:[shiftClock(shift.start,date),shiftClock(shift.stop,date)],shift}))
    const items=[...taskItems,...shiftItems].sort((a,b)=>a.window[0].localeCompare(b.window[0])).map(({task,window,shift})=>{
      const names=shift&&!personal&&shift.people.length?`<small class="event-people">${shift.people.map(p=>escape(p.first_name)+' '+escape(p.last_name)).join(', ')}</small>`:''
      const gap=shift&&!personal&&shift.missing?`<strong class="workspace-staffing-gap">חסרים לשיבוץ: ${shift.missing}</strong>`:
        !shift?'<small>שיבוץ טרם הופעל</small>':''
      const content=`<bdi dir="ltr">${escape(window[0])}–${escape(window[1])}</bdi><strong>${escape(task.title)}</strong>${teamLabel(task)}${names}${gap}`
      const link=shift?`${calendarLink}&amp;staff=${task.id}&amp;starts=${shift.start}&amp;stops=${shift.stop}#shift-editor`:''
      return `<li class="workspace-event ${teamTone(task.team_id)}${link?' workspace-shift-card':''}">${link?`<a class="workspace-shift-link" href="${link}">${content}</a>`:content}</li>`
    }).concat(
      events.filter(event=>event.start_at<after&&event.end_at>date+'T00:00').map(event=>`<li class="workspace-event workspace-one-off ${teamTone(event.team_id)}"><small>${event.my_reply==='pending'?'זימון · ממתין לתשובתך':event.my_reply==='accepted'?'השתתפות אושרה':context.role==='employee'?'זימון':'פעילות חד־פעמית'}</small><span class="event-when">${event.start_at.slice(0,10)===event.end_at.slice(0,10)?`<bdi dir="ltr">${escape(event.start_at.slice(11))}–${escape(event.end_at.slice(11))}</bdi>`:timeSpan(event.start_at,event.end_at)}</span><strong>${escape(event.title)}</strong>${teamLabel(event)}${event.my_reply==='pending'?'<a href="/notifications">מענה לזימון</a>':''}</li>`),
      absences.filter(r=>r.start_date<=date&&date<=r.end_date).map(r=>`<li class="workspace-event workspace-absence"><small>היעדרות מאושרת</small><strong>${escape(r.first_name)} ${escape(r.last_name)}</strong>${teamLabel(r)}</li>`))
    const hidden=mode==='month'?items.splice(monthCellLimit):[]
    const hiddenGaps=hidden.filter(item=>item.includes('workspace-staffing-gap')).length
    const dayUrl=`/calendar?mode=day&amp;scope=${scope}&amp;date=${date}`
    if(hidden.length)items.push(`<li class="day-more"><a href="${dayUrl}">ועוד ${hidden.length}${hiddenGaps?` · <span class="workspace-staffing-gap">${hiddenGaps} בחוסר</span>`:''}</a></li>`)
    strip.push(`<a href="#day-${date}" aria-label="${dayTitle.format(day)}"${date===dateKey(current)?' aria-current="date"':''}${items.some(item=>item.includes('workspace-staffing-gap'))?' class="has-gap"':''}><small>${weekdayLetter.format(day)}</small><b>${day.getUTCDate()}</b></a>`)
    const heading=`<span>${weekday.format(day)}</span> <b>${day.getUTCDate()}</b> <small>${monthShort.format(day)}</small>`
    days.push(`<section id="day-${date}" class="workspace-day${items.length?'':' is-empty'}"${date===dateKey(current)?' aria-current="date"':''}>${mode==='day'?'':`<h3><a href="${dayUrl}" aria-label="${dayTitle.format(day)}">${heading}</a></h3>`}${items.length?`<ul>${items.join('')}</ul>`:''}</section>`)
  }
  const blank=mode==='month'?'<div class="workspace-day workspace-day-pad" aria-hidden="true"></div>'.repeat(start.getUTCDay()):''
  return `<section class="panel view-filters">${toolbar}${controls}</section>${legend}${editor}
    ${invalid?'<p class="formError" role="alert">בחרו טווח תאריכים תקין של עד 366 ימים.</p>':''}
    ${shiftsByDay.size||!personal&&tasks.some(task=>!task.headcount&&task.end_date>=startKey)||events.length||absences.length?'':'<p class="panel empty">אין פריטים בלוח בטווח הזה.</p>'}${mode==='week'?`<nav class="day-strip" aria-label="מעבר ליום בשבוע">${strip.join('')}</nav>`:''}<div class="workspace-week-scroll" tabindex="0" role="region" aria-label="לוח זמנים"><div class="workspace-week workspace-calendar-${mode}">${blank}${days.join('')}</div></div>`
}

export function workloadTotals(workspace,account,context,first,last,team){
  const roster=staffingPool(workspace.roster(context))
  const totals=new Map()
  function forPerson(person){
    const key=person.team_id+':'+person.id
    if(!totals.has(key))totals.set(key,{person,hours:0,night:0,eventHours:0,eventNight:0})
    return totals.get(key)
  }
  for(const person of roster){
    if((!team||person.team_id===team.id)&&(context.role!=='employee'||person.id===account.id))forPerson(person)
  }
  const staffedTeams=new Set(roster.map(person=>person.team_id))
  const teamsWithoutStaff=new Set()
  let covered=0,needed=0,standbyHours=0
  const person=context.role==='employee'?account.id:null
  for(const shift of workspace.savedShifts(context,{team:team?.id,from:first,end:last,person})){
    covered+=shift.people.length
    needed+=shift.required
    if(!staffedTeams.has(shift.task.team_id))teamsWithoutStaff.add(shift.task.team_name)
    for(const person of shift.people){
      if(context.role==='employee'&&person.id!==account.id)continue
      if(shift.task.standby)standbyHours+=(shift.stop-shift.start)/3600000
      const total=forPerson(person)
      total.hours+=(shift.stop-shift.start)/3600000
      total.night+=shift.night/3600000
    }
  }
  for(const assignment of workspace.eventAssignments(context,first,last,person)){
    if(team&&team.id!==assignment.team_id)continue
    const from=Math.max(Date.parse(assignment.start_at+'Z'),Date.parse(first+'T00:00Z'))
    const until=Math.min(Date.parse(assignment.end_at+'Z'),Date.parse(last+'T24:00Z'))
    if(until<=from)continue
    const person={id:assignment.id,first_name:assignment.first_name,last_name:assignment.last_name,team_id:assignment.team_id,team_name:assignment.team_name,role:assignment.role}
    const total=forPerson(person)
    total.eventHours+=(until-from)/3600000
    total.hours+=(until-from)/3600000
    const night=nightMs(from,until)/3600000
    total.night+=night
    total.eventNight+=night
  }
  const entries=[...totals.values()]
  const maximum=entries.reduce((max,total)=>Math.max(max,total.hours),1)
  const totalHours=entries.reduce((sum,total)=>sum+total.hours,0)
  return {entries,maximum,totalHours,standbyHours,teamsWithoutStaff,covered,needed}
}
