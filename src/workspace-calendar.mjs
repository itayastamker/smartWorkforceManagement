import { escapeHtml as escape } from './workspace-layout.mjs'
import { parseDateInput } from './date-time-input.mjs'
import { workspacePicker } from './workspace-inputs.mjs'

const millisPerDay=86400000
const dateKey=day=>day.toISOString().slice(0,10)
const plus=(day,offset)=>new Date(+day+offset*millisPerDay)
const sunday=day=>plus(day,-day.getUTCDay())
const asDate=value=>{const iso=parseDateInput(value);return iso?new Date(iso+'T12:00:00Z'):null}
const localDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'})
const today=()=>asDate(localDate.format(new Date()))
const labels=new Intl.DateTimeFormat('he-IL',{dateStyle:'medium',timeZone:'UTC'})
const weekday=new Intl.DateTimeFormat('he-IL',{weekday:'short',timeZone:'UTC'})

export function calendarPeriod(params) {
  const mode=['day','month','range'].includes(params?.get('mode'))?params.get('mode'):'week'
  const current=today(),anchor=asDate(params?.get('date')||params?.get('week'))||current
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

export function renderWorkspaceCalendar(workspace,account,context,params) {
  const {mode,start,end,previous,next,current,invalid}=calendarPeriod(params)
  const owner=context.role==='owner',requestedScope=params?.get('scope')
  const teams=owner?workspace.teams():[]
  const team=teams.find(item=>requestedScope===`team-${item.id}`)
  const personal=!owner&&requestedScope==='personal'
  const scope=owner?(team?`team-${team.id}`:'all'):personal?'personal':'team'
  const choices=owner?[['all','כל הצוותים'],...teams.map(item=>[`team-${item.id}`,item.name])]:[['team','לוח צוות'],['personal','לוח אישי']]
  const belongs=item=>!team||item.team_id===team.id
  const teamLabel=item=>owner&&!team?`<small>${escape(item.team_name)}</small>`:''
  const startKey=dateKey(start),endKey=dateKey(end)
  const anchorKey=dateKey(asDate(params?.get('date')||params?.get('week'))||current)
  const tasks=personal?[]:workspace.tasks(context,startKey,endKey).filter(belongs)
  const events=personal?[]:workspace.events(context,startKey,endKey).filter(belongs)
  const absences=workspace.approvedAbsences(account.id,personal?{role:'employee'}:context,startKey,endKey).filter(belongs)
  const href=day=>`/calendar?mode=${mode}&amp;scope=${scope}&amp;date=${dateKey(day)}`
  const periods={day:'יומי',week:'שבועי',month:'חודשי',range:'טווח נבחר'}
  const controls=`<form class="workspace-calendar-filter" method="get" action="/calendar"><label>טווח<select name="mode">${Object.entries(periods).map(([id,text])=>`<option value="${id}"${mode===id?' selected':''}>${text}</option>`).join('')}</select></label>
    <label>לוח<select name="scope">${choices.map(([id,text])=>`<option value="${id}"${id===scope?' selected':''}>${escape(text)}</option>`).join('')}</select></label>${mode==='day'?workspacePicker({name:'date',label:'תאריך',kind:'date',value:startKey}):`<input type="hidden" name="date" value="${anchorKey}">`}
    ${mode==='range'?workspacePicker({name:'from',label:'מתאריך',kind:'date',value:params?.get('from')||startKey,next:'to'})+workspacePicker({name:'to',label:'עד תאריך',kind:'date',value:params?.get('to')||endKey}):''}<button>הצגה</button></form>`
  const days=[]
  for(let day=start;day<=end;day=plus(day,1)){
    const date=dateKey(day),after=dateKey(plus(day,1))+'T00:00'
    const taskItems=tasks.flatMap(task=>{const window=taskWindowOnDay(task,date);return window?[{task,window}]:[]}).sort((a,b)=>a.window[0].localeCompare(b.window[0]))
    const items=taskItems.map(({task,window})=>`<li class="workspace-event"><bdi>${escape(window[0])}–${escape(window[1])}</bdi><strong>${escape(task.title)}</strong>${teamLabel(task)}</li>`).join('')+
      events.filter(event=>event.start_at<after&&event.end_at>date+'T00:00').map(event=>`<li class="workspace-event workspace-one-off"><small>פעילות חד־פעמית</small><strong>${escape(event.title)}</strong>${teamLabel(event)}</li>`).join('')+
      absences.filter(r=>r.start_date<=date&&date<=r.end_date).map(r=>`<li class="workspace-event workspace-absence"><small>היעדרות מאושרת</small><strong>${escape(r.first_name)} ${escape(r.last_name)}</strong>${teamLabel(r)}</li>`).join('')
    const dayHeading=`${weekday.format(day)} <small>${labels.format(day)}</small>`
    days.push(`<section class="workspace-day"${date===dateKey(current)?' aria-current="date"':''}><h3>${mode==='day'?dayHeading:`<a href="/calendar?mode=day&amp;scope=${scope}&amp;date=${date}">${dayHeading}</a>`}</h3>${items?`<ul>${items}</ul>`:''}</section>`)
  }
  const blank=mode==='month'?'<div class="workspace-day workspace-day-pad" aria-hidden="true"></div>'.repeat(start.getUTCDay()):''
  return `<div class="top workspace-calendar-top"><h2>${labels.formatRange(start,end)}</h2>${previous?`<nav class="controls" aria-label="דפדוף בלוח"><a href="${href(previous)}">הקודם</a><a href="${href(current)}">היום</a><a href="${href(next)}">הבא</a></nav>`:''}</div>${controls}
    ${invalid?'<p class="formError" role="alert">בחרו טווח תאריכים תקין של עד 366 ימים.</p>':''}
    ${tasks.length||events.length||absences.length?'':'<p class="muted">אין פריטים בלוח בטווח הזה.</p>'}<div class="workspace-week-scroll" tabindex="0" role="region" aria-label="לוח זמנים"><div class="workspace-week workspace-calendar-${mode}">${blank}${days.join('')}</div></div>`
}
