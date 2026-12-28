import { escapeHtml as esc } from '../workspace-layout.mjs'
import { teamTone, timeSpan } from '../workspace-ui.mjs'
import { rankStaff } from '../event-ranking.mjs'
import { dateTimeFields, displayName, optionFor } from './format.mjs'
import { personField } from '../people-lists.mjs'

// One-time activities and the people invited to them.
export function eventPages({workspace}) {
  function renderReplacements(proposal,params){
    const clock=value=>new Date(value).toISOString().slice(0,16)
    const {rows,others,afterReply,changed,token}=proposal
    return `<section class="panel" id="replacements" aria-labelledby="replacements-title"><h2 id="replacements-title">אישור החלפה במשמרות</h2>
    ${changed?'<p class="formError" role="alert">הלוח השתנה מאז ההצעה הקודמת. בדקו את ההצעה המעודכנת.</p>':''}
    <p>${afterReply?'כדי להשתתף בפעילות, העובד יוחלף במשמרות האלה לאחר שיאשר את הזימון. המחליף ייקבע סופית באותו רגע.':'כדי לשבץ לפעילות, המשמרות האלה ישתנו:'}</p>
    <ul>${rows.map(row=>`<li><strong>${esc(row.title)}</strong> · ${timeSpan(clock(row.starts),clock(row.stops))}<br>
      יוצא מהמשמרת: ${row.out.map(esc).join(', ')} · ${row.in.length?'מחליף: '+row.in.map(esc).join(', '):'אין מחליף'}
      ${row.missing?`<strong class="workspace-staffing-gap">חסרים לשיבוץ: ${row.missing}</strong>`:''}</li>`).join('')}</ul>
    ${others?`<p>כדי לשמור על איזון ומנוחה, ישתנו גם ${others===1?'משמרת עתידית אחת':others+' משמרות עתידיות'}.</p>`:''}
    <form method="post" action="${params.has('out')?'/events/replace':'/events'}">${[...params].filter(([name])=>name!=='replace').map(([name,value])=>
        `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`).join('')}
      <button class="primary" name="replace" value="${token}">אישור ההחלפה ושליחת זימונים</button> <a href="/events${params.get('draft')?'?draft='+encodeURIComponent(params.get('draft')):''}">ביטול</a></form></section>`
  }

  const mayReplace=context=>context.rights.includes('createEvent')||context.rights.includes('fillEvent')

  // Who can take a place in an activity, the most suitable first.
  function replacementOptions(context,event){
    const ranked=rankStaff(workspace,context.accountId,new URLSearchParams({team:event.team_id,start:event.start_at.slice(0,10),end:event.end_at.slice(0,10),fromTime:event.start_at.slice(11),toTime:event.end_at.slice(11)}))||[]
    const names=new Map(workspace.roster(context.role==='employee'?{...context,role:'manager'}:context).map(p=>[p.id,p])),inside=new Set(workspace.eventPeople(event.id).map(p=>p.id))
    return ranked.filter(p=>!inside.has(p.id)&&(!p.reason||p.movable)&&names.has(p.id))
      .map(p=>optionFor(names.get(p.id),` · ${p.movable?'משובץ למשמרת, אפשר עם החלפה':'פנוי'} · ${p.hours} שעות`))
  }

  function renderEvents(context,params,proposal){
    const replacements=proposal?renderReplacements(proposal,params):''
    const queue=workspace.staffingQueue(context)
    const draft=queue.find(s=>String(s.id)===params?.get('draft'))
    if(draft)params=new URLSearchParams(params)
    if(draft)for(const [key,value] of Object.entries({title:draft.title,team:draft.team_id,needed:draft.needed,start:draft.start_at.slice(0,10),end:draft.end_at.slice(0,10),fromTime:draft.start_at.slice(11),toTime:draft.end_at.slice(11)}))params.set(key,value)
    const waiting=queue.map(s=>`<article class="panel task-card event-waiting"><div class="record-main"><h2>${esc(s.title)} <span class="status review">ממתינה לשיבוץ</span></h2>
    <p><span class="team-chip ${teamTone(s.team_id)}">${esc(s.team_name)}</span> ${timeSpan(s.start_at,s.end_at)} · נדרשים ${s.needed}</p></div>
    <div class="record-actions"><a class="btn primary" href="/events?draft=${s.id}">בחירת משתתפים</a>
    ${context.role==='owner'?`<form method="post" action="/events/dismiss"><button name="draft" value="${s.id}">ביטול הבקשה</button></form>`:''}</div></article>`).join('')
    const editable=context.rights.includes(draft?'fillEvent':'createEvent')
    const teams=context.role==='owner'?workspace.teams():context.team?[{id:context.team.team_id,name:context.team.team_name}]:[]
    const options=teams.map(team=>`<option value="${team.id}"${String(team.id)===params?.get('team')?' selected':''}>${esc(team.name)}</option>`).join('')
    const employees=workspace.roster(context).filter(p=>p.role==='employee')
    const picked=params?.getAll('participant')||[],mandatory=params?.getAll('mandatory')||[]
    // The browser adds the other people of the team when it asks who suits the chosen hours.
    const candidate=p=>`<div class="candidate" data-team="${p.team_id}">
      <label><input type="checkbox" name="participant" value="${esc(p.id)}"${picked.includes(p.id)?' checked':''}> <span>${displayName(p)}${p.deputy?' · סגן':''}</span></label>
      <label><input type="checkbox" name="mandatory" value="${esc(p.id)}"${mandatory.includes(p.id)?' checked':''}> חובה</label>
      <div class="rank"><meter min="0" max="100" value="0"></meter><span></span></div></div>`
    const audience=`<input type="hidden" name="audience" value="selected">
    <label>כמות נדרשת<input name="needed" type="number" min="1" required value="${esc(params?.get('needed')||'1')}"></label>
    ${draft?`<input name="draft" type="hidden" value="${draft.id}">`:context.role==='owner'?'<button type="submit" hidden disabled></button><button type="submit" name="send" value="1">העברת השיבוץ למנהל הצוות</button>':''}
    ${!draft&&context.role!=='owner'?`${workspace.owners().map((p,_,all)=>`<label class="invite-chief"><input type="checkbox" name="inviteOwner" value="${esc(p.id)}"${params?.getAll('inviteOwner').includes(p.id)?' checked':''}> זימון ${all.length>1?displayName(p)+' (מנהל ראשי)':'המנהל הראשי'} כחלק מהכמות הנדרשת</label>`).join('')}
      <p>המוזמנים יוכלו לאשר או לדחות. רק מי שאישר ייספר במצבת המשתתפים.</p>`:''}
    <div class="controls"><button type="button" data-fill>השלמה לפי המלצות</button><button type="button" data-all>כל הצוות</button><button type="button" data-clear>ניקוי בחירה</button></div>
    <p class="muted">ציון גבוה מציין עומס נמוך יחסית לצוות בשבעת הימים שלפני הפעילות. השלמה אוטומטית שומרת על בחירות קיימות.${context.rights.includes('staff')?' אפשר לבחור גם עובד שמשובץ למשמרת. לפני השמירה יוצג מי יחליף אותו.':''}</p>
    <p role="status" data-count></p>
    <fieldset data-invitees hidden><legend>בחירת משתתפים</legend>
    <label data-candidate-search hidden>חיפוש לפי שם<input type="search" maxlength="100" autocomplete="off"></label><p class="list-count" data-candidate-count role="status"></p>
    <template>${candidate({id:'',first_name:'',last_name:'',team_id:''})}</template><div class="candidates">${employees.filter(p=>picked.includes(p.id)||mandatory.includes(p.id)).map(candidate).join('')}</div>
    <button type="button" data-candidate-more hidden>הצגת עוד</button>
    </fieldset><p>הזימון יופיע בלוח האישי ובהתראות של המשתתפים בלבד.</p>`
    const form=editable&&teams.length?`<details class="panel compose"${params?.has('title')?' open':''}><summary>פעילות חדשה</summary><form method="post" action="/events"><label>שם הפעילות<input name="title" maxlength="100" value="${esc(params?.get('title')||'')}" required></label><label>צוות<select name="team">${options}</select></label>${dateTimeFields(params)}${audience}<button type="submit" class="primary" data-publish disabled>אישור ושליחת זימונים</button></form></details>`:''
    const responseSummary=event=>{
      const replies=workspace.eventResponses(event.id)
      const names=event.participants?.split(', ')||[]
      if(!replies.length)return names.length>4?{fold:`<details><summary>${names.length} משתתפים</summary><p>${esc(event.participants)}</p></details>`}:{text:`<p>משתתפים · ${esc(event.participants||'כל הצוות')}</p>`}
      const accepted=replies.filter(p=>p.status==='accepted').length
      const rejected=replies.filter(p=>p.status==='declined').length
      const labels={pending:'ממתין למענה',accepted:'השתתפות אושרה',declined:'הזימון נדחה'}
      return {text:`<p>אישרו ${accepted} מתוך ${event.needed} · ממתינים למענה ${replies.length-accepted-rejected} · דחו ${rejected}</p>
      ${rejected?`<p class="workspace-staffing-gap">חסרים ${rejected} משתתפים בעקבות דחייה</p>`:''}`,fold:`<details><summary>מעקב אחר הזימונים</summary><ul>${replies.map(p=>`<li>${displayName(p)} · ${labels[p.status]}</li>`).join('')}</ul></details>`}
    }
    const at=workspace.moment()
    const replaceForm=event=>{
      const taking=mayReplace(context)&&event.start_at>at?workspace.eventPeople(event.id):[]
      if(!taking.length)return ''
      const choices=replacementOptions(context,event)
      if(!choices.length)return '<p class="muted">אין כרגע מחליף פנוי בצוות לפעילות הזאת.</p>'
      return `<details class="event-replace"><summary>החלפת משתתף</summary><form method="post" action="/events/replace"><input type="hidden" name="eventId" value="${event.id}">
      <label>מי יוצא<select name="out">${taking.map(p=>`<option value="${esc(p.id)}">${displayName(p)}${p.status==='declined'?' · דחה את הזימון':''}</option>`).join('')}</select></label>
      ${personField({label:'מי נכנס (שעות בשבוע שלפני הפעילות)',name:'in',kind:'replacement',event:event.id,required:true,options:choices})}
      <button class="primary">החלפה</button></form></details>`
    }
    const card=event=>{
      const {text='',fold=''}=responseSummary(event),folds=fold+replaceForm(event)
      return `<article class="panel task-card"><div class="record-main"><h2>${esc(event.title)}</h2><p><span class="team-chip ${teamTone(event.team_id)}">${esc(event.team_name)}</span> ${timeSpan(event.start_at,event.end_at)}</p>${text}${event.required_names?`<p>חובה · ${esc(event.required_names)}</p>`:''}${folds?`<div class="event-folds">${folds}</div>`:''}</div>
    <div class="record-actions">${context.rights.includes('cancelEvent')&&event.end_at>at?`<details><summary>${event.start_at<at?'סיום עכשיו':'הסרה'}</summary><form method="post" action="/events/cancel"><input type="hidden" name="eventId" value="${event.id}"><button class="danger solid">${event.start_at<at?'אישור סיום הפעילות עכשיו':'אישור הסרת הפעילות'}</button></form></details>`:''}</div></article>`
    }
    // What is ahead comes first. Activities that ended stay behind one line.
    const all=workspace.events(context.role==='employee'?{...context,role:'manager'}:context),ahead=all.filter(event=>event.end_at>at),ended=all.filter(event=>event.end_at<=at).reverse()
    return replacements+form+waiting+(ahead.map(card).join('')||(waiting?'':'<p class="panel empty">אין פעילויות חד־פעמיות קרובות.</p>'))+
      (ended.length?`<details class="panel events-ended"><summary>הסתיימו · ${ended.length}</summary>${ended.slice(0,30).map(card).join('')}${ended.length>30?`<p class="muted">מוצגות 30 הפעילויות האחרונות.</p>`:''}</details>`:'')
  }

  return {mayReplace, replacementOptions, renderEvents}
}
