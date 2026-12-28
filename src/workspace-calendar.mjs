import { asDate, dateKey, plus, staffingPool, taskWindowOnDay } from './schedule.mjs'
import { escapeHtml as escape } from './workspace-layout.mjs'
import { clockStamp, fullName, nameInTeam } from './words.mjs'
import { dateSpan, teamTone, timeSpan } from './workspace-ui.mjs'
import { pageSize, searchFrom } from './people-lists.mjs'
import { workspacePicker } from './workspace-inputs.mjs'

const sunday=day=>plus(day,-day.getUTCDay())
const localDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'})
const today=()=>asDate(localDate.format(new Date()))
const labels=new Intl.DateTimeFormat('he-IL',{dateStyle:'medium',timeZone:'UTC'})
const changeTime=new Intl.DateTimeFormat('he-IL',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jerusalem'})
const changeLabels={task:'שינוי במשימה',staffing:'שיבוץ ידני',correction:'תיקון ידני',leave:'שינוי בהיעדרות',
  ceiling:'תקרת שעות בשיבוץ אוטומטי',roster:'שינוי בצוות',team:'ארכיון צוות',rules:'התאמה לכללי השיבוץ',replan:'תכנון מחדש',refusal:'חריגה שלא אושרה',event:'שינוי בפעילות',
  removal:'הסרה מהארגון',owner:'שינוי במנהלים הראשיים'}
const weekday=new Intl.DateTimeFormat('he-IL',{weekday:'long',timeZone:'UTC'})
const weekdayLetter=new Intl.DateTimeFormat('he-IL',{weekday:'narrow',timeZone:'UTC'})
const monthShort=new Intl.DateTimeFormat('he-IL',{month:'short',timeZone:'UTC'})
const monthTitle=new Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric',timeZone:'UTC'})
const awayDay=new Intl.DateTimeFormat('he-IL',{weekday:'short',day:'numeric',month:'numeric',timeZone:'UTC'})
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
export const shiftClock=(value,date)=>new Date(value).toISOString().slice(0,10)===date?new Date(value).toISOString().slice(11,16):'24:00'

// Opens the shift window on top of the calendar view described by params.
export const shiftLink=(shift,params)=>escape('/calendar?'+new URLSearchParams({...params,staff:shift.task.id,starts:shift.start,stops:shift.stop}))+'#shift-editor'
const standbyLabel=task=>task.standby?`<small class="standby-label">${task.sleep?'כוננות עם שינה':'כוננות'}</small>`:''
const minuteOfDay=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
const onLine=window=>`--from:${+(minuteOfDay(window[0])/14.4).toFixed(3)}%;--span:${+((minuteOfDay(window[1])-minuteOfDay(window[0]))/14.4).toFixed(3)}%`
const localClock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const missingLabel=count=>count===1?'חסר מקום אחד':`חסרים ${count} מקומות`
// How many lines the names of a row need in a lane of this width, so that nobody is cut off.
function nameLines(items,laneWidth){
  let most=2
  for(const {task,window,shift} of items)if(shift){
    const room=(minuteOfDay(window[1])-minuteOfDay(window[0]))/1440*laneWidth-16
    // The narrowest boxes show how many people there are, and not their names.
    if(room<40)continue
    let lines=1,used=0
    for(const person of shift.people){
      const name=nameInTeam(person,task.team_name)
      // A name moves to the next line in one piece, or word by word where the box is short.
      for(const part of room<165?name.split(/[ -]/):[name]){
        const width=(part.length+1.5)*6.5
        if(used&&used+width>room){lines++;used=0}
        used+=width
      }
    }
    most=Math.max(most,lines)
  }
  return Math.min(most,8)
}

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
function renderWeekOverview({days,rows,eventsOn,absencesOn,away,dayHref,todayKey,shownDay}){
  const cells=render=>days.map(date=>`<td data-day="${date}"${date===shownDay?' class="is-shown"':''}>${render(date)}</td>`).join('')
  const bars=items=>items?`<div class="week-bars">${items.map(({window,shift})=>{
    const missing=shift?.missing||0,note=shift&&away.during(shift)
    return `<i style="${onLine(window)}"${note?` data-away="${note}"`:` title="${window.join('–')}${missing?` · חסרים ${missing}`:''}"`}${missing?' class="has-gap"':shift?'':' class="is-open"'}>${missing?`<b>${missing}</b>`:''}</i>`
  }).join('')}</div>`:''
  const counted=(label,on)=>days.some(date=>on(date).length)?`<tr class="week-count"><th scope="row">${label}</th>${cells(date=>on(date).length||'')}</tr>`:''
  return `<div class="week-overview${rows.length>10?' is-dense':''}"><table><thead><tr><td></td>${days.map(date=>{
    const day=asDate(date)
    return `<th scope="col" data-day="${date}"${date===shownDay?' class="is-shown"':''}><a href="${dayHref(date)}"${date===shownDay?' aria-current="true"':''}${date===todayKey?' class="is-today"':''} aria-label="${dayTitle.format(day)}"><span>${weekday.format(day).replace('יום ','')}</span> <b>${day.getUTCDate()}</b></a></th>`
  }).join('')}</tr></thead><tbody>${rows.map(({task,days:byDay})=>
    `<tr class="${teamTone(task.team_id)}"><th scope="row" title="${escape(task.title)}"><span>${escape(task.title)}</span></th>${cells(date=>bars(byDay.get(date)))}</tr>`).join('')}
    ${counted('פעילויות',eventsOn)}${counted('היעדרויות',absencesOn)}</tbody></table></div>`
}

// One day along a 24 hour axis. Tasks that run at the same time are one above the other, with the people inside.
function renderDayLine({date,rows,eventsOn,absencesOn,away,shiftHref,todayKey,selected,showTeam,hidden,viewer}){
  const present=rows.filter(row=>row.days.has(date)),events=eventsOn(date),absences=absencesOn(date)
  const missing=present.flatMap(row=>row.days.get(date)).reduce((sum,{shift})=>sum+(shift?.missing||0),0)
  const block=(task,{window,shift})=>{
    const time=`<bdi class="line-time" dir="ltr">${window[0]}<span>–${window[1]}</span></bdi>`
    if(!shift)return `<li class="is-open" style="${onLine(window)}"><div>${time}<small>שיבוץ טרם הופעל</small></div></li>`
    const names=shift.people.slice(0,pageSize).map(p=>`<span${p.id===viewer?' class="is-me"':''}>${escape(nameInTeam(p,task.team_name))}</span>`)
    const others=shift.people.length-names.length
    const mark=away.mark(shift)
    if(others>0)names.push(`<span>ועוד ${others}</span>`)
    const title=[window.join('–'),escape(task.title),[...shift.people.slice(0,pageSize).map(p=>escape(fullName(p))),...others>0?['ועוד '+others]:[]].join(', ')||'ללא משובצים',...shift.missing?['חסרים לשיבוץ: '+shift.missing]:[]].join(' · ')
    return `<li class="workspace-shift-card${shift.missing?' has-gap':''}${mark?' has-away':''}" style="${onLine(window)}"><a class="workspace-shift-link" href="${shiftHref(shift)}" title="${title}"${shift===selected?' aria-current="true"':''}>`+
      `<span class="line-head">${time}${shift.missing?`<strong class="line-gap">${shift.missing===1?'חסר 1':`חסרים ${shift.missing}`}</strong>`:''}</span><span class="line-names">${names.join(', ')}</span><span class="line-few" aria-hidden="true">${shift.people.length}</span></a>${mark}</li>`
  }
  // Whoever is away while their team has no shift has no box for a dot, so the day itself says it.
  const shifts=present.flatMap(({days})=>days.get(date)).flatMap(({shift})=>shift||[])
  const apart=absences.filter(item=>!shifts.some(shift=>shift.task.team_id===item.team_id&&item.starts<shift.stop&&item.stops>shift.start))
  const now=date===todayKey?`<span class="line-now" style="--from:${+(minuteOfDay(localClock.format(new Date()))/14.4).toFixed(2)}%" title="עכשיו"></span>`:''
  const extra=(label,items)=>items.length?`<div class="line-row line-extra"><div class="line-task"><strong>${label}</strong></div><ul>${items.join('')}</ul></div>`:''
  return `<section class="day-line" id="day-${date}" data-day-line="${date}" aria-label="${dayTitle.format(asDate(date))}"${hidden?' hidden':''}>
    <div class="line-title"><h3>${dayTitle.format(asDate(date))}</h3>${missing?`<strong class="line-gap">${missingLabel(missing)}</strong>`:''}${apart.length?away.label(apart):''}</div>
    ${present.length||events.length?`<div class="line-board">${present.length?`<div class="line-axis" aria-hidden="true"><div>${[0,4,8,12,16,20].map(hour=>`<span style="--from:${hour/.24}%">${String(hour).padStart(2,'0')}:00</span>`).join('')}</div></div>`:''}
    ${present.map(({task,days})=>`<div class="line-row ${teamTone(task.team_id)}"><div class="line-task"><strong>${escape(task.title)}</strong>${standbyLabel(task)}${showTeam?`<small>${escape(task.team_name)}</small>`:''}</div><ul class="line-lane" style="--lines:${nameLines(days.get(date),820)};--lines-narrow:${nameLines(days.get(date),560)}">${days.get(date).map(item=>block(task,item)).join('')}${now?`<li class="line-now-mark" aria-hidden="true">${now}</li>`:''}</ul></div>`).join('')}
    ${extra('פעילויות',events.map(event=>{
      const waiting=event.my_reply==='pending',sameDay=event.start_at.slice(0,10)===event.end_at.slice(0,10)
      return `<li class="line-chip workspace-one-off ${teamTone(event.team_id)}">${sameDay?`<bdi dir="ltr">${event.start_at.slice(11)}–${event.end_at.slice(11)}</bdi>`:timeSpan(event.start_at,event.end_at)} <strong>${escape(event.title)}</strong>${waiting?' <a href="/notifications">מענה לזימון</a>':''}</li>`
    }))}</div>`:'<p class="line-empty">אין שיבוצים ביום הזה.</p>'}</section>`
}

// A small dot in a shift says that someone of the team is on approved leave at that time. The note behind it says who, when and why.
// Shifts with the same people away share one note.
function awayNotes(absences,reasons){
  const notes=new Map()
  const noteFor=people=>{
    const key='away-'+people.map(item=>item.id).join('-')
    if(!notes.has(key)){
      const point=(label,stamp)=>{
        const [day,time]=clockStamp(stamp).split('T')
        return `<span>${label}: ${awayDay.format(asDate(day))}, <bdi>${time}</bdi></span>`
      }
      notes.set(key,`<div class="away-note" id="${key}" popover role="note"><h4>${people.length===1?'נעדר בזמן הזה':`${people.length} נעדרים בזמן הזה`}</h4><ul>${people.slice(0,8).map(item=>{
        const name=escape(fullName(item)),reason=reasons.get(item.id)
        return `<li class="${teamTone(item.team_id)}"><strong>${reasons.has(item.id)?`<a href="/requests?open=${item.id}#request-${item.id}">${name}</a>`:name}</strong>${point('יציאה',item.leaves_at)}${point('חזרה',item.returns_at)}${String(item.id).startsWith('urgent-')?'<span>סומן כלא זמין, בלי בקשת יציאה</span>':''}${reason?`<span class="away-reason">סיבה: ${escape(reason)}</span>`:''}</li>`
      }).join('')}</ul>${people.length>8?`<p>ועוד ${people.length-8}</p>`:''}</div>`)
    }
    return key
  }
  const label=people=>people.length===1?`${escape(fullName(people[0]))} נעדר בזמן הזה`:`${people.length} מהצוות נעדרים בזמן הזה`
  const inShift=shift=>absences.filter(item=>item.team_id===shift.task.team_id&&item.starts<shift.stop&&item.stops>shift.start)
  return {
    // The note for a small block in the week table, which has no room for a button.
    during(shift){
      const people=inShift(shift)
      return people.length?noteFor(people):''
    },
    mark(shift){
      const people=inShift(shift)
      return people.length?`<button type="button" class="away-dot" popovertarget="${noteFor(people)}" aria-label="${label(people)}"></button>`:''
    },
    chip(item,date){
      const from=Date.parse(date),until=from+86400000,clock=value=>new Date(value).toISOString().slice(11,16)
      const starts=item.starts>from,stops=item.stops<until
      const when=starts&&stops?`<bdi dir="ltr">${clock(item.starts)}–${clock(item.stops)}</bdi>`:starts?`מ־<bdi>${clock(item.starts)}</bdi>`:stops?`עד <bdi>${clock(item.stops)}</bdi>`:'כל היום'
      return `<li><button type="button" class="line-chip away-chip" popovertarget="${noteFor([item])}">${escape(fullName(item))} · ${when}</button></li>`
    },
    label:people=>`<button type="button" class="line-chip away-chip" popovertarget="${noteFor(people)}">${people.length===1?escape(fullName(people[0]))+' בהיעדרות':`${people.length} בהיעדרות`}</button>`,
    count:people=>`<li><button type="button" class="line-chip away-chip" popovertarget="${noteFor(people)}">${people.length===1?escape(fullName(people[0])):`${people.length} נעדרים`}</button></li>`,
    all:()=>[...notes.values()].join('')
  }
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
  // A choice that makes an exception is shown first, and is saved only when it is confirmed.
  const warning=canCorrect&&account.staffing
  // The people already in the shift come first.
  const inShift=p=>warning&&!warning.reset?warning.people.includes(p.id):selected.people.some(member=>member.id===p.id)
  const staffChoices=canCorrect?choicesFor(selected).sort((a,b)=>inShift(b)-inShift(a)):[]
  const lockNote=selected?.locked&&canEditTask&&!personal?`<p class="muted">המשבצת כבר התחילה ולכן השיבוץ נעול.${canCorrect?' אפשר לתקן ידנית מי עבד בפועל.':''}</p>`:''
  const changes=selected&&canEditTask&&!personal?workspace.shiftChanges(selected):[]
  const nameList=names=>names.length?names.map(escape).join(', '):'ללא שיבוץ'
  const changeLog=changes.length?`<details class="shift-changes"><summary>היסטוריית שינויים</summary><ol>${changes.map(change=>
    `<li><bdi>${changeTime.format(change.at)}</bdi> · ${changeLabels[change.action]||''}${change.actor?' · '+escape(change.actor):''}<br>${nameList(change.before)} ← ${nameList(change.after)}</li>`).join('')}</ol></details>`:''
  const editor=selected?`<dialog open class="panel shift-dialog" id="shift-editor" aria-labelledby="shift-title">
    <div class="shift-dialog-heading"><h2 id="shift-title">${escape(selected.task.title)}</h2><a class="dialog-close" href="${calendarLink}" data-shift-close aria-label="סגירה"></a></div>
    <p><span class="team-chip ${teamTone(selected.task.team_id)}">${escape(selected.task.team_name)}</span>${standbyLabel(selected.task)} ${dateSpan(selected.date)} · <bdi dir="ltr">${shiftClock(selected.start,selected.date)}–${shiftClock(selected.stop,selected.date)}</bdi></p>
    ${attendance}${lockNote}
    ${personal?'':`<p>שובצו ${selected.people.length} מתוך ${selected.required}${selected.missing?` · <strong class="workspace-staffing-gap">חסרים: ${selected.missing}</strong>`:''}</p>
    ${selected.people.length?`<ul class="shift-people">${selected.people.map(p=>`<li>${escape(p.first_name)} ${escape(p.last_name)}</li>`).join('')}</ul>`:selected.task.all_present?'<p>אין משתתפים משובצים.</p>':'<p>המשבצת פנויה.</p>'}`}
    ${canCorrect?`<details class="shift-edit-options"${params?.has('staffError')||warning?' open':''}><summary>${selected.locked?'תיקון השיבוץ':selected.missing?'השלמת כוח אדם':'עריכת כוח אדם'}</summary>
    <form method="post" action="/calendar/staffing"><input type="hidden" name="staff" value="${selected.task.id}">
    <input type="hidden" name="starts" value="${selected.start}"><input type="hidden" name="stops" value="${selected.stop}">
    <input type="hidden" name="shiftDate" value="${selected.date}">
    ${[...viewParams].map(([name,value])=>`<input type="hidden" name="${name}" value="${escape(value)}">`).join('')}
    ${warning?`<div class="notice warn" role="alert"><p><strong>השינוי עוד לא נשמר.</strong> ${escape(warning.text)}</p><button class="primary" name="${warning.reset?'reset':'confirmed'}" value="${warning.token}">לשמור בכל זאת</button></div>`:''}
    <fieldset${staffChoices.length>searchFrom?` data-filter-list="${pageSize}"`:''}><legend>בחירת עובדים למשבצת</legend>${staffChoices.length>searchFrom?'<label class="filter-search" hidden>חיפוש לפי שם<input type="search" maxlength="100" autocomplete="off"></label><p class="list-count" role="status"></p>':''}${staffChoices.map(p=>
      `<label><input type="checkbox" name="person" value="${escape(p.id)}"${inShift(p)?' checked':''}> ${escape(p.first_name)} ${escape(p.last_name)}</label>`).join('')||'<p>אין עובדים משויכים לצוות הזה.</p>'}</fieldset>
    <button${warning?'':' class="primary"'}>שמירת כוח אדם</button>${selected.manual&&!selected.locked?'<button name="reset" value="1">חזרה לשיבוץ אוטומטי</button>':''}
    </form></details>`:''}${changeLog}</dialog>`:''
  const events=personal?workspace.personalEvents(context,startKey,endKey):workspace.events(context,startKey,endKey).filter(belongs)
  const absences=workspace.approvedAbsences(account.id,personal?{role:'employee'}:context,startKey,endKey).filter(belongs)
  // The reason is shown only to whoever sees it in the requests page.
  const marks=awayNotes(absences,new Map(absences.length?workspace.requests(account.id,context).map(r=>[r.id,r.reason]):[]))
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
  const legend=owner&&!team&&teams.length>1&&!compact&&!personal?`<nav class="team-legend" aria-label="סינון הלוח לפי צוות">${teams.map(item=>
    `<a class="team-chip ${teamTone(item.id)}" href="/calendar?mode=${mode}&amp;scope=team-${item.id}&amp;date=${anchorKey}${mode==='range'?`&amp;from=${startKey}&amp;to=${endKey}`:''}">${escape(item.name)}</a>`).join('')}</nav>`:''
  const itemsFor=date=>[
    ...personal?[]:tasks.flatMap(task=>{const window=task.headcount?null:taskWindowOnDay(task,date);return window?[{task,window}]:[]}),
    ...(shiftsByDay.get(date)||[]).map(shift=>({task:shift.task,window:[shiftClock(shift.start,date),shiftClock(shift.stop,date)],shift}))
  ].sort((a,b)=>a.window[0].localeCompare(b.window[0]))
  const days=[],strip=[]
  for(let day=start;day<=end;day=plus(day,1)){
    const date=dateKey(day),after=dateKey(plus(day,1))+'T00:00'
    const awayThen=absences.filter(r=>r.starts<Date.parse(date)+86400000&&r.stops>Date.parse(date))
    const planned=itemsFor(date).map(({task,window,shift})=>{
      const names=shift&&!personal&&shift.people.length?`<small class="event-people">${shift.people.map(p=>escape(p.first_name)+' '+escape(p.last_name)).join(', ')}</small>`:''
      const gap=shift&&!personal&&shift.missing?`<strong class="workspace-staffing-gap">חסרים לשיבוץ: ${shift.missing}</strong>`:
        !shift?'<small>שיבוץ טרם הופעל</small>':''
      const content=`<bdi dir="ltr">${escape(window[0])}–${escape(window[1])}</bdi><strong>${escape(task.title)}</strong>${standbyLabel(task)}${teamLabel(task)}${names}${gap}`
      const link=shift?`${calendarLink}&amp;staff=${task.id}&amp;starts=${shift.start}&amp;stops=${shift.stop}#shift-editor`:''
      return `<li class="workspace-event ${teamTone(task.team_id)}${link?' workspace-shift-card':''}">${link?`<a class="workspace-shift-link" href="${link}">${content}</a>`:content}</li>`
    }).concat(
      events.filter(event=>event.start_at<after&&event.end_at>date+'T00:00').map(event=>`<li class="workspace-event workspace-one-off ${teamTone(event.team_id)}"><small>${event.my_reply==='pending'?'זימון · ממתין לתשובתך':event.my_reply==='accepted'?'השתתפות אושרה':context.role==='employee'?'זימון':'פעילות חד־פעמית'}</small><span class="event-when">${event.start_at.slice(0,10)===event.end_at.slice(0,10)?`<bdi dir="ltr">${escape(event.start_at.slice(11))}–${escape(event.end_at.slice(11))}</bdi>`:timeSpan(event.start_at,event.end_at)}</span><strong>${escape(event.title)}</strong>${teamLabel(event)}${event.my_reply==='pending'?'<a href="/notifications">מענה לזימון</a>':''}</li>`))
    // A month cell shows only its first items. Who is away takes one line, with the names in its note.
    const items=mode==='month'?[...awayThen.length?[marks.count(awayThen)]:[],...planned]:[...planned,...awayThen.map(item=>marks.chip(item,date))]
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
    const absencesOn=date=>absences.filter(item=>item.starts<Date.parse(date)+86400000&&item.stops>Date.parse(date))
    const shared={eventsOn,absencesOn,todayKey,away:marks}
    const dayLine=(date,rows,hidden)=>renderDayLine({...shared,date,rows,hidden,selected,viewer:account.id,showTeam:owner&&!team,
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
    ${isEmpty?'<p class="panel empty">אין פריטים בלוח בטווח הזה.</p>':''}${mode==='week'&&!compact&&!isEmpty?`<nav class="day-strip" aria-label="מעבר ליום בשבוע">${strip.join('')}</nav>`:''}${compact||personal&&mode!=='month'&&isEmpty?isEmpty?'':board():`<div class="workspace-week-scroll" tabindex="0" role="region" aria-label="לוח זמנים"><div class="workspace-week workspace-calendar-${mode}">${blank}${days.join('')}</div></div>`}${marks.all()}`
}
