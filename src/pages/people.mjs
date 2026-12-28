import { displayRole, escapeHtml as esc, previewOptions, roleLabels as roles } from '../workspace-layout.mjs'
import { avatar, displayName, optionFor, profileUrl } from './format.mjs'
import { findOptions, matchesName, offerRows, pageOf, pageSize, personField, renderCount, renderPager, searchBox, searchFrom } from '../people-lists.mjs'
import { staffingPool } from '../schedule.mjs'
import { pilotInviteLink } from '../pilot-views.mjs'
import { groups, keys } from '../permissions.mjs'
import { teamTone, utcStamp } from '../workspace-ui.mjs'

// Teams, their people, permissions and the profile of one person.
export function peoplePages({pilot, workspace, mayReplace, replacementOptions}) {
  function membershipForm(p,teams){
    const transfer=p.team_id!=null
    const options=teams.map(team=>`<option value="${team.id}"${team.id===p.team_id?' selected':''}>${esc(team.name)}</option>`).join('')
    if(!options)return '<p>צריך ליצור צוות לפני השיוך.</p>'
    return `<form method="post" action="${transfer?'/people/transfer':'/people/assign'}"><input type="hidden" name="accountId" value="${esc(p.id)}">
    ${transfer?`<input type="hidden" name="previousTeam" value="${p.team_id}"><input type="hidden" name="previousRole" value="${p.role}">`:''}
    <label>צוות יעד<select name="team">${options}</select></label><label>תפקיד<select name="role"><option value="employee">עובד</option><option value="manager"${p.role==='manager'?' selected':''}>מנהל צוות</option></select></label>
    <button class="primary">${transfer?'שמירת שינוי שיוך':'שיוך לצוות'}</button></form>`
  }

  function teamActions(team,count,confirmId){
    const deleteButton=count?'<button type="button" class="danger" disabled>מחיקת צוות</button><p class="muted">כדי למחוק את הצוות, העבירו תחילה את חברי הצוות.</p>':
      `<form method="get" action="/people#team-${team.id}"><button class="danger" name="confirmTeam" value="${team.id}">מחיקת צוות</button></form>`
    const confirmation=`<section class="task-delete-confirm" aria-labelledby="team-delete-${team.id}"><strong id="team-delete-${team.id}">למחוק את ״${esc(team.name)}״?</strong>
    <p>הצוות, המשימות והפעילויות שלו יוסרו מהתצוגות הפעילות. אפשר לשחזר את הצוות מהארכיון.</p><form method="post" action="/people/teams/archive"><input type="hidden" name="teamId" value="${team.id}"><button class="danger">אישור מחיקת צוות</button><a class="btn" href="/people#team-${team.id}">ביטול</a></form></section>`
    return `<details class="team-settings"${confirmId===String(team.id)?' open':''}><summary>ניהול צוות</summary><form method="post" action="/people/teams/rename"><input type="hidden" name="teamId" value="${team.id}"><label>שם צוות<input name="name" value="${esc(team.name)}" maxlength="80" required></label><button>שמירת שם הצוות</button></form>
    ${!count&&confirmId===String(team.id)?confirmation:deleteButton}</details>`
  }

  function managerOptions(account,team,people,ownerLed){
    const members=people.filter(p=>p.team_id===team.id),direct=ownerLed.find(p=>p.led_team===team.id),leader=direct||members.find(p=>p.role==='manager')
    return [{id:'',name:leader?'הסרת המינוי':'בחירת מנהל'},
      ...direct?[optionFor(direct,' · מנהל ראשי',true)]:[],
      ...ownerLed.some(p=>p.id===account.id)?[]:[optionFor(account,' · מנהל ראשי (אני)')],
      ...members.map(p=>optionFor(p,p.deputy?' · סגן':'',p===leader)),
      ...people.filter(p=>p.team_id==null).map(p=>optionFor(p,' · ללא שיוך'))]
  }

  const deputyOptions=(team,people)=>[{id:'',name:'ללא סגן'},...people.filter(p=>p.team_id===team.id&&p.role==='employee').map(p=>optionFor(p,'',Boolean(p.deputy)))]

  // Sample employees have no login, so they cannot run the organization.
  const ownerOptions=people=>people.filter(p=>!pilot||pilot.login(p.id)).map(p=>optionFor(p,p.team_name?' · '+p.team_name:''))

  // Matches for a field that searches a long list. Each kind follows the rights of the form it belongs to.
  function findPeople(account,context,params){
    const kind=params.get('kind'),text=(params.get('q')||'').slice(0,100)
    if(kind==='preview')return account.switchable?findOptions(previewOptions(account),text):null
    if(kind==='replacement'){
      const event=workspace.events(context.role==='employee'?{...context,role:'manager'}:context).find(item=>String(item.id)===params.get('event'))
      return event&&mayReplace(context)?findOptions(replacementOptions(context,event),text):null
    }
    // The search boxes offer only the people that the page itself shows to this account.
    if(kind==='person'||kind==='load'){
      if(kind==='load'&&context.role!=='owner'&&!context.rights.includes('workload'))return null
      if(text.trim().length<2)return []
      const inside=params.get('team'),scope=kind==='load'?/^team-(\d+)$/.exec(params.get('scope')||'')?.[1]:'',only=inside||scope,roster=workspace.roster(context)
      const people=(kind==='load'?staffingPool(roster):roster).filter(p=>(p.team_id!=null||kind==='person')&&(!only||String(p.team_id)===only))
      const kept=[...params].filter(([key,value])=>value&&['mode','date','week','month','scope','from','to'].includes(key))
      const teams=kind==='load'||inside?[]:context.role==='owner'?workspace.teams():context.team?[{id:context.team.team_id,name:context.team.team_name}]:[]
      return offerRows([...teams.map(item=>({name:item.name,note:'צוות',href:`/people?openTeam=${item.id}#team-${item.id}`})),
        ...people.map(p=>{
          const name=`${p.first_name} ${p.last_name}`
          return {name,note:inside?'':p.team_name||'ללא שיוך',href:kind==='person'?'/profile?id='+encodeURIComponent(p.id):`/workload?${new URLSearchParams([...kept,['open',p.team_id],['member',name]])}#load-${p.team_id}`}
        })],text)
    }
    if(kind==='owner')return context.role==='owner'?findOptions(ownerOptions(workspace.roster(context)),text):null
    const team=workspace.teams().find(item=>String(item.id)===params.get('team'))
    if(context.role!=='owner'||!team)return null
    const people=workspace.roster(context)
    return kind==='manager'?findOptions(managerOptions(account,team,people,workspace.ownerLed()),text):kind==='deputy'?findOptions(deputyOptions(team,people),text):null
  }

  function renderDirectory(account,context,params){
    const isOwner=context.role==='owner'
    const teams=isOwner?workspace.teams():context.team?[{id:context.team.team_id,name:context.team.team_name}]:[]
    const people=workspace.roster(context),ownerLed=workspace.ownerLed()
    const query=(params?.get('q')||'').trim().slice(0,100),lower=query.toLocaleLowerCase('he-IL'),confirmId=params?.get('confirmTeam')
    const retryPerson=params?.get('transferPerson')
    const matches=p=>matchesName(p,lower)
    // One team is open at a time, and only its people are sent.
    const wanted=people.find(p=>p.id===retryPerson)?.team_id??(confirmId||params?.get('openTeam')||(teams.length===1?teams[0].id:''))
    const opened=teams.find(team=>String(team.id)===String(wanted))
    const showsAbsence=isOwner||context.role==='manager'
    const at=workspace.moment(),now=Date.parse(at+'Z')
    const away=new Set(showsAbsence?workspace.approvedAbsences(account.id,context,at.slice(0,10),at.slice(0,10)).filter(row=>row.starts<=now&&row.stops>now).map(row=>row.account_id):[])
    const card=(p,style='')=>{
      const content=`${avatar(p)}<span><strong>${displayName(p)}</strong><small class="org-role">${displayRole(p)}${lower&&p.team_name?' · '+esc(p.team_name):''}</small></span>${away.has(p.id)?'<span class="status away">בהיעדרות</span>':''}`
      if(!isOwner||p.team_id==null)return `<a class="org-person org-profile-link ${style}" href="${profileUrl(p.id)}">${content}<span class="org-profile-arrow go" aria-hidden="true"></span></a>`
      const destinations=teams.filter(team=>team.id!==p.team_id)
      const open=retryPerson===p.id?' open':''
      return `<details class="org-person-actions ${style}"${open}><summary class="org-person">${content}<span class="org-profile-arrow" aria-hidden="true"></span></summary>
      <div class="org-person-options"><a class="org-action" href="${profileUrl(p.id)}">פרופיל</a>
      <a class="org-action" href="${profileUrl(p.id)}&confirm=remove#remove">הסרה מהארגון</a>
      <details${open}><summary class="org-action">העברה למסגרת אחרת</summary>${destinations.length?`<form method="post" action="/people/transfer-inline">
        <input type="hidden" name="accountId" value="${esc(p.id)}">
        <input type="hidden" name="previousTeam" value="${p.team_id}">
        <input type="hidden" name="previousRole" value="${esc(p.role)}">
        <label>צוות יעד<select name="team" required><option value="">בחירת צוות</option>${destinations.map(team=>`<option value="${team.id}">${esc(team.name)}</option>`).join('')}</select></label>
        <p class="muted">ההעברה משנה את צוות העובד. משימות הצוות הקודם נשארות משויכות אליו.</p>
        <button class="primary">אישור העברה</button>
      </form>`:'<p>יש ליצור צוות נוסף כדי להעביר אליו אנשים.</p>'}</details></div></details>`
    }
    const checklist=(team,person,leadRights,deputy=false)=>{
      const selected=workspace.context(person.id).rights
      const available=deputy?leadRights.filter(k=>k!=='delegate'):keys
      const title=deputy?'סגן':'מנהל'
      const active=params?.get('member')===person.id
      return `<details class="rights-list"${active?' open':''}><summary>${title} · ${displayName(person)} <small>${selected.length} מתוך ${available.length}</small></summary>
      <form method="post" action="/people/permissions">
        <input type="hidden" name="team" value="${team.id}"><input type="hidden" name="accountId" value="${esc(person.id)}">
        <input type="hidden" name="target" value="${deputy?'deputy':'manager'}">
        <div class="controls"><button type="button" data-rights="all">בחירת הכול</button><button type="button" data-rights="none">ניקוי בחירה</button></div>
        ${groups.map(([heading,items])=>`<fieldset><legend>${heading}</legend>${Object.entries(items).filter(([k])=>!deputy||k!=='delegate').map(([k,label])=>
            `<label><input type="checkbox" name="right" value="${k}"${selected.includes(k)?' checked':''}${available.includes(k)?'':' disabled'}>${label}${available.includes(k)?'':' · חסום למנהל'}</label>`).join('')}</fieldset>`).join('')}
        <button class="primary" type="submit">אישור ושמירת הרשאות</button>
      </form></details>`
    }
    const permissions=isOwner||context.role==='manager'?`<div class="authority-bar">
    ${pilot&&isOwner&&teams.length?pilotInviteLink(pilot.codes(account.space)):''}<button type="button" class="primary" data-open-access aria-haspopup="dialog" aria-controls="access-dialog">האצלת סמכויות</button>
    <span>ניהול הרשאות לפי מסגרת ותפקיד</span></div>
    <dialog id="access-dialog" aria-labelledby="access-title"${params?.get('panel')==='permissions'?' data-open':''}>
      <div class="access-heading"><h2 id="access-title">האצלת סמכויות</h2><button type="button" data-close-access>סגירה</button></div>
      <p>בחרו אדם וסמנו את הפעולות המותרות לו. ביטול הרשאה למנהל מסיר אותה גם מהסגן. השינויים ייכנסו לתוקף לאחר השמירה.</p>
      ${params?.get('saved')==='1'?'<p role="status">ההרשאות עודכנו</p>':''}
      ${teams.map(team=>{
          const direct=ownerLed.find(p=>p.led_team===team.id)
          const manager=direct||people.find(p=>p.team_id===team.id&&p.role==='manager')
          const deputy=people.find(p=>p.team_id===team.id&&p.deputy)
          const allowed=manager?workspace.context(manager.id).rights:[]
          return `<section class="panel"><h3>${esc(team.name)}</h3>
          ${!manager?'<p>טרם מונה מנהל</p>':direct?`<p>בניהול ישיר של המנהל הראשי · ${displayName(direct)}. כל ההרשאות פעילות.</p>`:isOwner?checklist(team,manager,allowed):`<p>הרשאות פעילות למנהל · ${allowed.length} מתוך ${keys.length}</p>`}
          ${!deputy?'<p>טרם מונה סגן</p>':manager&&(isOwner||allowed.includes('delegate'))?checklist(team,deputy,allowed,true):'<p>נדרשת הרשאת האצלה מהמנהל הראשי.</p>'}
          ${isOwner?`<a href="/people?openTeam=${team.id}#team-${team.id}">ניהול מינויים במסגרת</a>`:''}</section>`
        }).join('')||'<p>אין מסגרות פעילות.</p>'}
    </dialog>`:''
    const memberList=team=>{
      const members=people.filter(p=>p.team_id===team.id)
      const member=(params?.get('member')||'').trim().slice(0,100),show=showsAbsence&&['here','away'].includes(params?.get('show'))?params.get('show'):''
      const found=members.filter(p=>matchesName(p,member)&&(!show||away.has(p.id)===(show==='away')))
      const retried=found.findIndex(p=>p.id===retryPerson)
      const page=pageOf(found,retried<0?params?.get('page'):Math.floor(retried/pageSize)+1)
      const href=to=>`/people?${esc(String(new URLSearchParams({openTeam:team.id,...member?{member}:{},...show?{show}:{},page:to})))}#team-${team.id}`
      const long=members.length>pageSize
      return `${members.length>searchFrom||members.some(p=>away.has(p.id))?`<form class="list-filters" method="get" action="/people#team-${team.id}" data-results="members-${team.id}"><input type="hidden" name="openTeam" value="${team.id}">
        ${searchBox({label:'חיפוש בצוות',name:'member',value:member,kind:'person',team:team.id})}
        ${showsAbsence?`<label>מי מוצג<select name="show">${[['','כל החברים'],['here','בלי היעדרות כרגע'],['away','בהיעדרות כרגע']].map(([key,label])=>`<option value="${key}"${show===key?' selected':''}>${label}</option>`).join('')}</select></label>`:''}
        <button>חיפוש</button></form>`:''}
      <div id="members-${team.id}" class="list-results" data-partial>${long||member||show?renderCount(page):''}
        <ul class="org-members${long?' is-long':''}">${page.items.map(p=>`<li>${card(p)}</li>`).join('')}</ul>${renderPager(page,href)}</div>`
    }
    const teamCard=team=>{
      const members=people.filter(p=>p.team_id===team.id),direct=ownerLed.find(p=>p.led_team===team.id),size=members.length+(direct?1:0),leader=direct||members.find(p=>p.role==='manager')
      const deputy=members.find(p=>p.deputy),open=team===opened
      const content=()=>{
        const slot=(person,role,style)=>person?card(person,style):`<div class="org-vacant ${style}"><strong>${role}</strong><small>טרם מונה</small></div>`
        const managerControl=isOwner?`<details class="lead-control"><summary>${leader?'החלפת מנהל מסגרת':'מינוי מנהל מסגרת'}</summary>
      <form method="post" action="/people/manager">
        <input type="hidden" name="team" value="${team.id}"><input type="hidden" name="previousManager" value="${esc(leader?.id||'')}">
        ${personField({label:'מנהל המסגרת',name:'accountId',kind:'manager',team:team.id,required:!leader,options:managerOptions(account,team,people,ownerLed)})}
        <small>${direct?'בהחלפה הניהול הישיר שלך בצוות יסתיים. ':leader?'בהחלפה המנהל הנוכחי חוזר לצוות כעובד והרשאות האישור מתבטלות. ':''}מינוי הסגן למנהל יפנה את תפקיד הסגן.</small>
        <button class="primary">שמירת מינוי</button>
      </form></details>`:''
        const appointment=isOwner?`<details class="deputy-control"><summary>${deputy?'שינוי מינוי הסגן':'מינוי סגן'}</summary>
      <form method="post" action="/people/deputy"><input type="hidden" name="team" value="${team.id}">
        ${personField({label:'סגן מנהל הצוות',name:'accountId',kind:'deputy',team:team.id,options:deputyOptions(team,people)})}
        <button>שמירה</button></form></details>`:''
        const finalSay=leader&&workspace.canApprove(leader.id)
        const delegation=isOwner&&leader&&!direct?`<form class="final-say" method="post" action="/people/approval"><input type="hidden" name="team" value="${team.id}"><input type="hidden" name="accountId" value="${esc(leader.id)}">
        <p><strong>אישור סופי של בקשות יציאה: ${finalSay?'מואצל למנהל הצוות':'רק אצלך'}</strong><small>${finalSay?`האישור של ${displayName(leader)} סופי. אליך מגיעה רק התראה עם כל הפרטים.`:`בקשות מגיעות אליך להחלטה רק אחרי המלצה לאישור של ${displayName(leader)}.`}</small></p>
        <button name="enabled" value="${finalSay?0:1}"${finalSay?'':' class="primary"'}>${finalSay?'ביטול ההאצלה':'האצלת אישור סופי'}</button></form>`:''
        return `<div class="org-team-content"><div class="org-command"><div>${slot(leader,'מנהל צוות','org-lead')}${managerControl}</div><div>${slot(deputy,'סגן מנהל הצוות','org-deputy')}${appointment}</div></div>
        ${delegation}${isOwner?teamActions(team,members.length,confirmId):''}${memberList(team)}</div>`
      }
      return `<li id="team-${team.id}" class="panel org-team task-record ${teamTone(team.id)}${open?' is-open':''}"><a class="org-team-head" href="/people?openTeam=${open?0:team.id}#team-${team.id}" aria-expanded="${open}"><span><strong>${esc(team.name)}</strong><small>${leader?'מנהל · '+displayName(leader):'טרם מונה מנהל'}</small><small>${deputy?'סגן · '+displayName(deputy):'טרם מונה סגן'}</small></span><small>${size===1?'אדם אחד בצוות':size.toLocaleString('he-IL')+' חברי צוות'}</small></a>${open?content():''}</li>`
    }
    const cards=teams.filter(team=>!lower||team===opened||team.name.toLocaleLowerCase('he-IL').includes(lower)).map(teamCard).join('')
    // A search over all teams gives one list, with the team beside each name.
    const found=lower?pageOf(people.filter(p=>p.team_id!=null&&matches(p)),params?.get('page')):null
    const results=found?.total?`<section class="panel people-results" id="people-results" data-partial><h2>תוצאות החיפוש</h2>${renderCount(found)}
    <ul class="org-members${found.pages>1?' is-long':''}">${found.items.map(p=>`<li>${card(p)}</li>`).join('')}</ul>${renderPager(found,to=>`/people?${esc(String(new URLSearchParams({q:query,page:to})))}`)}</section>`:''
    const tree=results+(cards?`<ul class="people-tree org-teams" id="teams" data-partial>${cards}</ul>`:results?'':`<p class="panel empty">${query?'לא נמצאו אנשים או צוותים שתואמים לחיפוש.':isOwner?'אין צוותים. אפשר ליצור צוות בניהול השיוכים.':'החשבון שלך עדיין לא משויך לצוות.'}</p>`)
    const search=teams.length?`<form class="people-search" method="get" action="/people">${searchBox({label:'חיפוש לפי שם או צוות',name:'q',value:query,kind:'person',placeholder:'שתי אותיות מספיקות'})}<button>חיפוש</button>${query?'<a class="btn" href="/people">ניקוי</a>':''}</form>`:''
    if(!isOwner)return `<div class="people-toolbar">${search}${permissions}</div>${tree}`
    const waiting=pageOf(people.filter(p=>p.team_id==null&&matches(p)),params?.get('waiting'))
    const pending=waiting.items.map(p=>`<article class="account-row"><a href="${profileUrl(p.id)}">${displayName(p)}</a>${membershipForm(p,teams)}</article>`).join('')
    const archives=workspace.archivedTeams().map(team=>`<article class="account-row"><strong>${esc(team.name)}</strong><form method="post" action="/people/teams/restore"><input type="hidden" name="teamId" value="${team.id}"><button>שחזור צוות</button></form></article>`).join('')
    const owners=workspace.owners()
    const removed=workspace.removedPeople().map(p=>`<article class="account-row person-row"><a href="${profileUrl(p.id)}">${displayName(p)}</a><span>תאריך ההסרה <bdi>${utcStamp(p.removed_at)}</bdi></span>${restoreForm(p)}</article>`).join('')
    return `<div class="people-toolbar">${search}${permissions}</div><div class="people-tree">${owners.map(p=>card(p,'panel org-root')).join('')}</div>
    ${ownerLed.some(p=>p.id===account.id)?'':`<details class="panel own-team"><summary>פתיחת צוות בניהולי</summary>
      <p>לאנשים שכפופים ישירות אליך, בלי מנהל צוות ביניכם. אפשר למנות בצוות סגן ולתת לו הרשאות, ליצור משימות ולוח, ולאשר בקשות ישירות. הגישה שלך לכל שאר הצוותים לא משתנה. המערכת לא תשבץ אותך למשמרות.</p>
      <form method="post" action="/people/teams"><input type="hidden" name="lead" value="1"><label>שם הצוות<input name="name" maxlength="80" required></label><button class="primary">פתיחת הצוות</button></form>
      <p class="muted">כדי לנהל ישירות צוות שכבר קיים, פותחים אותו ובוחרים בך תחת ״מינוי מנהל מסגרת״.</p></details>`}${tree}
    ${ownerControls(owners,people)}
    <details class="panel"${query&&waiting.total||params?.has('waiting')?' open':''}><summary>ניהול צוותים ושיוכים</summary><form method="post" action="/people/teams"><label>שם צוות חדש<input name="name" maxlength="80" required></label><button>יצירת צוות</button></form>
    <h2>חשבונות ללא שיוך</h2>${pending?`<div id="waiting" data-partial>${waiting.pages>1?renderCount(waiting):''}${pending}${renderPager(waiting,to=>`/people?${esc(String(new URLSearchParams({...query?{q:query}:{},waiting:to})))}`)}</div>`:'<p>אין חשבונות ללא שיוך בתצוגה.</p>'}</details>${archives?`<details class="panel"><summary>ארכיון צוותים</summary>${archives}</details>`:''}${removed?`<details class="panel"><summary>אנשים שהוסרו מהארגון</summary>
      <p class="muted">אין להם גישה למערכת. אחרי שחזור יש לשייך את האדם מחדש לצוות.</p>${removed}</details>`:''}`
  }

  const restoreForm=p=>`<form method="post" action="/people/restore"><input type="hidden" name="accountId" value="${esc(p.id)}"><button>שחזור גישה</button></form>`

  function ownerControls(owners,people){
    const candidates=ownerOptions(people)
    const changes=workspace.ownerChanges()
    return `<details class="panel" id="owners"><summary>מנהלים ראשיים</summary>
    <p>למנהל ראשי יש גישה מלאה לכל הצוותים, כולל הסרת אנשים ושינוי המנהלים הראשיים.</p>
    ${candidates.length?`<form method="post" action="/people/owners/appoint">${personField({label:'מינוי מנהל ראשי',name:'accountId',kind:'owner',required:true,options:[{id:'',name:'בחירת אדם'},...candidates]})}
      <label class="check"><input type="checkbox" name="transfer" value="1"> להעביר את התפקיד ולבטל את המינוי שלי</label>
      <small>האדם שימונה יצא מהצוות הנוכחי שלו ובקשות היציאה הפתוחות שלו ייסגרו. מי שמעביר את התפקיד ומנהל צוות בעצמו, נשאר מנהל הצוות הזה.</small><button class="primary">שמירת המינוי</button></form>`:
        '<p>כדי למנות מנהל ראשי נוסף, הזמינו קודם את האדם לארגון.</p>'}
    ${owners.length>1?owners.map(p=>`<div class="account-row person-row"><span>${displayName(p)}</span><form method="post" action="/people/owners/release"><input type="hidden" name="accountId" value="${esc(p.id)}"><button class="danger">ביטול המינוי</button></form></div>`).join(''):''}
    ${changes.length?`<h3>שינויים אחרונים</h3><ul>${changes.map(c=>`<li>${c.action==='appointed'?'מינוי':'ביטול מינוי'} · ${esc(c.name)} · על ידי ${esc(c.actor)} · <bdi>${utcStamp(c.created_at)}</bdi></li>`).join('')}</ul>`:''}</details>`
  }

  // The owner sees a password link only for people who cannot receive one by email.
  function accessControls(p,viewer,params){
    const login=pilot&&pilot.login(p.id)
    const reset=login&&!login.verified_at?`<h3>איפוס סיסמה</h3>${viewer.issuedReset?`<div role="status"><label>קישור חד־פעמי, תקף ל־24 שעות<input dir="ltr" readonly value="${esc(viewer.issuedReset)}"></label>
      <p>הקישור מוצג רק עכשיו. שלחו אותו ישירות לאדם עצמו. מי שמחזיק בקישור יכול להיכנס לחשבון.</p></div>`:
      `<p>לאדם אין אימייל מאומת, ולכן אי אפשר לשחזר את הסיסמה באימייל.</p><form method="post" action="/people/reset-link"><input type="hidden" name="accountId" value="${esc(p.id)}"><button>יצירת קישור לאיפוס סיסמה</button></form>`}`:''
    const remove=params?.get('confirm')==='remove'?`<div class="task-delete-confirm"><strong>להסיר את ${displayName(p)} מהארגון?</strong>
      <p>הגישה למערכת תיחסם מיד. המשמרות העתידיות ישובצו מחדש, ובקשות פתוחות ייסגרו. ההיסטוריה נשמרת ואפשר לשחזר את הגישה.${p.role==='manager'?' הצוות יישאר ללא מנהל עד למינוי חדש.':''}</p>
      <form method="post" action="/people/remove"><input type="hidden" name="accountId" value="${esc(p.id)}"><button class="danger">אישור הסרה</button><a class="btn" href="${profileUrl(p.id)}">ביטול</a></form></div>`:
      `<p><a class="btn danger" href="${profileUrl(p.id)}&confirm=remove#remove">הסרה מהארגון</a></p>`
    return `<section class="panel" id="remove"><h2>גישה למערכת</h2>${remove}${reset}</section>`
  }

  function renderPersonProfile(p,viewer,context,params) {
    const registration=!pilot&&workspace.registrationDetails(viewer.id,p.id)
    const value=input=>input?`<bdi>${esc(input)}</bdi>`:'<span class="muted">לא הוזן</span>'
    const privateDetails=registration?`<section class="panel profile-details"><h2>פרטי רישום</h2><dl><dt>אימייל</dt><dd>${value(registration.email)}</dd>
    <dt>תעודת זהות לדוגמה</dt><dd>${value(registration.identity_number)}</dd><dt>מספר אישי לדוגמה</dt><dd>${value(registration.personal_number)}</dd></dl></section>`:''
    const pilotEmail=pilot&&(context.role==='owner'||p.id===viewer.id)&&pilot.login(p.id)?.email
    const history=context.role==='owner'&&p.role!=='owner'?workspace.membershipHistory(p.id):[]
    const management=context.role==='owner'&&p.role!=='owner'?`<section class="panel"><h2>שיוך ותפקיד</h2>${p.removed_at?`<p>האדם הוסר מהארגון ב־<bdi>${utcStamp(p.removed_at)}</bdi> ואין לו גישה למערכת.</p>${restoreForm(p)}`:membershipForm(p,workspace.teams())}${history.length?`<details><summary>היסטוריית שיוך</summary><ul>${history.map(change=>`<li>${esc(change.from_name||'ללא שיוך')} → ${esc(change.to_name)} · ${roles[change.to_role]} · ${esc(change.first_name)} ${esc(change.last_name)} · <bdi>${utcStamp(change.created_at)}</bdi></li>`).join('')}</ul></details>`:''}</section>${p.removed_at?'':accessControls(p,viewer,params)}`:''
    return `<p class="back"><a href="/people">חזרה לעץ כוח האדם</a></p><section class="panel profile-details"><div class="profile-heading">${avatar(p,'profile-photo-large')}<h2>${displayName(p)}</h2></div><dl>
    <dt>תפקיד</dt><dd>${displayRole(p)}</dd><dt>צוות</dt><dd>${esc(p.team_name||'ללא שיוך לצוות')}</dd>
    ${pilotEmail?`<dt>אימייל</dt><dd>${value(pilotEmail)}</dd>`:''}
    ${p.manager_id&&p.manager_id!==p.id?`<dt>מנהל ישיר</dt><dd><a href="${profileUrl(p.manager_id)}">${esc(p.manager_first_name)} ${esc(p.manager_last_name)}</a></dd>`:''}
    </dl>${p.id===viewer.id?'<p><a href="/account">החשבון שלי</a></p>':''}</section>${management}${privateDetails}`
  }

  return {findPeople, renderDirectory, renderPersonProfile}
}
