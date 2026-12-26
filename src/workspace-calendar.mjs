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
  roster:'שינוי בצוות',team:'ארכיון צוות',event:'שינוי בפעילות'}
const weekday=new Intl.DateTimeFormat('he-IL',{weekday:'long',timeZone:'UTC'})
const weekdayLetter=new Intl.DateTimeFormat('he-IL',{weekday:'narrow',timeZone:'UTC'})
const monthShort=new Intl.DateTimeFormat('he-IL',{month:'short',timeZone:'UTC'})
const monthTitle=new Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric',timeZone:'UTC'})
const dayTitle=new Intl.DateTimeFormat('he-IL',{dateStyle:'full',timeZone:'UTC'})
const monthCellLimit=5
// Hours of the day that count as night in planning and in the workload report.
const nightStart=22,nightEnd=6
export const nightHours=[nightStart,nightEnd].map(hour=>String(hour).padStart(2,'0')+':00').join('–')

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
    total+=Math.max(0,Math.min(until,dayStart+nightEnd*3600000)-cursor)+Math.max(0,Math.min(until,dayEnd)-Math.max(cursor,dayStart+nightStart*3600000))
    cursor=Math.min(until,dayEnd)
  }
  return total
}

// Someone who joined later starts from the average load the team had at that moment, not from zero.
// Work done before joining is replaced by that average, so it is not counted twice.
function startingLoads(candidates,normalPool,worked){
  const sum=(candidate,until)=>(worked.get(candidate.person.id)||[]).reduce((load,item)=>
    item.start>=candidate.joined&&item.start<until?{minutes:load.minutes+item.minutes,night:load.night+item.night}:load,
    {minutes:candidate.minutes,night:candidate.night})
  for(const team of candidates.values())for(const candidate of [...team].sort((a,b)=>a.joined<b.joined?-1:a.joined>b.joined?1:0)){
    const peers=team.filter(peer=>normalPool.has(peer.person.id)&&peer.joined<candidate.joined).map(peer=>sum(peer,candidate.joined))
    if(!peers.length)continue
    candidate.minutes=peers.reduce((total,load)=>total+load.minutes,0)/peers.length
    candidate.night=peers.reduce((total,load)=>total+load.night,0)/peers.length
  }
}

export function planCivilianShifts(tasks,people,absences,end,overrides=[],events=[],locked=[]) {
  const shifts=[]
  const hour=3600000
  const candidates=new Map()
  const normalPool=new Set(staffingPool(people).map(person=>person.id))
  for(const person of people.filter(person=>['employee','manager'].includes(person.role))){
    if(!candidates.has(person.team_id))candidates.set(person.team_id,[])
    candidates.get(person.team_id).push({person,joined:person.joined??-Infinity,minutes:0,night:0,lastEnd:-Infinity})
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
      const minimumSegments=Math.ceil((finish-begin)/(8*hour))
      const rotations=available>=2*concurrent&&finish-begin>=4*hour?2:1
      const automaticMinutes=Math.ceil((finish-begin)/60000/Math.max(minimumSegments,rotations))
      const shiftDuration=task.all_present?finish-begin:(task.max_shift_minutes||automaticMinutes)*60000
      for(let segment=begin;segment<finish;segment+=shiftDuration){
        const stop=Math.min(segment+shiftDuration,finish)
        // Time already covered by a locked shift of this task is not planned again.
        const start=Math.max(segment,lockedUntil.get(task.id)??segment)
        if(start>=stop)continue
        const night=Math.max(0,Math.min(stop,midnight+nightEnd*hour)-start)+Math.max(0,stop-Math.max(start,midnight+nightStart*hour))
        shifts.push({task,date,start,stop,night,
          excused:task.all_present?teamMembers.length-present.length:0,
          required:task.all_present?present.length:task.headcount})
      }
    }
  }
  shifts.sort((a,b)=>a.start-b.start||Boolean(b.task.all_present)-Boolean(a.task.all_present)||a.task.id-b.task.id)
  const overridesByKey=new Map(overrides.map(row=>[shiftKey(row.task_id,row.starts,row.stops),row.people]))
  const reservations=new Map()
  const rest=8*hour
  const conflicts=(a,b)=>a.start<b.stop+rest&&b.start<a.stop+rest
  for(const event of events){
    const booked=reservations.get(event.id)||[]
    booked.push({start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')})
    reservations.set(event.id,booked)
  }
  const everyone=new Map([...candidates.values()].flat().map(candidate=>[candidate.person.id,candidate]))
  const worked=new Map()
  const remember=(id,start,stop,night)=>{
    if(!worked.has(id))worked.set(id,[])
    worked.get(id).push({start,minutes:(stop-start)/60000,night:night/60000})
  }
  for(const row of locked)for(const id of row.people){
    const booked=reservations.get(id)||[]
    booked.push({start:row.starts,stop:row.stops})
    reservations.set(id,booked)
    remember(id,row.starts,row.stops,row.night)
  }
  const activities=events.map(event=>({id:event.id,start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')}))
    .sort((a,b)=>a.start-b.start)
  for(const activity of activities)remember(activity.id,activity.start,activity.stop,nightMs(activity.start,activity.stop))
  startingLoads(candidates,normalPool,worked)
  const add=(id,start,minutes,night)=>{
    const candidate=everyone.get(id)
    if(!candidate||start<candidate.joined)return
    candidate.minutes+=minutes
    candidate.night+=night
  }
  for(const row of locked)for(const id of row.people)add(id,row.starts,(row.stops-row.starts)/60000,row.night/60000)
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
      const booked=reservations.get(person.id)||[]
      if(booked.some(other=>conflicts(shift,other)))continue
      booked.push(shift)
      reservations.set(person.id,booked)
      shift.pinned.push(candidate)
    }
  }
  for(const shift of shifts){
    countActivities(shift.start)
    const available=(candidates.get(shift.task.team_id)||[]).filter(candidate=>
      (shift.task.all_present||normalPool.has(candidate.person.id))&&candidate.lastEnd+rest<=shift.start&&!isAbsent(candidate.person,shift.date)&&
      !(reservations.get(candidate.person.id)||[]).some(other=>conflicts(shift,other)))
    available.sort((a,b)=>(shift.night?a.night-b.night:0)||a.minutes-b.minutes||a.person.id.localeCompare(b.person.id))
    const assigned=shift.pinned?
      [...shift.pinned,...available.slice(0,shift.pinnedCount-shift.pinned.length)]:
      available.slice(0,shift.required)
    for(const candidate of assigned){
      candidate.lastEnd=shift.stop
      candidate.minutes+=(shift.stop-shift.start)/60000
      candidate.night+=shift.night/60000
    }
    shift.people=assigned.map(candidate=>candidate.person)
    shift.missing=shift.required-assigned.length
  }
  return shifts
}

const minuteOfDay=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
const onLine=window=>`--from:${+(minuteOfDay(window[0])/14.4).toFixed(3)}%;--span:${+((minuteOfDay(window[1])-minuteOfDay(window[0]))/14.4).toFixed(3)}%`
const localClock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const countLabel=(count,one,many)=>count===1?one:`${count} ${many}`
const missingLabel=count=>countLabel(count,'חסר שיבוץ אחד','שיבוצים חסרים')

// Tasks in a fixed order, so a task keeps its row in the week overview and in every day.
function taskRows(days,itemsFor){
  const rows=new Map()
  for(const date of days)for(const item of itemsFor(date)){
    if(!rows.has(item.task.id))rows.set(item.task.id,{task:item.task,days:new Map()})
    const row=rows.get(item.task.id)
    if(!row.days.has(date))row.days.set(date,[])
    row.days.get(date).push(item)
  }
  return [...rows.values()].sort((a,b)=>a.task.team_id-b.task.team_id||a.task.id-b.task.id)
}

// The whole week at a glance: when each task runs and where people are missing. Names are in the day below.
function renderWeekOverview({days,rows,eventsOn,absencesOn,dayHref,todayKey,shownDay}){
  const cells=render=>days.map(date=>`<td data-day="${date}"${date===shownDay?' class="is-shown"':''}>${render(date)}</td>`).join('')
  const bars=items=>items?`<div class="week-bars">${items.map(({window,shift})=>{
    const missing=shift?.missing||0
    return `<i style="${onLine(window)}" title="${window.join('–')}${missing?` · חסרים ${missing}`:''}"${missing?' class="has-gap"':shift?'':' class="is-open"'}>${missing?`<b>${missing}</b>`:''}</i>`
  }).join('')}</div>`:''
  const counted=(label,on)=>days.some(date=>on(date).length)?`<tr class="week-count"><th scope="row">${label}</th>${cells(date=>on(date).length||'')}</tr>`:''
  return `<div class="week-overview"><table><thead><tr><td></td>${days.map(date=>{
    const day=asDate(date)
    return `<th scope="col" data-day="${date}"${date===shownDay?' class="is-shown"':''}><a href="${dayHref(date)}"${date===shownDay?' aria-current="true"':''}${date===todayKey?' class="is-today"':''} aria-label="${dayTitle.format(day)}"><span>${weekday.format(day).replace('יום ','')}</span> <b>${day.getUTCDate()}</b></a></th>`
  }).join('')}</tr></thead><tbody>${rows.map(({task,days:byDay})=>
    `<tr class="${teamTone(task.team_id)}"><th scope="row" title="${escape(task.title)}">${escape(task.title)}</th>${cells(date=>bars(byDay.get(date)))}</tr>`).join('')}
    ${counted('פעילויות',eventsOn)}${counted('היעדרויות',absencesOn)}</tbody></table></div>`
}

// One day along a 24 hour axis. Tasks that run at the same time are one above the other, with the people inside.
function renderDayLine({date,rows,eventsOn,absencesOn,shiftHref,todayKey,selected,showTeam,hidden}){
  const present=rows.filter(row=>row.days.has(date)),events=eventsOn(date),absences=absencesOn(date)
  const missing=present.flatMap(row=>row.days.get(date)).reduce((sum,{shift})=>sum+(shift?.missing||0),0)
  const block=(task,{window,shift})=>{
    const time=`<bdi class="line-time" dir="ltr">${window[0]}<span>–${window[1]}</span></bdi>`
    if(!shift)return `<li class="is-open" style="${onLine(window)}"><div>${time}<small>שיבוץ טרם הופעל</small></div></li>`
    const names=shift.people.map(p=>escape(p.first_name+' '+p.last_name))
    const title=[window.join('–'),escape(task.title),names.join(', ')||'ללא משובצים',...shift.missing?['חסרים לשיבוץ: '+shift.missing]:[]].join(' · ')
    return `<li class="workspace-shift-card${shift.missing?' has-gap':''}" style="${onLine(window)}"><a class="workspace-shift-link" href="${shiftHref(shift)}" title="${title}"${shift===selected?' aria-current="true"':''}>`+
      `<span class="line-head">${time}${shift.missing?`<strong class="line-gap">חסרים ${shift.missing}</strong>`:''}</span><span class="line-names">${names.map(name=>`<span>${name}</span>`).join(', ')}</span></a></li>`
  }
  const now=date===todayKey?`<span class="line-now" style="--from:${+(minuteOfDay(localClock.format(new Date()))/14.4).toFixed(2)}%" title="עכשיו"></span>`:''
  const extra=(label,items)=>items.length?`<div class="line-row line-extra"><div class="line-task"><strong>${label}</strong></div><ul>${items.join('')}</ul></div>`:''
  return `<section class="day-line" id="day-${date}" data-day-line="${date}" aria-label="${dayTitle.format(asDate(date))}"${hidden?' hidden':''}>
    <div class="line-title"><h3>${dayTitle.format(asDate(date))}</h3>${missing?`<strong class="line-gap">${missingLabel(missing)}</strong>`:''}</div>
    ${present.length||events.length||absences.length?`<div class="line-board">${present.length?`<div class="line-axis" aria-hidden="true"><div>${[0,4,8,12,16,20].map(hour=>`<span style="--from:${hour/.24}%">${String(hour).padStart(2,'0')}:00</span>`).join('')}</div></div>`:''}
    ${present.map(({task,days})=>`<div class="line-row ${teamTone(task.team_id)}"><div class="line-task"><strong>${escape(task.title)}</strong>${showTeam?`<small>${escape(task.team_name)}</small>`:''}</div><ul class="line-lane">${days.get(date).map(item=>block(task,item)).join('')}${now?`<li class="line-now-mark" aria-hidden="true">${now}</li>`:''}</ul></div>`).join('')}
    ${extra('פעילויות',events.map(event=>{
      const waiting=event.my_reply==='pending',sameDay=event.start_at.slice(0,10)===event.end_at.slice(0,10)
      return `<li class="line-chip workspace-one-off ${teamTone(event.team_id)}">${sameDay?`<bdi dir="ltr">${event.start_at.slice(11)}–${event.end_at.slice(11)}</bdi>`:timeSpan(event.start_at,event.end_at)} <strong>${escape(event.title)}</strong>${waiting?' <a href="/notifications">מענה לזימון</a>':''}</li>`
    }))}${extra('היעדרויות',absences.map(item=>`<li class="line-chip workspace-absence">${escape(item.first_name+' '+item.last_name)}</li>`))}</div>`:'<p class="line-empty">אין שיבוצים ביום הזה.</p>'}</section>`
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
  // A personal week holds few items, so it keeps the detailed cards.
  const compact=!personal&&mode!=='month'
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
  const legend=owner&&!team&&teams.length>1&&!compact?`<nav class="team-legend" aria-label="סינון הלוח לפי צוות">${teams.map(item=>
    `<a class="team-chip ${teamTone(item.id)}" href="/calendar?mode=${mode}&amp;scope=team-${item.id}&amp;date=${anchorKey}${mode==='range'?`&amp;from=${startKey}&amp;to=${endKey}`:''}">${escape(item.name)}</a>`).join('')}</nav>`:''
  const itemsFor=date=>[
    ...personal?[]:tasks.flatMap(task=>{const window=task.headcount?null:taskWindowOnDay(task,date);return window?[{task,window}]:[]}),
    ...(shiftsByDay.get(date)||[]).map(shift=>({task:shift.task,window:[shiftClock(shift.start,date),shiftClock(shift.stop,date)],shift}))
  ].sort((a,b)=>a.window[0].localeCompare(b.window[0]))
  const days=[],strip=[]
  for(let day=start;day<=end;day=plus(day,1)){
    const date=dateKey(day),after=dateKey(plus(day,1))+'T00:00'
    const items=itemsFor(date).map(({task,window,shift})=>{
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
  const board=()=>{
    const dates=[],todayKey=dateKey(current)
    for(let day=start;day<=end;day=plus(day,1))dates.push(dateKey(day))
    const eventsOn=date=>events.filter(event=>event.start_at<dateKey(plus(asDate(date),1))+'T00:00'&&event.end_at>date+'T00:00')
    const absencesOn=date=>absences.filter(item=>item.start_date<=date&&date<=item.end_date)
    const shared={eventsOn,absencesOn,todayKey}
    const dayLine=(date,rows,hidden)=>renderDayLine({...shared,date,rows,hidden,selected,showTeam:owner&&!team,
      shiftHref:shift=>shiftLink(shift,{...Object.fromEntries(viewParams),date:shift.date})})
    if(mode==='day')return `<div class="schedule-board">${dayLine(startKey,taskRows(dates,itemsFor),false)}</div>`
    const weeks=Array.from({length:Math.ceil(dates.length/7)},(_,week)=>dates.slice(week*7,week*7+7))
    return weeks.map(days=>{
      const rows=taskRows(days,itemsFor),shownDay=mode==='week'?anchorKey:null
      const dayHref=date=>mode==='week'?href(asDate(date)):`/calendar?mode=day&amp;scope=${scope}&amp;date=${date}`
      return `<div class="schedule-board"${mode==='week'?' data-week-board':''}>${renderWeekOverview({...shared,days,rows,dayHref,shownDay})}${mode==='week'?days.map(date=>dayLine(date,rows,date!==shownDay)).join(''):''}</div>`
    }).join('')
  }
  const blank=mode==='month'?'<div class="workspace-day workspace-day-pad" aria-hidden="true"></div>'.repeat(start.getUTCDay()):''
  const isEmpty=!(shiftsByDay.size||!personal&&tasks.some(task=>!task.headcount&&task.end_date>=startKey)||events.length||absences.length)
  return `<section class="panel view-filters calendar-filters">${toolbar}${controls}</section>${legend}${editor}
    ${invalid?'<p class="formError" role="alert">בחרו טווח תאריכים תקין של עד 366 ימים.</p>':''}
    ${isEmpty?'<p class="panel empty">אין פריטים בלוח בטווח הזה.</p>':''}${mode==='week'&&!compact?`<nav class="day-strip" aria-label="מעבר ליום בשבוע">${strip.join('')}</nav>`:''}${compact?isEmpty?'':board():`<div class="workspace-week-scroll" tabindex="0" role="region" aria-label="לוח זמנים"><div class="workspace-week workspace-calendar-${mode}">${blank}${days.join('')}</div></div>`}`
}

export function workloadTotals(workspace,account,context,first,last,team){
  const roster=staffingPool(workspace.roster(context))
  const totals=new Map()
  function forPerson(person){
    const key=person.team_id+':'+person.id
    if(!totals.has(key))totals.set(key,{person,hours:0,night:0,eventHours:0,eventNight:0,items:new Map()})
    return totals.get(key)
  }
  // Every hour added to a person's total is also added to one item, so the items always sum to the total.
  function addItem(total,key,title,hours,night,event=false){
    const item=total.items.get(key)||{title,event,hours:0,night:0}
    item.hours+=hours
    item.night+=night
    total.items.set(key,item)
  }
  for(const person of roster){
    if((!team||person.team_id===team.id)&&(context.role!=='employee'||person.id===account.id))forPerson(person)
  }
  const staffedTeams=new Set(roster.map(person=>person.team_id))
  const teamsWithoutStaff=new Set()
  let covered=0,needed=0
  const person=context.role==='employee'?account.id:null
  for(const shift of workspace.savedShifts(context,{team:team?.id,from:first,end:last,person})){
    covered+=shift.people.length
    needed+=shift.required
    if(!staffedTeams.has(shift.task.team_id))teamsWithoutStaff.add(shift.task.team_name)
    for(const person of shift.people){
      if(context.role==='employee'&&person.id!==account.id)continue
      const total=forPerson(person)
      total.hours+=(shift.stop-shift.start)/3600000
      total.night+=shift.night/3600000
      addItem(total,'task-'+shift.task.id,shift.task.title,(shift.stop-shift.start)/3600000,shift.night/3600000)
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
    addItem(total,'event-'+assignment.event_id,assignment.title,(until-from)/3600000,night,true)
  }
  const entries=[...totals.values()]
  const maximum=entries.reduce((max,total)=>Math.max(max,total.hours),1)
  const totalHours=entries.reduce((sum,total)=>sum+total.hours,0)
  return {entries,maximum,totalHours,teamsWithoutStaff,covered,needed}
}
