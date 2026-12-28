import { escapeHtml as esc } from '../workspace-layout.mjs'
import { effectSummary, effectWarnings, requestAdvice, requestLabels, requestSteps, roughGaps } from '../rules/wording.mjs'
import { shiftClock } from '../workspace-calendar.mjs'
import { displayName, hours, shortDay } from './format.mjs'
import { clockStamp } from '../words.mjs'
import { icon, recentStamp, teamTone, utcStamp } from '../workspace-ui.mjs'
import { workspacePicker } from '../workspace-inputs.mjs'
import { pageOf, pageSize, renderCount, renderPager } from '../people-lists.mjs'
import { teamOrder } from '../words.mjs'
import { decides, decisionRole, mayDecide } from '../request-decisions.mjs'

// Leave requests and what approving each of them would do.
export function requestPages({workspace}) {
  // What the schedule would look like after an approval, shown before the buttons.
  function renderEffect(effect,warnings){
    if(effect.pending)return '<section class="leave-effect" aria-live="polite"><p>בודק אם יחסרו לוחמים…</p></section>'
    if(effect.failed)return '<section class="leave-effect"><p>הבדיקה אם יחסרו לוחמים לא הצליחה. לפני שהאישור יישמר תיעשה בדיקה נוספת.</p></section>'
    if(effect.blocked)return `<section class="leave-effect has-warning"><h3>אי אפשר לאשר עדיין</h3><p>${esc(effect.blocked)}</p></section>`
    const {gaps,together,names,others,changed}=effect
    const list=texts=>`<ul>${texts.map(text=>`<li>${esc(text)}</li>`).join('')}</ul>`
    const most=Math.max(0,...together.map(gap=>gap.missing))
    const heading=gaps.length?'אזהרה: האישור יגרום לחוסר בלוחמים':warnings.length?'אזהרה: האישור יכביד על הצוות':
      most?`אין חוסר לבד, אבל ${others>1?'צפוי חוסר':most===1?'יחסר לוחם':`יחסרו עד ${most} לוחמים`} אם ${names.length===1?`תאושר אחריה גם הבקשה של ${names[0]}`:`יאושרו גם הבקשות של ${names.slice(0,-1).join(', ')} ו${names.at(-1)}`}`:
      'אם הבקשה תאושר, לא יהיה חוסר'
    const count=others===1?'יש עוד בקשה פתוחה אחת בצוות לאותו זמן':`יש עוד ${others} בקשות פתוחות בצוות לאותו זמן`
    const paragraph=text=>`<p>${esc(text)}</p>`
    const all=!others?'':
      effect.combining?paragraph(`${count}. בודק מה יקרה אם ${others===1?'שתיהן':'כולן'} יאושרו…`):
      effect.unsure?paragraph(`${count}. לא הצלחנו לבדוק מה יקרה אם ${others===1?'שתיהן':'כולן'} יאושרו.`):
      others>1?paragraph(`${count}. ${together.length?`אם כולן יאושרו, ${roughGaps(together)}`:'גם אם כולן יאושרו, לא צפוי חוסר.'}`):
      !together.length?paragraph(`${count}, של ${names[0]}. גם אם היא תאושר אחרי הבקשה הזו, לא יהיה חוסר.`):
      // With places already listed above, the second list waits for a click.
      gaps.length?`${paragraph(`${count}, של ${names[0]}.`)}<details><summary>מה יחסר אם תאושר גם היא</summary>${list(effectWarnings({gaps:together,worse:[]}))}</details>`:
      `${paragraph(`${count}. אם תאושר הבקשה הזו ואחריה הבקשה של ${names[0]}, יהיה חוסר:`)}${list(effectWarnings({gaps:together,worse:[]}))}`
    // Each part answers one question: where a place stays empty, who rests less, and who fills in.
    const when=({starts,stops})=>{
      const [from,to]=[starts,stops].map(value=>new Date(value).toISOString().slice(0,10))
      return `<span>${shortDay.format(new Date(from+'T12:00Z'))}</span> <bdi dir="ltr">${shiftClock(starts,from)}–${stops-starts>86400000?shortDay.format(new Date(to+'T12:00Z'))+' ':''}${shiftClock(stops,from)}</bdi>`
    }
    const {tired=[],swaps=[],uneven}=effect
    const parts=[
      gaps.length?`<h4>מקומות שיישארו ריקים</h4><ul class="effect-rows">${gaps.slice(0,5).map(gap=>`<li><strong>${esc(gap.title)}</strong> ${when(gap)} <em>${gap.missing===1?'חסר לוחם אחד':`חסרים ${gap.missing} לוחמים`}</em></li>`).join('')}</ul>${gaps.length>5?`<p>ועוד ${gaps.length-5} משמרות עם חוסר.</p>`:''}`:'',
      tired.length?`<h4>פחות מנוחה</h4><p>${tired.length===1?'לוחם אחד יהיה':`${tired.length} לוחמים יהיו`} עד ${hours.format(Math.max(...tired.map(({hours})=>hours)))} שעות ברצף. הרגיל בצוות הוא עד ${hours.format(effect.longest)}.</p><p class="muted">${tired.map(({name})=>esc(name)).join(', ')}</p>`:'',
      uneven?`<h4>עומס פחות מאוזן</h4><p>הפער בין חברי הצוות יגיע ל־${hours.format(uneven[0])} שעות בשבוע, במקום ${hours.format(uneven[1])}.</p>`:''
    ].join('')
    const moved=changed===1?'משמרת אחת תשתנה':`${changed} משמרות ישתנו`
    const cover=swaps.length?`<details><summary>מי מחליף${changed?` · ${moved} בלוח`:''}</summary><ul class="effect-rows">${swaps.map(swap=>`<li><strong>${esc(swap.title)}</strong> ${when(swap)} <span>${esc(swap.who)}</span></li>`).join('')}</ul></details>`:
      `<p>${esc(effect.replacements)}</p>${changed?`<p class="muted">${moved} בלוח של הצוות.</p>`:''}`
    return `<section class="leave-effect${warnings.length?' has-warning':most?' has-caution':''}"><h3>${esc(heading)}${effect.updating?' <small>מתעדכן…</small>':''}</h3>
    ${parts}${all}${cover}</section>`
  }

  // A leave stamp as the row shows it: the day first, then the hour.
  const leaveDay=new Intl.DateTimeFormat('he-IL',{weekday:'short',day:'numeric',month:'numeric',timeZone:'UTC'})

  function leavePoint(label,stamp,now){
    const [day,time]=clockStamp(stamp).split('T'),far=Math.abs(Date.parse(day)-Date.parse(now.slice(0,10)))>180*86400000
    return `<span class="leave-point"><small>${label}</small> <strong>${leaveDay.format(new Date(day+'T12:00Z'))}${far?'.'+day.slice(0,4):''}</strong> <bdi>${time}</bdi></span>`
  }

  function untilLeave(r,now){
    if(r.returns_at<=now)return 'הסתיימה'
    if(r.leaves_at<=now)return r.status==='approved'?'ביציאה עכשיו':'מועד היציאה הגיע'
    const days=Math.round((Date.parse(r.leaves_at.slice(0,10))-Date.parse(now.slice(0,10)))/86400000)
    if(days>2)return `בעוד ${days} ימים`
    if(days)return days===1?'מחר':'בעוד יומיים'
    const left=Math.floor((Date.parse(r.leaves_at+'Z')-Date.parse(now+'Z'))/3600000)
    return left<1?'בעוד פחות משעה':left===1?'היום, בעוד שעה':left===2?'היום, בעוד שעתיים':`היום, בעוד ${left} שעות`
  }

  // What the schedule holds for the person once their leave was cancelled or ended early.
  function afterCancel(r,moved){
    const steps=workspace.history(r.id),last=steps.at(-1)
    if(!['cancelled','shortened'].includes(last?.action))return ''
    // The hours that were freed: all of the leave, or what was left of it when it ended early.
    const [from,until]=[last.action==='cancelled'?r.leaves_at:r.returns_at,last.action==='cancelled'?r.returns_at:last.asked_until].map(stamp=>Date.parse(stamp+'Z'))
    const own=workspace.savedShifts({role:'owner'},{person:r.account_id}).filter(shift=>shift.start<until&&shift.stop>from)
    const day=ms=>new Date(ms).toISOString().slice(0,10)
    const name=esc(r.first_name+' '+r.last_name)
    return `<section class="leave-effect" role="status"><h3>${last.action==='cancelled'?'היציאה בוטלה':'היציאה הסתיימה'}${moved?' והלוח עודכן':''}</h3>
    <p>${moved?moved===1?'משמרת אחת השתנתה.':`${moved} משמרות השתנו.`:'אף משמרת לא השתנתה.'}</p>${own.length?`<h4>המשמרות של ${name} בזמן שהתפנה</h4>
    <ul class="effect-rows">${own.slice(0,8).map(shift=>`<li><strong>${esc(shift.task.title)}</strong> <span>${shortDay.format(new Date(day(shift.start)+'T12:00Z'))}</span> <bdi dir="ltr">${shiftClock(shift.start,day(shift.start))}–${shiftClock(shift.stop,day(shift.start))}</bdi></li>`).join('')}</ul>${own.length>8?`<p>ועוד ${own.length-8} משמרות.</p>`:''}`:
      `<p>כרגע אין ל${name} משמרות בזמן שהתפנה, כי לא נמצאה משמרת שכדאי להעביר בלי לפגוע במנוחה או באיזון. אפשר לשבץ ידנית בלוח, או לתכנן מחדש את הצוות במסך <a href="/workload">חלוקת עומסים</a>.</p>`}
    <p><a href="/calendar?mode=day&amp;date=${day(from)}">לפתוח את היום הזה בלוח הזמנים</a></p></section>`
  }

  const requestFilters=[['all','הכל'],['pending','ממתינות'],['approved','מאושרות'],['rejected','נדחו'],['cancelled','בוטלו']]

  const teamPreview=6

  function renderRequests(account,context,params){
    const submit=context.role==='employee'&&context.team?`<details class="panel compose" ${(params?.get('new')||params?.has('reason'))?'open':''}><summary>בקשה חדשה</summary><form method="post" action="/requests">
    <div class="request-when">${workspacePicker({name:'start',label:'תאריך יציאה',kind:'date',value:params?.get('start'),next:'fromTime'})}${workspacePicker({name:'fromTime',label:'שעת יציאה',kind:'time',value:params?.get('fromTime')||'',next:'end'})}</div>
    <div class="request-when">${workspacePicker({name:'end',label:'תאריך חזרה',kind:'date',value:params?.get('end'),next:'toTime'})}${workspacePicker({name:'toTime',label:'שעת חזרה',kind:'time',value:params?.get('toTime')||'',next:'reason'})}</div>
    <label>סיבה לדוגמה<textarea name="reason" maxlength="300" required>${esc(params?.get('reason')||'')}</textarea></label><button class="primary">הגשת בקשה</button></form></details>`:
      context.role==='employee'?'<p class="panel">מנהל ראשי צריך לשייך את החשבון לצוות לפני הגשת בקשה.</p>':''
    const requested=params?.get('filter'),selected=requestFilters.some(([key])=>key===requested)?requested:'all'
    const now=workspace.moment(),isOwner=context.role==='owner'
    const pending=r=>!r.cancelled&&['review','final'].includes(r.status)
    const all=workspace.requests(account.id,context),teamNames=new Map(all.map(r=>[String(r.team_id),r.team_name]))
    const team=isOwner&&teamNames.has(params?.get('team'))?params.get('team'):''
    const matches=r=>selected==='all'||(r.cancelled?selected==='cancelled':selected==='pending'?pending(r):selected==='rejected'?['rejected','rejected_initial'].includes(r.status):selected===r.status)
    const openId=Number(params?.get('open'))
    const visible=all.filter(r=>r.id===openId||matches(r)&&(!team||String(r.team_id)===team))
    const role=r=>decisionRole(context,r),mine=r=>decides(context,r)
    // Soonest first. A request whose time has passed no longer needs a quick answer.
    const soonest=(a,b)=>(a.returns_at<=now)-(b.returns_at<=now)||(a.leaves_at<b.leaves_at?-1:a.leaves_at>b.leaves_at?1:a.id-b.id)
    const groups={mine:[],others:[],ahead:[],past:[]}
    for(const r of [...visible].sort(soonest))groups[mine(r)?'mine':r.returns_at<=now||!pending(r)&&(r.cancelled||r.status!=='approved')?'past':pending(r)?'others':'ahead'].push(r)
    groups.past.sort((a,b)=>a.leaves_at<b.leaves_at?1:a.leaves_at>b.leaves_at?-1:b.id-a.id)
    const byTeam=isOwner&&!team&&params?.get('view')!=='time'&&teamNames.size>1
    const kept={...selected==='all'?{}:{filter:selected},...team?{team}:{},...params?.get('view')==='time'?{view:'time'}:{}}
    const address=more=>`/requests?${esc(String(new URLSearchParams({...kept,...more})))}`
    const row=(r,showTeam)=>{
      const {first,final,own,deputy}=role(r),over=r.returns_at<=now,open=!over&&(first||deputy||final||own)
      const effect=open?workspace.savedEffect(account.id,context,r):null
      const warnings=effect?.token?effectWarnings(effect):[]
      // With a warning, the approval takes a second step in which the warning is confirmed.
      const approval=label=>effect?.blocked?'':effect?.token?`<details class="risky-approval"><summary>${label}</summary><input type="hidden" name="confirmed" value="${effect.token}">
      <p>האישור ישפיע על הצוות כמו שכתוב באזהרה. לאשר בכל זאת?</p><button class="danger" name="decision" value="approve">כן, לאשר בכל זאת</button></details>`:
        `<button class="primary" name="decision" value="approve">${label}</button>`
      const buttons=[
        !over&&(first||deputy)&&context.rights.includes('approve')?approval('אישור סופי'):'',
        !over&&first?'<button name="decision" value="forward"'+(context.rights.includes('approve')?'':' class="primary"')+'>המלצה לאישור והעברה למנהל הראשי</button>':'',
        !over&&own?approval('אישור'):'',
        !over&&final?approval('אישור סופי'):'',
      ].join('')
      // Rejecting has a form of its own, so Enter in the reason field can never approve.
      const review=content=>`<form method="post" action="/requests/review"><input type="hidden" name="requestId" value="${r.id}">${content}</form>`
      const refusal=(first||deputy||final||own)&&context.rights.includes('reject')?`<details class="reject-request"><summary>דחייה</summary>${review(`<label>סיבת הדחייה (לא חובה)<input name="rejection" maxlength="300" autocomplete="off"></label>
      <p class="muted">הסיבה תוצג למגיש הבקשה ולמנהלים.</p><button class="danger" name="decision" value="reject">אישור הדחייה</button>`)}</details>`:''
      const controls=buttons||refusal?`<div class="controls request-decision" data-live="decision">${buttons?review(`<div class="controls">${buttons}</div>`):''}${refusal}</div>`:''
      const cancel=!r.cancelled&&r.account_id===account.id&&['review','final','approved'].includes(r.status)&&!(over&&r.status==='approved')?`<form method="post" action="/requests/cancel"><input type="hidden" name="requestId" value="${r.id}"><button>${r.status==='approved'&&r.leaves_at<now?'חזרתי מוקדם, אפשר לשבץ אותי מעכשיו':'ביטול בקשה'}</button></form>`:''
      // Taking back a leave that was approved says first what will happen, because the person already counts on it.
      const under=r.leaves_at<now,takeBack=workspace.mayCancel(context,r)?`<details class="cancel-leave"><summary>${under?'סיום היציאה עכשיו':'ביטול היציאה'}</summary><form method="post" action="/requests/cancel"><input type="hidden" name="requestId" value="${r.id}">
      <p>${under?'הזמן שכבר עבר יישאר רשום, ומעכשיו אפשר יהיה לשבץ':'היציאה תוסר מהלוח, ואפשר יהיה שוב לשבץ בזמן הזה'} את ${esc(r.first_name)} ${esc(r.last_name)}. אם צריך להזיז משמרות, הלוח יתעדכן מיד, ומי שהמשמרות שלו ישתנו יקבל הודעה.</p>
      <label>סיבה (לא חובה, תוצג בהודעה)<input name="why" maxlength="300" autocomplete="off"></label><button class="danger">${under?'כן, לסיים עכשיו':'כן, לבטל את היציאה'}</button></form></details>`:''
      const steps=workspace.history(r.id),advice=r.cancelled||over?null:requestAdvice(r.status,steps)
      const history=requestSteps(steps).map(step=>`<li>${esc(step.text)} · <bdi>${utcStamp(step.at)}</bdi></li>`).join('')
      const next=workspace.waitingFor(r)
      const waiting=!next||mine(r)?'':`<p class="request-waiting">${!next.length?'לצוות אין כרגע מנהל שיטפל בבקשה.':`ממתינה עכשיו ל${r.status==='final'?'אישור הסופי':'החלטה'} של <strong>${next.map(displayName).join(' או ')}</strong>`}</p>`
      const shift=workspace.startedShiftDuring(r),stops=shift&&new Date(shift.stop).toISOString()
      const onDuty=shift?`<p class="request-waiting">בזמן היציאה יש משמרת שכבר התחילה ולא תשתנה: <strong>${esc(shift.task.title)}</strong>, עד <bdi>${shiftClock(shift.stop,stops.slice(0,10))}</bdi>.</p>`:''
      const status=r.cancelled?'cancelled':r.status
      const short=effect&&effectSummary(effect)
      const result=short?`<span class="request-effect ${short.tone}" data-live="summary"${effect.pending||effect.updating||effect.combining?' data-waiting':''}>${esc(short.text)}</span>`:''
      // What the team's manager thinks and what approving would do are what the decision rests on, so both show without opening the row.
      const adviceLine=advice?`<span class="request-advice${advice.by?'':' is-missing'}">${advice.by?icon('approved'):''}<strong>${advice.text}</strong>${advice.by?` <span>${esc(advice.by)}</span> <small>${recentStamp(advice.at,now)}</small>`:''}</span>`:''
      const soon=mine(r)&&!over&&Date.parse(r.leaves_at+'Z')-Date.parse(now+'Z')<=2*86400000
      const ended=r.cancelled||['rejected','rejected_initial'].includes(r.status)
      const opened=r.id===openId||groups.mine.length===1&&groups.mine[0]===r
      return `<li class="${teamTone(r.team_id)}"><article class="request" id="request-${r.id}"><details class="request-card"${opened?' open':''}><summary class="request-row">
      <span class="request-dates">${leavePoint('יציאה',r.leaves_at,now)} ${leavePoint('חזרה',r.returns_at,now)}</span>
      <span class="request-who"><strong>${esc(r.first_name)} ${esc(r.last_name)}</strong>${showTeam?` <span class="team-chip ${teamTone(r.team_id)}">${esc(r.team_name)}</span>`:''}${ended?'':`<small class="request-until${soon?' is-soon':''}">${untilLeave(r,now)}</small>`}</span>
      <span class="request-basis">${mine(r)&&!over&&(adviceLine||result)?'':`<span class="status ${status==='rejected_initial'?'rejected':status}">${requestLabels[status]}</span>`}${adviceLine}${result}</span></summary>
      <div class="request-body">${r.id===openId&&params?.get('done')==='cancelled'?afterCancel(r,Number(params.get('moved'))):''}<p class="request-reason"><span>סיבה:</span> ${esc(r.reason)}</p>${r.rejection?`<p class="request-rejection"><strong>${r.cancelled?'סיבת הביטול':'סיבת הדחייה'}:</strong> ${esc(r.rejection)}</p>`:''}${onDuty}${waiting}${effect?`<div data-live="effect">${renderEffect(effect,warnings)}</div>`:''}${history?`<details><summary>היסטוריית החלטות</summary><ol>${history}</ol></details>`:''}${controls}${cancel}${takeBack}</div></details></article></li>`
    }
    const titles={mine:'מחכות לאישור שלך',others:context.role==='employee'?'מחכות להחלטה':'מחכות להחלטה של אחרים',ahead:'מאושרות, עוד לא הסתיימו'}
    // Teams show the nearest requests. The rest open in the list of that team.
    const nearest=(items,id)=>{
      const shown=items.slice(0,teamPreview),asked=items.find(r=>r.id===openId)
      if(asked&&!shown.includes(asked))shown.push(asked)
      return `<ul class="request-list is-cards">${shown.map(r=>row(r,true)).join('')}</ul>${items.length>shown.length?`<p class="request-more"><a href="${address({team:id})}">ועוד ${items.length-shown.length} בקשות שמחכות, לכל הבקשות של הצוות</a></p>`:''}`
    }
    const paged=(kind,showTeam)=>{
      const items=groups[kind],at=items.findIndex(r=>r.id===openId)
      const page=pageOf(items,at<0?params?.get(kind):Math.floor(at/pageSize)+1)
      return `${page.pages>1?renderCount(page,'בקשות'):''}<ul class="request-list${kind==='mine'?' is-cards':''}">${page.items.map(r=>row(r,showTeam)).join('')}</ul>${renderPager(page,to=>address({[kind]:to}))}`
    }
    // The teams follow the order of their nearest waiting request.
    const teamSections=()=>[...new Set(groups.mine.map(r=>r.team_id))].map(id=>{
      const own=groups.mine.filter(r=>r.team_id===id)
      return `<section class="request-team ${teamTone(id)}" aria-labelledby="request-team-${id}"><h3 id="request-team-${id}">${esc(teamNames.get(String(id)))} <small>${own.length===1?'בקשה אחת':`${own.length} בקשות`}</small></h3>${nearest(own,id)}</section>`
    }).join('')
    const showTeam=isOwner&&!team
    // The number on top counts everything that waits, also when a filter hides a part of it.
    const waiting=all.filter(mine),perTeam=[...new Set([...waiting].sort(soonest).map(r=>r.team_id))]
    const headline=!mayDecide(context)?'':waiting.length?`<div class="request-waiting-count"><strong>${waiting.length}</strong><div><h2>${waiting.length===1?'בקשה אחת מחכה לאישור שלך':'בקשות מחכות לאישור שלך'}</h2>
    ${isOwner&&perTeam.length>1?`<p>${perTeam.map(id=>`<a class="team-chip ${teamTone(id)}" href="/requests${byTeam?'':'?view=team'}#request-team-${id}">${esc(teamNames.get(String(id)))} · ${waiting.filter(r=>r.team_id===id).length}</a>`).join(' ')}</p>`:''}
    ${groups.mine.length<waiting.length?'<p><a href="/requests">להציג את כולן</a></p>':''}</div></div>`:'<p class="request-none">אין בקשות שמחכות לאישור שלך.</p>'
    // What needs no decision here stays apart from what does, behind one line. Employees follow their own requests, so theirs stay open.
    const apart=kind=>{
      if(!groups[kind].length)return ''
      const open=!mayDecide(context)||params?.has(kind)||groups[kind].some(r=>r.id===openId)||selected===(kind==='ahead'?'approved':'pending')&&!groups.mine.length
      return `<details class="panel request-past"${open?' open':''}><summary>${titles[kind]} · ${groups[kind].length}</summary><div id="requests-${kind}" data-partial>${paged(kind,showTeam)}</div></details>`
    }
    const decide=!groups.mine.length?'':byTeam?teamSections():`<section class="request-mine" id="requests-mine" data-partial aria-label="${titles.mine}">${paged('mine',showTeam)}</section>`
    const current=decide+apart('others')+apart('ahead')
    const pastOpen=['rejected','cancelled'].includes(selected)||params?.has('past')||groups.past.some(r=>r.id===openId)
    const past=groups.past.length?`<details class="panel request-past"${pastOpen?' open':''}><summary>נדחו, בוטלו והסתיימו · ${groups.past.length}</summary><div id="requests-past" data-partial>${paged('past',showTeam)}</div></details>`:''
    const scope=isOwner&&teamNames.size>1?`<form class="request-scope" method="get" action="/requests" data-auto-submit>${selected==='all'?'':`<input type="hidden" name="filter" value="${selected}">`}
    <label>צוות<select name="team"><option value="">כל הצוותים</option>${[...teamNames].sort((a,b)=>teamOrder(a[1],b[1])).map(([id,name])=>`<option value="${id}"${id===team?' selected':''}>${esc(name)}</option>`).join('')}</select></label>
    ${team?'':`<label>תצוגה<select name="view"><option value="team">לפי צוות</option><option value="time"${byTeam?'':' selected'}>לפי זמן, כל הצוותים יחד</option></select></label>`}<button>הצגה</button></form>`:''
    const links={...kept};delete links.filter
    return `${submit}<div class="request-toolbar"><nav class="view-modes workspace-request-filters" aria-label="סינון בקשות">${requestFilters.map(([key,label])=>
      `<a href="/requests?${esc(String(new URLSearchParams({filter:key,...links})))}"${key===selected?' aria-current="true"':''}>${label}</a>`).join('')}</nav>${scope}</div>${headline}${current||(past&&pastOpen||selected==='all'&&!team&&headline?'':'<p class="panel empty">אין בקשות פתוחות בתצוגה.</p>')}${past}`
  }

  return {renderRequests}
}
