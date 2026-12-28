import { escapeHtml as esc } from '../workspace-layout.mjs'
import { dateSpan, teamTone } from '../workspace-ui.mjs'
import { shiftClock } from '../workspace-calendar.mjs'

// Open places above the calendar, with their reasons.
export function gapPages({workspace}) {
  // Tells a manager why places are open and which changes would close them. The changes are only offered.
  function renderGaps(context,params) {
    if(!context.rights.includes('staff'))return ''
    const requested=params?.get('scope')
    if(requested==='personal')return ''
    const teams=workspace.openPlaces().filter(row=>context.role==='owner'?!/^team-/.test(requested)||requested===`team-${row.team_id}`:row.team_id===context.team?.team_id)
    const back=new URLSearchParams([...params||[]].filter(([name])=>['mode','scope','date','week','month','from','to'].includes(name)))
    const long=[...workspace.passedLimits(context)].filter(([id,{passed}])=>passed.length&&(context.role!=='owner'||!/^team-/.test(requested)||requested==='team-'+id))
    if(!teams.length&&!long.length)return ''
    const count=row=>row.missing===1?'חסר מקום אחד':`חסרים ${row.missing} מקומות`
    const link=row=>{
      const query=new URLSearchParams(back)
      query.set('why',row.team_id)
      return '/calendar?'+esc(String(query))
    }
    const chosen=teams.find(row=>params?.get('why')===String(row.team_id))
    const longs=new Map(long),names=new Map([...teams.map(row=>[row.team_id,row.team_name]),...long.map(([id,{passed}])=>[id,passed[0].person.team_name])])
    const mayOpen=context.role==='owner'||context.rights.includes('workload')
    const line=([id,name])=>{
      const row=teams.find(row=>row.team_id===id),{limit,passed=[]}=longs.get(id)||{}
      const stretches=passed.length&&`${passed.length===1?'רצף אחד':passed.length+' רצפים'} של יותר מ־${limit/3600000} שעות`
      return `<li><span class="team-chip ${teamTone(id)}">${esc(name)}</span>${row?`<span><strong class="line-gap">${count(row)}</strong> במשמרות הקרובות</span> <a href="${link(row)}">למה, ומה יסגור את זה?</a>`:''}
      ${stretches?`<span>${stretches}</span>${mayOpen?` <a href="/workload${context.role==='owner'?`?scope=team-${id}`:''}#exceptions">מי, ומה אפשר לעשות?</a>`:''}`:''}</li>`
    }
    return `<section class="panel gap-advice" aria-label="מקומות פנויים"><ul>${[...names].map(line).join('')}</ul></section>`+
      (chosen?renderGapReasons(chosen,count(chosen),'/calendar?'+esc(String(back))):'')
  }

  // Opens above the calendar, which stays in place behind it.
  function renderGapReasons(row,count,closeUrl){
    const found=workspace.explainGaps(row.team_id)
    if(!found)return ''
    const {gap,team,why,options}=found
    const doing=[[why.busy,'במשמרת אחרת באותו זמן'],[why.resting,'פחות מ־8 שעות לפני משמרת פעילה או אחריה'],[why.timeOff,'בזמן חופש אחרי רצף במשימות'],[why.absent,'בהיעדרות מאושרת'],[why.activity,'בפעילות']]
      .filter(([n])=>n).map(([n,text])=>`<li><b>${n===1?'אחד':n}</b> ${text}</li>`).join('')
    const result=option=>option.places?`יישארו ${option.places} מתוך ${found.places}`:'סוגר את כל החוסרים'
    const names=list=>list.map(task=>`<a href="/tasks?edit=${task.id}#task-editor">${esc(task.title)}</a>`).join(', ')
    const offers=options.map(option=>`<li><span>${option.kind==='people'?`<a href="/people">${option.extra===1?'עובד אחד נוסף':option.extra+' עובדים נוספים'}</a> בצוות`:option.kind==='sleep'?`אם אפשר לישון ב: ${names(option.tasks)}, מסמנים זאת במשימה`:
      `משמרות של עד ${option.hours} שעות ב: ${names(option.tasks)}`} · <strong>${result(option)}</strong></span></li>`).join('')
    return `<dialog open class="panel shift-dialog gap-reasons" id="gaps" aria-labelledby="gaps-title">
    <div class="shift-dialog-heading"><h2 id="gaps-title" tabindex="-1" autofocus>${esc(row.team_name)}: ${count}</h2><a class="dialog-close" href="${closeUrl}" data-shift-close aria-label="סגירת ההסבר"></a></div>
    <h3>למה חסר</h3><p>המקום הפנוי הראשון הוא ב״${esc(gap.title)}״, ${dateSpan(gap.date)}, <bdi dir="ltr">${shiftClock(gap.starts,gap.date)}–${shiftClock(gap.stops,gap.date)}</bdi>. מתוך ${team} אנשים בצוות:</p><ul>${doing}</ul>
    <h3>מה יסגור את זה</h3>${offers?`<p>${options.some(option=>!option.places)?'אפשר לבחור אחת מהאפשרויות. ':''}שום דבר לא ישתנה בלי שתשנו אותו.</p><ul class="gap-options">${offers}</ul><p class="muted">בדקנו כל אפשרות על השיבוץ עד ${dateSpan(found.until)}.</p>`:'<p>תוספת של עד 6 עובדים או משמרות ארוכות יותר לא מקטינות את החוסר. כדאי לבדוק היעדרויות, פעילויות ושיבוצים ידניים בזמן הזה.</p>'}</dialog>`
  }

  return {renderGaps}
}
