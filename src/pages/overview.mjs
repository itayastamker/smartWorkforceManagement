import { calendarPeriod, shiftClock, shiftLink } from '../workspace-calendar.mjs'
import { nameInTeam } from '../words.mjs'
import { pilotWelcome } from '../pilot-views.mjs'
import { deputyCanReview, ownTeamReview } from '../request-decisions.mjs'
import { escapeHtml as esc } from '../workspace-layout.mjs'
import { teamTone } from '../workspace-ui.mjs'
import { displayName, shortDay } from './format.mjs'

// The home page: what needs attention and what comes next.
export function overviewPages({workspace, pilot}) {
  function activeRequests(account,context){
    const current=calendarPeriod().current.toISOString().slice(0,10)
    return workspace.requests(account.id,context).filter(r=>!r.cancelled&&(
      ['review','final'].includes(r.status)||r.status==='approved'&&r.end_date>=current
    ))
  }

  function renderOverview(account,context){
    const people=workspace.roster(context),requests=activeRequests(account,context)
    const today=calendarPeriod().current.toISOString().slice(0,10),dayAfter=new Date(Date.parse(today)+86400000).toISOString().slice(0,10)
    const now=Date.parse(workspace.moment()+'Z')
    const awaiting=requests.filter(r=>context.role==='manager'?r.status==='review':
      context.role==='owner'?r.status==='final'||ownTeamReview(context,r):deputyCanReview(context,r)).length
    const tile=([color,label,value,note])=>`<article class="stat ${color}"><small>${label}</small><strong>${value}</strong>${note?`<span>${note}</span>`:''}</article>`
    const welcome=pilot?pilotWelcome(context.role==='owner',workspace.tasks(context).length>0):''
    const page=(counters,rest)=>`${welcome}${context.role!=='owner'&&!context.team?'<p class="panel">החשבון עדיין לא משויך לצוות. מנהל ראשי יכול לשייך אותו דרך מסך כוח אדם.</p>':''}
    <div data-home><div class="dashboard-metrics">${counters.map(tile).join('')}</div>${rest}</div>`
    if(context.role==='employee'){
      // The leave of others is not shown to a soldier, so their page counts only what is their own.
      const shifts=workspace.savedShifts(context,{from:today,end:today,person:account.id}).filter(shift=>shift.date===today&&shift.people.some(p=>p.id===account.id))
      const own=requests.filter(r=>r.account_id===account.id&&r.status!=='approved').length
      return page([['neutral','אנשים בצוות',people.length],['green','המשמרות שלי היום',shifts.length],['blue','הבקשות שלי שממתינות',own],...awaiting||context.deputy?[['amber','בקשות לטיפול',awaiting]]:[]],renderUpcoming(account,context,today,awaiting))
    }
    // Away today is anyone on approved leave during any part of the day.
    const known=new Set(people.map(p=>p.id))
    const awayOn=day=>{
      const from=Date.parse(day),rows=workspace.approvedAbsences(account.id,context,day,day).filter(r=>known.has(r.account_id)&&r.starts<from+86400000&&r.stops>from)
      return [...new Map(rows.map(r=>[r.account_id,r])).values()]
    }
    const away=awayOn(today),here=away.filter(r=>r.starts<=now&&r.stops>now).length,next=awayOn(dayAfter).length
    const note=[away.length&&here!==away.length?`עכשיו: ${here}`:'',next?`מחר: ${next}`:''].filter(Boolean).join(' · ')
    return page([['neutral','כלל האנשים',people.length],['green','זמינים כל היום',people.length-away.length],['blue','נעדרים היום',away.length,note],['amber','בקשות לטיפול',awaiting]],
      renderUpcoming(account,context,today,awaiting,away))
  }

  // What is happening now and what still needs people. Employees see their own week.
  function renderUpcoming(account,context,today,awaiting,away=[]){
    const mine=context.role==='employee',now=Date.parse(workspace.moment()+'Z')
    const [yesterday,until]=[-1,6].map(days=>new Date(Date.parse(today)+days*86400000).toISOString().slice(0,10))
    const shifts=workspace.savedShifts(context,{from:yesterday,end:until,person:mine?account.id:null}).filter(shift=>(!mine||shift.people.some(p=>p.id===account.id))&&(shift.date>=today||shift.stop>now))
    const scope=mine?'personal':context.role==='owner'?'all':'team'
    const clock=(shift,day=shift.date)=>`<bdi dir="ltr">${shiftClock(shift.start,day)}–${shiftClock(shift.stop,day)}</bdi>`
    const names=shift=>shift.people.slice(0,6).map(p=>esc(nameInTeam(p,shift.task.team_name))).join(', ')+(shift.people.length>6?` ועוד ${shift.people.length-6}`:'')||'ללא שיבוץ'
    const row=(shift,dated)=>`<li><a class="shift-row ${teamTone(shift.task.team_id)}" href="${shiftLink(shift,{mode:'day',scope,date:shift.date})}">
    <span class="shift-when">${dated?`<small>${shortDay.format(new Date(shift.date+'T12:00Z'))}</small>`:''}${clock(shift)}</span>
    <span class="shift-what"><strong>${esc(shift.task.title)}${!mine&&context.role==='owner'?` <span class="shift-team">${esc(shift.task.team_name)}</span>`:''}</strong><small>${mine?esc(shift.task.team_name):names(shift)}</small></span>
    ${mine||!shift.missing?'':`<span class="status rejected">${shift.missing===1?'חסר עובד':`חסרים ${shift.missing}`}</span>`}</a></li>`
    const list=(rows,empty)=>rows.length?`<ul class="shift-list">${rows.join('')}</ul>`:`<p class="empty">${empty}</p>`
    const calendar=`/calendar?scope=${scope}`
    if(mine){
      const ahead=shifts.filter(shift=>shift.stop>now)
      return `<section class="panel board"><div class="board-heading"><h2>המשמרות שלי בשבוע הקרוב</h2><a href="${calendar}">ללוח האישי</a></div>
    ${list([...ahead.slice(0,6).map(shift=>row(shift,true)),ahead.length>6?`<li class="board-more"><a href="${calendar}">ועוד ${ahead.length-6} משמרות בלוח האישי</a></li>`:''].filter(Boolean),'אין לך משמרות משובצות בשבעת הימים הקרובים.')}</section>`
    }
    const todays=shifts.filter(shift=>shift.date===today||shift.start<=now&&shift.stop>now)
    const running=todays.filter(shift=>shift.start<=now&&shift.stop>now),later=todays.filter(shift=>shift.start>now),done=todays.filter(shift=>shift.stop<=now)
    // One row for each task: who is there now and who comes next. Many tasks fold into one line for each team, so the page keeps its height.
    const short=shift=>shift.people.slice(0,4).map(p=>esc(nameInTeam(p,shift.task.team_name))).join(', ')+(shift.people.length>4?` ועוד ${shift.people.length-4}`:'')||'ללא שיבוץ'
    const board=[...Map.groupBy([...running,...later],shift=>shift.task.id).values()].map(([first,...rest])=>
      ({first,next:rest.find(shift=>shift.start>=first.stop),missing:first.missing,active:first.start<=now}))
    const taskRow=({first,next,missing},inTeam)=>`<li><a class="shift-row ${teamTone(first.task.team_id)}" href="${shiftLink(first,{mode:'day',scope,date:first.date})}">
    <span class="shift-when">${clock(first)}</span>
    <span class="shift-what"><strong>${esc(first.task.title)}${context.role==='owner'&&!inTeam?` <span class="shift-team">${esc(first.task.team_name)}</span>`:''}</strong><small>${short(first)}</small>
      ${next?`<small class="shift-next">אחר כך, ב־<bdi>${shiftClock(next.start,next.date)}</bdi>: ${short(next)}${next.missing?` · <b>${next.missing===1?'חסר עובד':`חסרים ${next.missing}`}</b>`:''}</small>`:''}</span>
    ${missing?`<span class="status rejected">${missing===1?'חסר עובד':`חסרים ${missing}`}</span>`:''}</a></li>`
    const taskList=(items,inTeam)=>`<ul class="shift-list">${items.map(item=>taskRow(item,inTeam)).join('')}</ul>`
    const parts=(items,inTeam=false)=>[['עכשיו',items.filter(item=>item.active)],['מתחילות בהמשך היום',items.filter(item=>!item.active)]]
      .map(([title,items])=>items.length?`<h3 class="board-part">${title}</h3>${taskList(items,inTeam)}`:'').join('')
    const teamFold=items=>{
      const {task}=items[0].first,active=items.filter(item=>item.active),missing=items.reduce((sum,{first,next})=>sum+first.missing+(next?.missing||0),0)
      const present=active.reduce((sum,{first})=>sum+first.people.length,0)
      return `<details class="board-team ${teamTone(task.team_id)}"><summary><span class="shift-what"><strong>${esc(task.team_name)}</strong><small>${active.length?`${active.length===1?'משימה אחת פעילה':`${active.length} משימות פעילות`} עכשיו, ${present===1?'אדם אחד':present+' אנשים'} במשמרת`:'אין משימה פעילה עכשיו'}${items.length>active.length?` · עוד ${items.length-active.length} בהמשך היום`:''}</small></span>${missing?`<span class="status rejected">${missing===1?'חסר עובד':`חסרים ${missing}`}</span>`:''}</summary>${parts(items,true)}</details>`
    }
    const byTeam=[...Map.groupBy(board,({first})=>first.task.team_id).values()].sort((a,b)=>a[0].first.task.team_id-b[0].first.task.team_id)
    const ended=new Set(done.map(shift=>shift.task.id)).difference(new Set(board.map(({first})=>first.task.id))).size
    const todayBoard=board.length<=6?parts(board):byTeam.length>1?byTeam.map(teamFold).join(''):
      parts(board.slice(0,5))+`<details class="board-fold"><summary>עוד משימות היום · ${board.length-5}</summary>${taskList(board.slice(5))}</details>`
    const gaps=shifts.filter(shift=>shift.missing&&shift.stop>now&&shift.date>=yesterday)
    // One row for each task and day, so that a task with many gaps does not push the others off the list.
    const byDay=[...Map.groupBy(gaps,shift=>shift.date+' '+shift.task.id).values()]
    const gapRow=items=>{
      const [first]=items,missing=items.reduce((sum,shift)=>sum+shift.missing,0)
      const href=items.length===1?shiftLink(first,{mode:'day',scope,date:first.date}):esc('/calendar?'+new URLSearchParams({mode:'day',scope:context.role==='owner'?'team-'+first.task.team_id:scope,date:first.date}))
      return `<li><a class="shift-row ${teamTone(first.task.team_id)}" href="${href}"><span class="shift-when">${shortDay.format(new Date(first.date+'T12:00Z'))}</span>
      <span class="shift-what"><strong>${esc(first.task.title)}${context.role==='owner'?` <span class="shift-team">${esc(first.task.team_name)}</span>`:''}</strong><small>${items.slice(0,3).map(shift=>clock(shift)).join(', ')}${items.length>3?` ועוד ${items.length-3}`:''}</small></span>
      <span class="status rejected">${missing===1?'חסר עובד':`חסרים ${missing}`}</span></a></li>`
    }
    const pending=awaiting?`<li><a class="shift-row" href="/requests?filter=pending"><span class="shift-what"><strong>בקשות היעדרות לטיפול</strong><small>ממתינות להחלטה שלך</small></span><span class="status review">${awaiting}</span></a></li>`:''
    const dayOf=value=>new Date(value).toISOString().slice(0,10)
    const shortDate=day=>`<bdi>${+day.slice(8)}.${+day.slice(5,7)}</bdi>`
    const awayRow=r=>`<li><div class="shift-row ${teamTone(r.team_id)}"><span class="shift-what"><strong>${displayName(r)}${context.role==='owner'?` <span class="shift-team">${esc(r.team_name)}</span>`:''}</strong>
      <small>${r.starts>now?`יציאה היום ב־<bdi>${shiftClock(r.starts,today)}</bdi>`:r.stops<=now?`חזרה היום ב־<bdi>${shiftClock(r.stops,today)}</bdi>`:`חזרה ${dayOf(r.stops)===today?'היום':shortDay.format(new Date(dayOf(r.stops)+'T12:00Z'))} ב־<bdi>${shiftClock(r.stops,dayOf(r.stops))}</bdi>`}</small></span></div></li>`
    const awayBoard=away.length?`<section class="panel board"><div class="board-heading"><h2>נעדרים היום</h2><span class="muted">${shortDay.format(new Date(today+'T12:00Z'))}</span></div>
      <ul class="shift-list">${away.slice(0,5).map(awayRow).join('')}</ul>${away.length>5?`<details class="board-fold"><summary>עוד נעדרים · ${away.length-5}</summary><ul class="shift-list">${away.slice(5).map(awayRow).join('')}</ul></details>`:''}</section>`:''
    return `<div class="home-columns"><div class="home-side"><section class="panel board"><div class="board-heading"><h2>משמרות היום</h2><a href="${calendar}&amp;mode=day">ללוח היומי</a></div>
      ${todayBoard||(ended?'':'<p class="empty">אין משמרות מתוכננות להיום.</p>')}${ended?`<p class="board-more">${ended===1?'משימה אחת כבר הסתיימה':`${ended} משימות כבר הסתיימו`} להיום</p>`:''}</section>${awayBoard}</div>
    <section class="panel board"><div class="board-heading"><h2>דורש טיפול בשבוע הקרוב <small>${shortDate(today)} עד ${shortDate(until)}</small></h2>${gaps.length?`<a href="${calendar}">ללוח השבועי</a>`:''}</div>
      ${list([pending,...byDay.slice(0,5).map(gapRow),byDay.length>5?`<li class="board-more">ועוד ${byDay.slice(5).flat().length} משמרות עם חוסר בלוח</li>`:''].filter(Boolean),'כל המשמרות בשבוע הקרוב מאוישות ואין בקשות פתוחות.')}</section></div>`
  }

  return {renderOverview}
}
