import { parseDateInput, weeksInMonth } from '../date-time-input.mjs'
import { workspacePicker } from '../workspace-inputs.mjs'
import { escapeHtml as esc } from '../workspace-layout.mjs'
import { averageHours, dayName, displayName, hours, monthName, range } from './format.mjs'
import { balanceSummary, teamLoad, workloadTotals } from '../workload.mjs'
import { calendarPeriod, shiftLink } from '../workspace-calendar.mjs'
import { nightEndClock, nightHours, nightStartClock, taskMinutesInPeriod } from '../schedule.mjs'
import { extraPerWeek, limitBreaks, loadOutliers, middleOf } from '../workload-exceptions.mjs'
import { loadReasons } from '../load-reasons.mjs'
import { dateSpan, recentStamp, teamTone, timeSpan } from '../workspace-ui.mjs'
import { matchesName, pageOf, pageSize, renderCount, renderPager, searchBox, searchFrom } from '../people-lists.mjs'

// How the work is shared, and who stands out.
export function workloadPages({withApprovals, workspace, replans}) {
  function workloadControls(params,period,teams,scope,first,last,invalid){
    const {start,end,previous,next,current}=period
    const key=date=>date.toISOString().slice(0,10)
    const mode=params?.get('mode')==='range'?'range':period.mode
    const currentKey=key(current)
    const reference=parseDateInput(params?.get('date')||params?.get('week'))
    const anchor=reference&&reference>=first&&reference<=last?reference:
      currentKey>=first&&currentKey<=last?currentKey:first
    const month=anchor.slice(0,7)
    const title=invalid?'בחירת טווח תאריכים':mode==='month'?monthName.format(start):
      mode==='day'?dayName.format(start):range.formatRange(new Date(first+'T12:00Z'),new Date(last+'T12:00Z'))
    const url=(kind,date)=>`/workload?mode=${kind}&amp;scope=${scope}&amp;${kind==='range'?'from='+first+'&amp;to='+last:kind==='month'?'month='+date.slice(0,7):'date='+date}`
    const modes=[['day','יומי'],['week','שבועי'],['month','חודשי'],['range','טווח תאריכים']]
    const labels={day:['היום הקודם','היום','היום הבא'],week:['השבוע הקודם','השבוע הנוכחי','השבוע הבא'],month:['החודש הקודם','החודש הנוכחי','החודש הבא']}[mode]
    const step=(date,label,side)=>`<a class="view-step ${side}" href="${url(mode,key(date))}" aria-label="${label}" title="${label}"></a>`
    const dates=mode==='range'?
      workspacePicker({name:'from',label:'מתאריך',kind:'date',value:params.get('from')||'',next:'to'})+
      workspacePicker({name:'to',label:'עד תאריך (אופציונלי)',kind:'date',value:params.get('to')||'',required:false}):
      mode==='day'?workspacePicker({name:'date',label:'יום לתצוגה',kind:'date',value:first}):
      `<label>חודש ושנה<input type="month" name="month" value="${month}" required${mode==='week'?' data-week-month':''}></label>`+
      (mode==='week'?`<label>שבוע בחודש<select name="date">${weeksInMonth(month).map(item=>
        `<option value="${item.date}"${item.date>=key(start)&&item.date<=key(end)?' selected':''}>${item.label}</option>`).join('')}</select></label>`:'')
    return `<section class="panel view-filters workload-filters" aria-label="בחירת תקופה וצוות">
    <div class="view-toolbar">
      <nav class="view-modes" aria-label="תקופת הדוח">${modes.map(([kind,label])=>
          `<a href="${url(kind,anchor)}"${mode===kind?' aria-current="page"':''}>${label}</a>`).join('')}</nav>
      <nav class="view-period" aria-label="דפדוף בעומסים">
        ${labels?step(previous,labels[0],'prev'):''}<strong>${title}</strong>${labels?step(next,labels[2],'next'):''}
        ${labels&&(currentKey<first||currentKey>last)?`<a class="view-current" href="${url(mode,currentKey)}">${labels[1]}</a>`:''}
      </nav>
    </div>
    <form class="view-form" method="get" action="/workload">
      <input type="hidden" name="mode" value="${mode}">
      ${teams.length?`<label>צוות<select name="scope"><option value="all">כל הצוותים</option>${teams.map(item=>
          `<option value="team-${item.id}"${scope==='team-'+item.id?' selected':''}>${esc(item.name)}</option>`).join('')}</select></label>`:''}
      ${dates}
      <button class="primary" type="submit">הצגה</button>
    </form>
    ${mode==='range'?'<p>ללא תאריך סיום יוצגו כל השיבוצים מתאריך ההתחלה ואילך.</p>':''}
  </section>`
  }

  // The top of the report: what a manager can act on in this period.
  function workloadSummary({groups,open,covered,needed,participants,calendar}){
    const number=value=>`<bdi dir="ltr">${value}</bdi>`
    const tile=(label,value,note='')=>`<div><dt>${label}</dt><dd>${value}${note?` <small>${note}</small>`:''}</dd></div>`
    const missing=[...open.values()].reduce((sum,count)=>sum+count,0)
    const tiles=needed?[tile('מקומות פנויים בתקופה',missing&&calendar?`<a href="${calendar}">${number(missing)}</a>`:number(missing),
      !missing?'כל המשמרות מאוישות':groups.length>1?[...open].map(([name,count])=>`${esc(name)}: ${count}`).join(', '):'')]:[]
    const spread=groups.map(({name,members})=>({name,...teamLoad(members)})).filter(load=>load.people>1&&load.high>0)
      .sort((a,b)=>b.high-b.low-a.high+a.low)
    if(spread.length){
      const [{name,low,high}]=spread,between=`בין ${number(hours.format(low))} ל־${number(hours.format(high))} שעות לאדם`
      tiles.push(high-low<0.01?tile('פער בין אנשים באותו צוות','אין','השעות שוות'):
        groups.length>1?tile('הפער הגדול ביותר בתוך צוות',esc(name),between):
          tile('פער בין אנשי הצוות',`${number(hours.format(high-low))} שעות`,between))
    }
    tiles.push(needed?tile('איוש משמרות',number(`${covered} / ${needed}`)):tile('משתתפים',number(participants)))
    return `<dl class="wl-stats">${tiles.join('')}</dl>`
  }

  // Teams do different tasks, so each row describes one person in that team and not a sum to compare between teams.
  function teamFigures(members){
    const {average,tasks,standby,events,low,high}=teamLoad(members)
    const parts=[['משימות',tasks],['כוננות עם שינה',standby],['פעילויות',events]].filter(([,value])=>value>0)
    return `<span class="wl-average"><small>ממוצע לאדם</small> <span><bdi>${averageHours.format(average)}</bdi> שעות</span>
      ${parts.length>1?`<small>${parts.map(([label,value])=>`${label} ${averageHours.format(value)}`).join(' · ')}</small>`:''}</span>
    <span class="wl-range"><span><small>הכי מעט</small> <bdi>${hours.format(low)}</bdi></span> <span><small>הכי הרבה</small> <bdi>${hours.format(high)}</bdi></span></span>`
  }

  const shownExceptions=5

  // The top of the workload page: only the people who stand out, what is usual in their team, and where to look.
  function renderExceptions(account,context,params,team){
    const breaks=withApprovals(limitBreaks(workspace,context,team?.id??null)),{from,to,checked,found:loads}=loadOutliers(workspace,account,context,team)
    if(!checked&&!breaks.length)return ''
    const wide=context.role==='owner',inHours=value=>`<bdi>${hours.format(value)}</bdi>`
    const absences=breaks.length?workspace.approvedAbsences(account.id,context,...[Math.min(...breaks.map(item=>item.start)),Math.max(...breaks.map(item=>item.stop))].map(value=>new Date(value).toISOString().slice(0,10))):[]
    const kept=[...params||[]].filter(([key,text])=>text&&['mode','date','week','month','scope','from','to','open','exceptions','exceptionPage'].includes(key))
    const maySolve=context.rights?.includes('staff')
    const hidden=fields=>Object.entries(fields).map(([key,text])=>`<input type="hidden" name="${key}" value="${esc(text)}">`).join('')
    const period=Object.fromEntries(kept)
    // Approving leaves the schedule alone, so it needs no second look. Declining first shows which place becomes empty.
    const decision=item=>`<form method="post" action="/workload/approve">${hidden({...period,kind:item.kind,person:item.person.id,start:item.start,length:item.length,...item.approval?{undo:1}:{}})}<button class="${item.approval?'':'primary'}" aria-label="${item.approval?'ביטול האישור':'לאשר'} · ${displayName(item.person)}">${item.approval?'ביטול האישור':'לאשר'}</button></form>`
    const row=(kind,person,what,why,href,label,solve,item=null)=>`<li class="${kind}"><span class="exception-who"><strong>${displayName(person)}</strong>${wide?`<span class="team-chip ${teamTone(person.team_id)}">${esc(person.team_name)}</span>`:''}</span>
      <span class="exception-what"><strong>${what}</strong><small>${why}</small></span><span class="exception-actions">${maySolve&&item?decision(item):''}${maySolve&&!item?.approval?`<a class="btn${item?'':' primary'}" href="/workload?${esc(String(new URLSearchParams([...kept,...Object.entries(solve)])))}#solutions" aria-label="${item?'לא לאשר':'איך לפתור'} · ${displayName(person)}">${item?'לא לאשר':'איך לפתור?'}</a>`:''}<a class="btn" href="${esc(href)}" aria-label="${label} · ${displayName(person)}">${label}</a></span></li>`
    const breakRow=item=>{
      const {kind,person,start,stop,length,limit,approval}=item
      const times=timeSpan(...[start,stop].map(value=>new Date(value).toISOString().slice(0,16)))
      const away=new Set(absences.filter(item=>item.team_id===person.team_id&&item.starts<stop&&item.stops>start).map(item=>item.account_id)).size
      const reason=!away?'':away===1?' אדם אחד מהצוות בהיעדרות בזמן הזה.':` ${away} אנשים מהצוות בהיעדרות בזמן הזה.`
      return row(approval?'approved':'bad',person,kind==='stretch'?`${inHours(length/3600000)} שעות ברצף`:length?`רק ${inHours(length/3600000)} שעות מנוחה`:'אין מנוחה בין משמרות',
        `${kind==='stretch'||length?times:timeSpan(...[start,start].map(value=>new Date(value).toISOString().slice(0,16))).replace(/–[\d:]+/,'')} · ${kind==='stretch'?`הרגיל: עד ${limit/3600000} שעות, כולל כוננות.`:`צריך לפחות ${limit/3600000} שעות.`}`+reason+(approval?` אושר${approval.by?' על ידי '+esc(approval.by):''}, ${recentStamp(approval.created_at,workspace.moment())}.`:''),
        '/calendar?'+new URLSearchParams({mode:'day',...wide?{scope:'team-'+person.team_id}:{},date:new Date(start).toISOString().slice(0,10)}),'לראות בלוח',{solve:kind,person:person.id,start},item)
    }
    const names={night:'שעות פעילות בלילה',active:'שעות פעילות'}
    const why=loads.length?loadReasons(workspace,account,context,from,to,team?.id??null):null
    const cause=(person,measures)=>measures.map(({key,hours,usual})=>why({person,hours,usual,measure:key})).find(Boolean)
    const loadRow=({person,measures,hidden})=>row('warn',person,measures.map(({key,hours:value})=>`${inHours(value)} ${names[key]}`).join(' · '),
      `הרגיל בצוות: ${measures.map(({key,usual})=>`${inHours(usual)}${measures.length>1?' '+names[key]:''}`).join(', ')}.${hidden?' סך כל השעות רגיל, ולכן זה לא נראה בממוצע.':''}${cause(person,measures)?` הסיבה: ${esc(cause(person,measures))}.`:''}`,
      `/workload?${new URLSearchParams({mode:'range',scope:wide?'team-'+person.team_id:'all',from,to,open:person.team_id,member:`${person.first_name} ${person.last_name}`})}#load-${person.team_id}`,'לראות פירוט',{solve:'load',person:person.id})
    // A long list opens one page at a time, and the other list stays short.
    const address=more=>'/workload?'+esc(String(new URLSearchParams([...kept.filter(([key])=>!key.startsWith('exception')),...Object.entries(more)])))+'#exceptions'
    const group=(kind,title,items,draw)=>{
      if(!items.length)return ''
      const all=params?.get('exceptions')===kind,page=all?pageOf(items,params.get('exceptionPage')):null
      return `<h3 class="${kind}">${title}</h3><ul>${(page?.items||items.slice(0,shownExceptions)).map(draw).join('')}</ul>${
        page?renderPager(page,to=>address({exceptions:kind,exceptionPage:to}))+`<a href="${address({})}">להציג פחות</a>`:
          items.length>shownExceptions?`<a href="${address({exceptions:kind})}">להציג את כל ה־${items.length}</a>`:''}`
    }
    const waiting=breaks.filter(item=>!item.approval),approved=breaks.filter(item=>item.approval)
    // A place that a commander opened stays on top until a soldier is in it.
    const places=workspace.placesToFill(context,team?.id??null)
    const placeRow=({shift,names})=>{
      const free=maySolve?workspace.freeFor(account.id,context,shift).slice(0,3):[]
      return `<li class="open-place"><span class="exception-who"><strong>${esc(shift.task.title)}</strong>${wide?`<span class="team-chip ${teamTone(shift.task.team_id)}">${esc(shift.task.team_name)}</span>`:''}</span>
      <span class="exception-what"><strong>${shift.missing===1?'חסר חייל':`חסרים ${shift.missing} חיילים`} · ${timeSpan(...[shift.start,shift.stop].map(value=>new Date(value).toISOString().slice(0,16)))}</strong><small>לא אושר: ${names.map(esc).join(', ')}.${maySolve?free.length?' פנויים בלי ליצור חריגה:':' אין כרגע מי שפנוי בלי ליצור חריגה.':''}</small></span>
      <span class="exception-actions">${free.map((person,index)=>`<form method="post" action="/workload/fill">${hidden({...period,place:`${shift.task.id}:${shift.start}:${shift.stop}`,person:person.id})}<button${index?'':' class="primary"'}>לשבץ את ${displayName(person)}</button></form>`).join('')}<a class="btn" href="${shiftLink(shift,{mode:'day',...wide?{scope:'team-'+shift.task.team_id}:{},date:shift.date})}">בחירה מהלוח</a></span></li>`
    }
    const people=new Set([...waiting,...loads].map(item=>item.person.id)).size
    return `<section class="panel workload-exceptions" id="exceptions" aria-labelledby="exceptions-title" data-partial>
    <div class="exceptions-head"><h2 id="exceptions-title">חריגים בעומס</h2><span class="muted">${!people?`${approved.length?'אין חריגים שמחכים להחלטה':'אין חריגים'}. נבדקו ${checked} אנשים.`:`${people===1?'אדם אחד':people+' אנשים'} מתוך ${checked}`}</span></div>
    ${group('open-place','מקומות שצריך להשלים בהם חייל',places,placeRow)}${group('bad','מעבר לגבול, מחכה להחלטת המפקד',waiting,breakRow)}
    ${waiting.length?'<p class="muted">התכנון האוטומטי עובר את הגבול רק כשלא נמצאה דרך אחרת בלי להשאיר מקום ריק. בלי החלטה, הלוח נשאר כמו שהוא.</p>':''}${group('warn',`הרבה יותר מהרגיל בצוות, ${dateSpan(from,to)}`,loads,loadRow)}
    ${loads.length?`<p class="muted">הרבה יותר מהרגיל: לפחות פי 1.5 מהאמצע של הצוות, פער של יותר ממשמרת אחת, ולפחות ${extraPerWeek} שעות פער לכל שבוע בתקופה. כוננות עם שינה לא נספרת כאן.</p>`:''}
    ${approved.length?`<details${params?.get('exceptions')==='approved'?' open':''}><summary>חריגות שאושרו · ${approved.length}</summary>${group('approved','הלוח נשאר כמו שתוכנן',approved,breakRow)}</details>`:''}</section>${renderSolutions(account,context,params,kept)}`
  }

  // What can be done about one exception. Each answer shows its whole effect before the button that makes it.
  function renderSolutions(account,context,params,kept){
    const kind=params?.get('solve')
    if(!['stretch','rest','load'].includes(kind))return ''
    const personId=params.get('person')||'',start=Number(params.get('start'))||0
    const found=workspace.solutions(account.id,context,{kind,personId,start}),close='/workload?'+esc(String(new URLSearchParams(kept)))+'#exceptions'
    const frame=(title,body)=>`<dialog open class="panel shift-dialog exception-solutions" id="solutions" aria-labelledby="solutions-title">
    <div class="shift-dialog-heading"><h2 id="solutions-title" tabindex="-1" autofocus>${title}</h2><a class="dialog-close" href="${close}" data-shift-close aria-label="סגירת הפתרונות"></a></div>${body}</dialog>`
    if(!found)return frame('החריגה כבר לא קיימת','<p>הלוח השתנה, ואין מה לפתור כאן.</p>')
    const {exception,person,usual,options}=found,value=number=>`<bdi>${hours.format(number)}</bdi>`
    const clock=time=>new Date(time).toISOString().slice(0,16)
    const what=kind==='stretch'?`${value(exception.length/3600000)} שעות ברצף`:kind==='rest'?exception.length?`רק ${value(exception.length/3600000)} שעות מנוחה`:'אין מנוחה בין משמרות':
      exception.measures.map(({key,hours:amount})=>`${value(amount)} ${key==='night'?'שעות פעילות בלילה':'שעות פעילות'}`).join(' · ')
    const changed=(before,after)=>Math.abs(before-after)<0.01?value(after):`${value(before)} ← <strong>${value(after)}</strong>`
    const effect=({person,before,after,stretch})=>`<tr><th scope="row">${displayName(person)}</th>${stretch?`<td>${changed(stretch[0]/3600000,stretch[1]/3600000)}</td>`:''}<td>${changed(before.active,after.active)}</td><td>${changed(before.night,after.night)}</td></tr>`
    const when=shift=>timeSpan(clock(shift.start),clock(shift.stop)),task=shift=>`<strong>${esc(shift.task.title)}</strong>`,name=displayName(person)
    // Two people who change places at the same hours read best as one line.
    const move=({shift,back,other})=>!other?`${task(shift)} · ${when(shift)}<br>המשמרת יורדת מ${name}, והמקום נשאר פנוי`:
      !back?`${task(shift)} · ${when(shift)}<br>${displayName(other)} במקום ${name}`:
        back.start===shift.start&&back.stop===shift.stop?`${when(shift)}<br>${displayName(other)} ב${task(shift)}, ${name} ב${task(back)}`:
          `${task(shift)} · ${when(shift)}<br>${displayName(other)} במקום ${name}<br>${task(back)} · ${when(back)}<br>${name} במקום ${displayName(other)}`
    const titleOf=(swaps,opens)=>{
      if(opens)return 'לא לאשר ולהשאיר מקום ריק'
      const traded=swaps.filter(item=>item.back).length
      if(swaps.length===1)return traded?'החלפה בין שניים':'העברת משמרת'
      return traded===swaps.length?`${traded} החלפות`:traded?`${swaps.length} שינויים במשמרות`:`העברת ${swaps.length} משמרות`
    }
    // Not approving means an empty place, so that comes first. A trade is the other way out.
    const answers=[...options.filter(option=>option.opens),...options.filter(option=>!option.opens)].map(({swaps,effects,done,opens,token})=>`<li><h3>${!opens&&kind!=='load'?'במקום זה: ':''}${titleOf(swaps,opens)}${token===options[0].token&&kind==='load'&&done?' <span class="status approved">מומלץ</span>':''}</h3>
      <ul>${swaps.map(item=>`<li>${move(item)}</li>`).join('')}</ul>
      <table class="workspace-hours"><thead><tr><th scope="col">לפני ← אחרי</th>${effects[0].stretch?`<th scope="col">${kind==='stretch'?'הרצף בזמן הזה':'רצף ארוך ביותר'}</th>`:''}<th scope="col">שעות פעילות</th><th scope="col">שעות לילה</th></tr></thead><tbody>${effects.map(effect).join('')}</tbody></table>
      <p>${opens?`<strong class="workspace-staffing-gap">${swaps.length===1?'מקום אחד יישאר ריק':`${swaps.length} מקומות יישארו ריקים`} בלוח, וצריך להשלים ${swaps.length===1?'בו':'בהם'} חייל.</strong> תכנון אוטומטי לא יחזיר לשם את ${name}.`:done?'החריגה נפתרת, בלי מקום פנוי חדש ובלי חריגה אצל מישהו אחר.':'זה מקטין את החריגה, אבל לא פותר אותה עד הסוף.'}</p>
      <form method="post" action="/workload/solve">${[...kept,['kind',kind],['person',personId],['start',start]].map(([key,text])=>`<input type="hidden" name="${key}" value="${esc(text)}">`).join('')}<button class="${opens||kind==='load'?'primary':''}" name="token" value="${token}">${opens?'לא לאשר, להשאיר ריק':'לבצע את השינוי'}</button></form></li>`).join('')
    const replaced=options.some(option=>!option.opens)
    return frame(`${displayName(person)}: ${what}`,`${replaced?'':`<p>${kind==='load'?'לא נמצאה החלפה שמקטינה את הפער בלי ליצור חריגה אצל מישהו אחר.':'לא נמצא מי שיכול להחליף בלי ליצור חריגה חדשה. לפעמים אורך אחר למשמרות, במסך <a href="/tasks">משימות</a>, או אדם נוסף בצוות עוזרים.'}${options.length?' אפשר לסגור ולאשר את החריגה, או להשאיר מקום ריק:':' הלוח נשאר כמו שהוא.'}</p>`}
    ${options.length?`<ol class="solution-list">${answers}</ol><p class="muted">שום דבר לא משתנה עד שלוחצים.${usual?` השעות הן מ־3 שבועות. הרגיל בצוות: ${value(usual.active)} שעות פעילות ו־${value(usual.night)} שעות לילה.`:''} מי שהמשמרות שלו משתנות יקבל התראה, והשינוי יישמר כשיבוץ ידני.</p>`:''}`)
  }

  function renderWorkload(account,context,params){
    const custom=params?.get('mode')==='range'
    const period=calendarPeriod(custom?null:params)
    const teams=context.role==='owner'?workspace.teams():[]
    const team=teams.find(item=>`team-${item.id}`===params?.get('scope'))
    const scope=team?`team-${team.id}`:'all'
    const personal=context.role==='employee'
    const from=parseDateInput(params?.get('from')),to=parseDateInput(params?.get('to'))
    const invalid=custom&&(!from||params.get('to')?.trim()&&!to||to&&to<from)
    const first=custom&&!invalid?from:period.start.toISOString().slice(0,10)
    let last=custom&&!invalid?to:period.end.toISOString().slice(0,10)
    const inScope=item=>!team||item.team_id===team.id
    if(!last){
      last=first
      for(const task of workspace.tasks(context,first).filter(inScope))if(task.end_date>last)last=task.end_date
      for(const event of workspace.eventAssignments(context,first,'9999-12-31',personal?account.id:null).filter(inScope)){
        const finish=new Date(Date.parse(event.end_at+'Z')-1).toISOString().slice(0,10)
        if(finish>last)last=finish
      }
    }
    const controls=workloadControls(params,period,teams,scope,first,last,invalid)
    if(invalid)return controls+'<p class="formError" role="alert">יש לבחור תאריך התחלה תקין. תאריך הסיום, אם הוזן, חייב להיות באותו יום או אחריו.</p>'
    const {entries,maximum,totalHours,standbyHours,teamsWithoutStaff,covered,needed,open,oneShift}=workloadTotals(workspace,account,context,first,last,team)
    const track=(day,night,extra,max,sleep=0)=>`<span class="workload-track" aria-hidden="true"><i style="width:${day/max*100}%"></i><i class="night" style="width:${night/max*100}%"></i><i class="extra" style="width:${extra/max*100}%"></i><i class="sleep" style="width:${sleep/max*100}%"></i></span>`
    const byTeam=new Map()
    for(const total of entries){
      const id=total.person.team_id
      if(!byTeam.has(id))byTeam.set(id,{name:total.person.team_name,members:[],hours:0,night:0,extra:0,sleep:0})
      const group=byTeam.get(id)
      group.members.push(total)
      group.hours+=total.hours
      group.night+=total.night-total.eventNight
      group.extra+=total.eventHours
      group.sleep+=total.standby
    }
    const groups=[...byTeam.values()]
    const largest=groups.reduce((max,group)=>Math.max(max,group.hours),1)
    const hasEvents=groups.some(group=>group.extra>0)
    const split=(total,night,extra,max,sleep)=>track(Math.max(0,total-night-extra-sleep),night,extra,max,sleep)
    const teamIcon=`<svg class="wl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1a6.5 5 0 0 1 13 0v1M16 5a3.5 3.5 0 0 1 0 6.5M18 15q3.5 1 3.5 5"/></svg>`
    const detailId=total=>`load-${total.person.team_id}-${esc(total.person.id)}`
    const breakdown=(total,extra,sleep)=>total.items.size?`<tbody class="wl-breakdown" id="${detailId(total)}" hidden>${[...total.items.values()].sort((a,b)=>b.hours-a.hours).map(item=>
      `<tr><th scope="row">${esc(item.title)}${item.event?' <small>פעילות חד־פעמית</small>':''}</th>
      <td class="wl-bars">${item.event?track(0,0,item.hours,maximum):item.standby?track(0,0,0,maximum,item.standby):track(item.hours-item.night,item.night,0,maximum)}</td>
      <td>${hours.format(item.hours)}</td><td>${hours.format(item.night)}</td>${extra?`<td>${hours.format(item.event?item.hours:0)}</td>`:''}${sleep?`<td>${hours.format(item.standby)}</td>`:''}</tr>`).join('')}</tbody>`:''
    // Absences, activities and people who joined during the period are the usual reasons for a larger gap.
    const outside=new Set([...workspace.approvedAbsences(account.id,context,first,last),...workspace.eventAssignments(context,first,last)].map(item=>item.team_id))
    const duty=personal?new Map():workspace.stretches(context,{team:team?.id??null,from:first,end:last})
    const dutyRows=id=>{
      if(!duty.has(id))return ''
      const {limit,least,members,passed}=duty.get(id),inHours=ms=>`<bdi>${hours.format(ms/3600000)}</bdi>`
      const row=(label,values,bad,note)=>values.length?`<tr${bad?' class="is-uneven"':''}><th scope="row">${label}</th><td>${inHours(Math.min(...values))}</td><td>${inHours(Math.max(...values))}</td><td>${note}</td></tr>`:''
      return row('הרצף הארוך ביותר, כולל כוננות',members.map(member=>member.longest),passed.length,passed.length?`${passed.length===1?'רצף אחד':passed.length+' רצפים'} מעל ${limit/3600000} שעות, כדי שלא יישאר מקום ריק`:`עד ${limit/3600000} שעות, לפי הגבול`)+
        row('החופש הקצר ביותר בין רצפים',members.map(member=>member.off).filter(off=>off!==null),false,`לפחות ${least/3600000} שעות`)
    }
    const balanceTable=(id,members)=>{
      const measures=personal?[]:balanceSummary(members.filter(total=>total.assignable),oneShift.get(id))
      if(!measures.length)return ''
      const value=number=>`<bdi>${hours.format(number)}</bdi>`
      const note=({kind,low,high,even})=>kind==='night'&&!high?`אין משמרות פעילות בין <bdi dir="ltr">${nightStartClock}</bdi> ל־<bdi dir="ltr">${nightEndClock}</bdi>`:
        high-low<0.01?'שווה בין כולם':even?'הפער הוא לכל היותר משמרת אחת':
          'פער גדול ממשמרת אחת'
      const reason=outside.has(id)&&measures.some(item=>!item.even&&item.high-item.low>=0.01)?'<small>בתקופה הזו יש היעדרויות או פעילויות, והן הסיבה הרגילה לפערים.</small>':''
      return `<table class="workspace-hours wl-balance"><caption>איזון בצוות${reason}</caption><thead><tr><th scope="col">מה נבדק</th><th scope="col">הכי מעט לאדם</th><th scope="col">הכי הרבה לאדם</th><th scope="col">הסבר</th></tr></thead>
      <tbody>${measures.map(item=>`<tr${item.even?'':' class="is-uneven"'}><th scope="row">${esc(item.label)}</th><td>${value(item.low)}</td><td>${value(item.high)}</td><td>${note(item)}</td></tr>`).join('')}${dutyRows(id)}</tbody></table>`
    }
    const replanForm=id=>personal||!context.rights?.includes('staff')||!oneShift.has(id)?'':`<details class="wl-replan"><summary>תכנון מחדש של המשמרות הבאות</summary>
      <form method="post" action="/workload/replan"><input type="hidden" name="team" value="${id}">${[...params||[]].filter(([key])=>['mode','date','week','month','scope','from','to'].includes(key)).map(([key,text])=>`<input type="hidden" name="${key}" value="${esc(text)}">`).join('')}
      <p>המערכת תחפש תכנון טוב יותר למשמרות שעוד לא התחילו: פחות מקומות ריקים, פחות חריגות וחלוקה שווה יותר של העומס והלילות. אם השיפור קטן, הלוח יישאר כמו שהוא. שיבוצים ידניים ומשמרות שהתחילו לא ישתנו. מי שהמשמרות שלו ישתנו יקבל התראה.</p>
      ${replans.get(Number(id))?.running?'<p role="status">התכנון מחדש של הצוות רץ עכשיו.</p>':'<button class="primary">לתכנן מחדש</button>'}</form></details>`
    const solvedText={1:'השינוי נשמר בלוח, ומי שהמשמרות שלו השתנו קיבל התראה.',approved:'החריגה אושרה. הלוח נשאר כמו שתוכנן.',undone:'האישור בוטל, והחריגה שוב מחכה להחלטה.'}[params?.get('solved')]
    const solved=solvedText?`<p class="notice" role="status">${solvedText}</p>`:''
    const replanned=replanNotice(params?.get('replan'))
    // One team is open at a time, and only one page of its people is sent.
    const kept=[...params||[]].filter(([key,text])=>text&&['mode','date','week','month','scope','from','to'].includes(key))
    const address=(id,more={})=>`/workload?${esc(String(new URLSearchParams([...kept,...Object.entries({open:id,...more}).filter(([,text])=>text!=='')])))}#load-${id||'teams'}`
    const named=(params?.get('member')||'').trim().slice(0,100)
    const holder=groups.length===1?groups[0]:named?groups.find(group=>group.members.some(total=>matchesName(total.person,named))):null
    const wanted=params?.get('open')??String(holder?.members[0].person.team_id??'')
    const orders={name:['לפי שם',null],most:['הכי הרבה שעות',(a,b)=>b.hours-a.hours],least:['הכי מעט שעות',(a,b)=>a.hours-b.hours],night:['הכי הרבה לילה',(a,b)=>b.night-a.night]}
    const memberPage=(id,all)=>{
      const member=(params?.get('member')||'').trim().slice(0,100),order=Object.hasOwn(orders,params?.get('order')||'')?params.get('order'):'name'
      const found=all.filter(total=>matchesName(total.person,member))
      if(orders[order][1])found.sort(orders[order][1])
      const page=pageOf(found,params?.get('page'))
      return {page,before:all.length>searchFrom?`<form class="list-filters" method="get" action="/workload#load-${id}" data-results="load-people-${id}">${[...kept,['open',id]].map(([key,text])=>`<input type="hidden" name="${key}" value="${esc(text)}">`).join('')}
        ${searchBox({label:'חיפוש בצוות',name:'member',value:member,kind:'load',team:id})}
        <label>סדר<select name="order">${Object.entries(orders).map(([key,[label]])=>`<option value="${key}"${key===order?' selected':''}>${label}</option>`).join('')}</select></label>
        <button>הצגה</button></form>`:'',pager:renderPager(page,to=>address(id,{member,order:order==='name'?'':order,page:to}))}
    }
    // Next to whoever is a whole shift or more away from the middle of an uneven team: why, when the data shows it.
    const reasonsIn=(id,all)=>{
      const pool=all.filter(total=>total.assignable),{low,high}=teamLoad(all),shift=oneShift.get(id)?.all
      if(personal||!shift||pool.length<3||high-low<=shift+0.01)return ()=>''
      const usual=middleOf(pool.map(total=>total.hours)),why=loadReasons(workspace,account,context,first,last,id)
      return total=>{
        const text=total.assignable&&Math.abs(total.hours-usual)>=shift-0.01?why({person:total.person,hours:total.hours,usual}):''
        return text&&`<small class="wl-why">${esc(text)}</small>`
      }
    }
    const assigned=groups.map(group=>{
      const {name,members:all,hours:sum,night,extra,sleep}=group,id=all[0].person.team_id
      const open=personal||wanted===String(id)
      const {page,before,pager}=personal?{page:pageOf(all,1),before:'',pager:''}:memberPage(id,all)
      const members=page.items,reason=open?reasonsIn(id,all):null
      const count=all.length===1?'אדם אחד':all.length+' אנשים'
      const heading=`<span class="wl-name">${teamIcon}<strong>${esc(name||'ללא שיוך')}</strong>${personal?'':`<small>${count}</small>`}</span>
        ${!totalHours?'':personal?`${split(sum,night,extra,largest,sleep)}<span class="wl-total"><bdi>${hours.format(sum)}</bdi> שעות</span>`:teamFigures(all)}`
      return `<section class="workload-team ${teamTone(id)}" id="load-${id}">
      ${personal?`<div class="wl-disclosure">${heading}</div>`:`<a class="wl-disclosure" href="${address(open?'':id)}" aria-expanded="${open}">${heading}<span class="wl-toggle" aria-hidden="true"></span></a>`}
      ${!open?'':`${before}<div class="list-results" id="load-people-${id}" data-partial>${pager||page.total!==all.length?renderCount(page):''}
      <div class="wl-table${all.length>pageSize?' is-long':''}"><table class="workspace-hours" aria-label="פירוט שעות · ${esc(name||'ללא שיוך')}">
        <thead><tr><th scope="col">שם</th><th scope="col" class="wl-bars">חלוקת שעות</th><th scope="col">סה״כ שעות</th><th scope="col">מתוכן לילה <small>(<bdi dir="ltr">${nightHours}</bdi>)</small></th>${extra?'<th scope="col">מתוכן חד־פעמיות</th>':''}${sleep?'<th scope="col">מתוכן כוננות עם שינה</th>':''}</tr></thead>
        ${members.map(total=>`<tbody><tr${total.items.size?' class="wl-person"':''}><th scope="row">${total.items.size?`<button type="button" class="wl-expand" aria-expanded="false" aria-controls="${detailId(total)}" aria-label="חלוקה לפי משימות · ${displayName(total.person)}"></button>`:''}${displayName(total.person)}${reason(total)}</th>
          <td class="wl-bars">${split(total.hours,total.night-total.eventNight,total.eventHours,maximum,total.standby)}</td>
          <td><bdi>${hours.format(total.hours)}</bdi></td><td>${hours.format(total.night)}</td>${extra?`<td>${hours.format(total.eventHours)}</td>`:''}${sleep?`<td>${hours.format(total.standby)}</td>`:''}</tr></tbody>${breakdown(total,extra,sleep)}`).join('')}
      </table></div>${pager}</div>${balanceTable(id,all)?`<div class="wl-table">${balanceTable(id,all)}</div>`:''}
      ${replanForm(id)}`}
    </section>`
    }).join('')
    const planned=workspace.tasks(context,first,last).filter(inScope)
      .map(task=>({task,hours:taskMinutesInPeriod(task,first,last)/60}))
    const plannedMaximum=planned.reduce((max,item)=>Math.max(max,item.hours),1)
    const rows=planned.map(({task,hours:duration})=>
      `<tr><th scope="row">${esc(task.title)}</th><td>${esc(task.team_name)}</td><td class="wl-bars">${track(duration,0,0,plannedMaximum)}</td><td>${hours.format(duration)}</td></tr>`).join('')
    const assignedCount=new Set(entries.filter(total=>total.hours>0).map(total=>total.person.id)).size
    const calendar=custom?'':esc('/calendar?'+new URLSearchParams({mode:period.mode,date:first,...team?{scope}:{}}))
    const summary=personal||!totalHours&&!needed?'':workloadSummary({groups,open,covered,needed,participants:assignedCount,calendar})
    return `<div class="wl-report">
    ${controls}${replanned}${solved}${personal?'':renderExceptions(account,context,params,team)}
    ${summary}
    <section class="wl-results">
      <div class="wl-heading"><h2>${personal?'השעות שלי':'עומסים לפי צוות'}</h2>
        ${totalHours&&!personal?'<p class="wl-hint">לחיצה על שם מציגה את השעות בכל משימה.</p>':''}${totalHours?`<div class="workload-legend"><span>שעות יום</span><span>שעות לילה</span>${hasEvents?'<span>פעילות חד־פעמית</span>':''}${standbyHours?'<span class="sleep">כוננות עם שינה</span>':''}</div>`:
            '<p class="wl-empty">אין שיבוצים בתקופה שנבחרה</p>'}
      </div>
      ${groups.length>1&&!personal?`<form class="people-search wl-search" method="get" action="/workload#load-teams">${kept.map(([key,text])=>`<input type="hidden" name="${key}" value="${esc(text)}">`).join('')}
        ${searchBox({label:'חיפוש אדם בכל הצוותים',name:'member',kind:'load',placeholder:'שתי אותיות מספיקות'})}<button>חיפוש</button></form>`:''}
      ${!personal&&teamsWithoutStaff.size?`<p class="workspace-staffing-gap">אין עובדים לשיבוץ בצוותים הבאים: ${[...teamsWithoutStaff].map(esc).join(', ')}.</p>`:''}
      <div class="wl-teams" id="load-teams"${personal?'':' data-partial'}>${assigned}</div>
    </section>
    ${rows?`<details class="wl-planned">
      <summary class="wl-disclosure"><strong>שעות משימות מתוכננות</strong><span class="wl-toggle" aria-hidden="true"></span></summary>
      <div class="wl-table"><table class="workspace-hours"><thead><tr><th scope="col">משימה</th><th scope="col">צוות</th><th scope="col" class="wl-bars">חלוקת שעות</th><th scope="col">שעות מתוכננות</th></tr></thead><tbody>${rows}</tbody></table></div></details>`:''}
  </div>`
  }

  function replanNotice(id) {
    const job=[...replans.values()].find(job=>job.id===id)
    if(!job)return ''
    if(job.running)return `<p class="notice" role="status" data-replanning="${job.id}"><span class="planning" aria-hidden="true"></span>מתכננים מחדש את המשמרות. זה יכול לקחת כמה שניות, ואפשר להמשיך לעבוד בינתיים.<noscript> כדי לראות אם הסתיים, רעננו את הדף.</noscript></p>`
    if(job.failed)return '<p class="notice formError" role="alert">התכנון מחדש לא הצליח, ושום דבר לא נשמר. אפשר לנסות שוב.</p>'
    if(job.result===null)return '<p class="notice formError" role="alert">הלוח השתנה בזמן התכנון, ולכן התכנון החדש לא נשמר. אפשר לתכנן שוב.</p>'
    if(typeof job.result==='string')return `<p class="notice formError" role="alert">${esc(job.result)}</p>`
    return `<p class="notice" role="status">התכנון מחדש הסתיים. ${job.result===0?'לא נמצא תכנון שטוב מהקיים במידה שמצדיקה להזיז אנשים, ולכן הלוח נשאר כמו שהוא.':job.result===1?'משמרת אחת השתנתה.':`${job.result} משמרות השתנו.`}</p>`
  }

  return {renderWorkload}
}
