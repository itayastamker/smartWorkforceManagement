import { groups,keys,hasEvents,isCommander } from './permissions.mjs'
import { rankStaff } from './event-ranking.mjs'
import http from 'node:http'
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { openAccountDatabase } from './account-db.mjs'
import { lastResortHours } from './duty-settings.mjs'
import { defaultCeilingMinutes, defaultOffMinutes, defaultStretchMinutes } from './workspace-calendar.mjs'
import { PlanMissing } from './plan-check.mjs'
import { askCopy, attemptOnCopy, leaveChecks, plansAhead } from './leave-check.mjs'
import { accountWorkspace, effectSummary, effectWarnings, requestAdvice, requestLabels, requestSteps, roughGaps } from './account-workspace.mjs'
import { escapeHtml as esc, brand, previewOptions, renderWorkspaceLayout, roleLabels as roles, displayRole } from './workspace-layout.mjs'
import { clockStamp, icon, recentStamp, teamTone, dateSpan, timeSpan, utcStamp } from './workspace-ui.mjs'
import { findOptions, matchesName, offerRows, pageOf, pageSize, personField, renderCount, renderPager, searchBox, searchFrom, teamOrder } from './people-lists.mjs'
import { balanceSummary, teamLoad, calendarPeriod, nameInTeam, nightEndClock, nightHours, nightStartClock, renderWorkspaceCalendar, shiftClock, shiftLink, staffingPool, workloadTotals, taskMinutesInPeriod } from './workspace-calendar.mjs'
import { extraPerWeek, limitBreaks, loadOutliers, middleOf } from './workload-exceptions.mjs'
import { loadReasons } from './load-reasons.mjs'
import { workspacePicker } from './workspace-inputs.mjs'
import { parseDateInput, weeksInMonth } from './date-time-input.mjs'

import { openPilot, validEmail } from './pilot.mjs'
import { openMailer, messages } from './mailer.mjs'
import { pilotForm, pilotIntro, pilotTabs, pilotTitles, pilotAccount, pilotWelcome, pilotInvitations, pilotInviteLink } from './pilot-views.mjs'

import { assistantChanges, outOfDate } from './assistant-changes.mjs'
import { assistantKeys, readKey } from './assistant-keys.mjs'
import { assistantPackage } from './assistant-package.mjs'
import { answerMessage } from './assistant-protocol.mjs'
import { assistantTools, instructions } from './assistant-tools.mjs'
import { renderAssistant } from './assistant-views.mjs'
import { accountConfig, unknownSettings } from './account-config.mjs'
import { log } from './log.mjs'
import { requestLog, summaryMs } from './request-log.mjs'
import { demoAccounts } from './demo-accounts.mjs'

const {demo, assistant:withAssistant, forwarded, origin, pilotDir, pilotLimit, logging, port, host}=accountConfig(process.env)
log.configure(logging)
for(const name of unknownSettings(process.env))log.warn('Unknown setting is ignored',{name})
const traffic=requestLog(log)
const pilot = pilotDir ? openPilot(pilotDir, pilotLimit) : null
const mailer = pilot ? openMailer(process.env) : null
if(origin&&!mailer)log.warn('Email is not configured. Addresses cannot be verified and people cannot recover passwords by themselves')
const derive = promisify(scrypt)
const passwordError = password => password.length<12||password.length>128 ? 'הסיסמה צריכה לכלול 12 עד 128 תווים.' : ''
async function hashPassword(password) {
  const salt=randomBytes(16).toString('hex')
  return {salt,verifier:(await derive(password,salt,64)).toString('hex')}
}
async function matches(password,candidate) {
  const validLength=password.length>0&&password.length<=128
  const actual=await derive(validLength?password:'',candidate?.salt||dummySalt,64)
  const expected=candidate?Buffer.from(candidate.verifier,'hex'):Buffer.alloc(64)
  return timingSafeEqual(actual,expected)&&Boolean(candidate)&&validLength
}
const linkUrl=(req,token)=>`${origin?.origin||'http://'+req.headers.host}/link?token=${token}`
// Too many links to one address are skipped silently, so the reply does not reveal who has an account.
async function mailLink(req,purpose,details) {
  const token=pilot.createLink(purpose,details)
  if(!token)return
  try{await mailer(details.address,...messages[purpose],purpose==='exists'?null:linkUrl(req,token))}
  catch(error){pilot.dropLink(token);throw error}
}
const workspaceCss = await readFile(new URL('./account.css', import.meta.url))
const themeScript=await readFile(new URL('./theme.mjs',import.meta.url))
const fonts=new Map(await Promise.all(['hebrew','latin'].flatMap(set=>[400,500,600,700].map(async weight=>{
  const name=`plex-${set}-${weight}.woff2`
  return ['/fonts/'+name,await readFile(new URL('./fonts/'+name,import.meta.url))]
}))))
const pickerScript=await readFile(new URL('./workspace-pickers.mjs',import.meta.url))
const dateTimeModule=await readFile(new URL('./date-time-input.mjs',import.meta.url))
const lifetime = 8 * 60 * 60
const tokenHash = token => createHash('sha256').update(token).digest('hex')

const dummySalt = randomBytes(16).toString('hex')
const now = () => Math.floor(Date.now() / 1000)
const cookie = (token, age) => `workforce_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${origin?'; Secure':''}`
const previewCookie = (id, age) => `workforce_preview=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}`
const attempts = new Map()
let windowStart = now(), totalAttempts = 0
function rateLimited(key) {
  if (now()-windowStart >= 60) { attempts.clear(); windowStart = now(); totalAttempts = 0 }
  if (++totalAttempts > (pilot ? 120 : 20)) return true
  const count = (attempts.get(key) || 0) + 1
  attempts.set(key,count)
  return count > 12
}
// Only failures count. A whole team may sign in or join within a minute.
function forgetAttempt(key) {
  if(!attempts.has(key))return
  totalAttempts--
  attempts.set(key,attempts.get(key)-1)
}

// Saving takes a while on a slow disk. When a whole team joins together, pages of other people open between one save and the next.
let saves=Promise.resolve()
const turnToSave=()=>saves=saves.then(()=>new Promise(resolve=>setImmediate(resolve)))

// The Codespaces proxy may pass on its public address or replace it with localhost, separately in Host and in Origin.
const fromForwarded=req=>Boolean(forwarded)&&['https://'+forwarded,`http://localhost:${port}`].includes(req.headers.origin)

// The handler closes over one workspace only. Anonymous pilot pages have no database.
function createHandler(db) {
const workspace = db && accountWorkspace(db)
workspace?.importShifts()
// Whoever opens a request finds the answer ready: it is worked out after every change, and once a minute for what time changes.
const checks=workspace&&leaveChecks(db,workspace)
if(workspace){
  checks.refresh()
  setInterval(checks.refresh,60000).unref()
}
// What an AI assistant reads slowly, or tries out, runs on a copy of the database. One attempt at a time for each account.
const tries=new Map()
const tryOnCopy=given=>{
  if(!db.location())throw Error('The assistant needs a database file')
  const turn=(tries.get(given.actor)||Promise.resolve()).then(()=>attemptOnCopy(db.location(),given,Date.now()))
  tries.set(given.actor,turn.then(()=>{},()=>{}))
  return turn
}
const changes=workspace&&assistantChanges(db,workspace,tryOnCopy),assistantKey=workspace&&assistantKeys(db)
const assistant=workspace&&assistantTools({db,workspace,changes,ask:(name,args)=>askCopy(db.location(),name,args,Date.now())})
const accountFor = !pilot && db.prepare('SELECT id,email,first_name,last_name,salt,verifier FROM accounts WHERE (email=? OR id=?) AND id NOT IN (SELECT account_id FROM account_removals WHERE restored_at IS NULL)')
const sessionFor = !pilot && db.prepare('SELECT a.id,a.email,a.first_name,a.last_name FROM account_sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>? AND a.id NOT IN (SELECT account_id FROM account_removals WHERE restored_at IS NULL)')
const testAccounts = !pilot && db.prepare(`SELECT id,email,first_name,last_name FROM accounts
  WHERE lower(substr(email,instr(email,'@')+1))='example.test' AND id<>?
  AND id NOT IN (SELECT account_id FROM account_removals WHERE restored_at IS NULL) ORDER BY first_name,last_name,id`)

// Notices from earlier versions wrote dates with slashes, which change places inside Hebrew text.
function noticeText(message){
  return esc(message).replace(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g,'<bdi>$1.$2.$3</bdi>').replace(/\b(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})\b/g,'<bdi>$3.$2.$1</bdi> בשעה <bdi>$4</bdi>')
}
const withApprovals=breaks=>{
  const approvals=workspace.approvalsFor(breaks)
  return breaks.map(item=>({...item,approval:approvals.get(item)||null}))
}
const undecided=context=>withApprovals(limitBreaks(workspace,context)).filter(item=>!item.approval)
function actionAlerts(account,context){
  const queue=context.role==='manager'?workspace.staffingQueue(context):[]
  const invites=workspace.pendingInvites(account.id)
  // Limits that wait for this commander. The main manager gets the ones of teams that have nobody else to decide.
  const led=context.role==='owner'?new Set(workspace.roster(context).filter(person=>person.role==='manager').map(person=>person.team_id)):null
  const breaks=['manager','owner'].includes(context.role)&&context.rights.includes('staff')?undecided(context).filter(item=>!led?.has(item.person.team_id)):[]
  const prepared=isCommander(context)?changes.waiting(account.id):0
  return (prepared?`<a class="action-alert" href="/assistant"><span>${prepared===1?'שינוי אחד שהעוזר הכין מחכה':`${prepared} שינויים שהעוזר הכין מחכים`} לאישור שלך</span></a>`:'')+
    (queue.length?`<a class="action-alert" href="/events?draft=${queue[0].id}"><span>ממתינות לשיבוץ · ${queue.length} · ${esc(queue[0].title)}</span></a>`:'')+
    (breaks.length?`<a class="action-alert" href="/workload#exceptions"><span>${breaks.length===1?'חריגה אחת בעומס מחכה':`${breaks.length} חריגות בעומס מחכות`} להחלטה שלך</span></a>`:'')+
    (invites.length?`<a class="action-alert" href="/notifications"><span>זימונים שממתינים לתשובתך · ${invites.length}</span></a>`:'')
}
function render(view, error = '', account = null, params = null) {
  const signup = view === 'register'
  const context = account && workspace.context(account.id)
  const title = account ? ({overview:'תמונת מצב',people:'כוח אדם',profile:'פרופיל',requests:'בקשות ואישורים',calendar:'לוח זמנים',notifications:'התראות',tasks:'משימות צוות',events:'פעילויות חד־פעמיות',workload:'חלוקת עומסים',assistant:'עוזר AI',invite:'הזמנה לצוות'}[view] || 'החשבון שלי') :
    pilot?pilotTitles[view]:signup?'יצירת חשבון':'התחברות'
  const form = account ? renderWorkspace(view,account,context,params) : pilot ? pilotForm(view,params,Boolean(mailer)) :
    `<form method="post" action="/${view}">
      ${signup ? '<label>שם פרטי<input name="firstName" autocomplete="given-name" maxlength="60" required></label><label>שם משפחה<input name="lastName" autocomplete="family-name" maxlength="60" required></label><label>אימייל לדוגמה<input name="email" type="email" autocomplete="email" maxlength="254" required dir="ltr"></label>' : '<label>אימייל או מזהה אישי<input name="identifier" autocomplete="username" maxlength="254" required dir="ltr"></label>'}
      <label>סיסמה<input type="password" name="password" autocomplete="${signup?'new-password':'current-password'}" ${signup?'minlength="12" aria-describedby="password-help"':''} maxlength="128" required dir="ltr"></label>
      ${signup?'<p id="password-help" class="muted">לפחות 12 תווים. השתמשו בסיסמה ייעודית לבדיקה.</p>':''}
      <button class="primary">${signup?'יצירת חשבון':'התחברות'}</button>
    </form><p class="auth-switch"><a href="/${signup?'login':'register'}">${signup?'כבר יש חשבון? התחברות':'עדיין אין חשבון? הרשמה'}</a></p>`
  const alerts=account?`<div id="action-alerts" role="status" aria-live="polite">${actionAlerts(account,context)}</div>`:''
  const content=`${alerts}${error?`<p class="formError" role="alert">${esc(error)}</p>`:''}${form}`
  const note=account&&view==='overview'?`<strong>${dayName.format(calendarPeriod().current)}</strong> <span>נכון לשעה <bdi>${workspace.moment().slice(11,16)}</bdi></span>`:''
  const body=account?renderWorkspaceLayout({view,title,note,content,account,context,accountAvatar:avatar({...account,has_photo:workspace.profileDetails(account.id)?.has_photo}),unread:view==='notifications'?0:workspace.unread(account.id),requestBadge:mayDecide(context)?workspace.requests(account.id,context).filter(r=>decides(context,r)).length:workspace.unreadRequests(account.id,context)}):
    `<main class="auth-main"><div class="auth-side">${brand}<p>תכנון משמרות, איזון עומסים וטיפול בבקשות של כל הצוותים במקום אחד.</p>${authBoard}</div>
    <section class="panel account-form${pilot?' pilot-auth':''}">${pilot?pilotTabs(view):''}<p class="muted">${pilot?'סביבת ניסיון':'סביבה מקומית · נתוני דוגמה בלבד'}</p><h1>${title}</h1>
    ${demo&&view==='login'?demoSignIn():''}${pilot&&pilotIntro(view)?`<p>${pilotIntro(view)}</p>`:''}${content}</section></main>`
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · מערכת ניהול כוח אדם</title><link rel="preload" href="/fonts/plex-hebrew-400.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/account.css?v=workspace"><script src="/theme.mjs"></script>${account?'<script type="module" src="/workspace-pickers.mjs"></script>':''}</head><body>${body}</body></html>`
}

// Shown on the sign-in page of the demo only.
const demoSignIn=()=>`<section class="demo-accounts" aria-labelledby="demo-title"><h2 id="demo-title">כניסה מהירה להדגמה</h2>${demoAccounts.map(item=>
  `<form method="post" action="/login"><input type="hidden" name="identifier" value="${item.email}"><input type="hidden" name="password" value="${item.password}">
    <button><strong>${item.role} · <bdi lang="en">${item.english}</bdi></strong><small>${item.sees}</small></button></form>`).join('')}</section>`

// Decorative week for the sign-in page. Each digit is a team colour, 0 is free and x is an absence.
const authBoard=`<div class="auth-board" aria-hidden="true">${['12304','1x304','02341','4230x'].flatMap(row=>[...row])
  .map(cell=>`<i class="${cell==='0'?'free':cell==='x'?'away':'tone-'+cell}"></i>`).join('')}</div>`

// A long list of several teams opens as one line for each team.
const foldTasksFrom=9
function renderTasks(tasks,rights,confirmId) {
  const teams=[...Map.groupBy(tasks,task=>task.team_id)].sort(([a],[b])=>a-b)
  if(tasks.length<foldTasksFrom||teams.length<2)return renderTaskRows(tasks,rights,confirmId)
  return teams.map(([id,own])=>`<details class="panel task-team ${teamTone(id)}"${own.some(task=>String(task.id)===confirmId)?' open':''}>
    <summary><span class="task-team-head"><strong>${esc(own[0].team_name)}</strong><small>${own.length===1?'משימה אחת':`${own.length} משימות`}: ${own.slice(0,6).map(task=>esc(task.title)).join(', ')}${own.length>6?` ועוד ${own.length-6}`:''}</small></span></summary>${renderTaskRows(own,rights,confirmId)}</details>`).join('')
}
function renderTaskRows(tasks,rights,confirmId) {
  return tasks.map(task=>{
    const timing=task.start_at?`טווח רציף · ${timeSpan(task.start_at,task.end_at)}`:
      `בכל יום · ${dateSpan(task.start_date,task.end_date)} · <bdi dir="ltr">${esc(task.start_time)}–${esc(task.end_time)}</bdi>`
    const confirmation=rights.includes('deleteTask')&&confirmId===String(task.id)?`<section class="task-delete-confirm" aria-labelledby="delete-title-${task.id}">
      <strong id="delete-title-${task.id}">למחוק את ״${esc(task.title)}״?</strong><p>המשימה תוסר מלוח הצוות ומרשימת המשימות הפעילות.</p>
      <form method="post" action="/tasks/cancel"><input type="hidden" name="taskId" value="${task.id}"><button class="danger">אישור מחיקה</button><a class="btn" href="/tasks#task-${task.id}">ביטול</a></form></section>`:''
    const remove=rights.includes('deleteTask')&&!confirmation?`<form method="get" action="/tasks#task-${task.id}"><button class="danger" name="confirm" value="${task.id}">מחיקת משימה</button></form>`:''
    const staffing=rights.includes('staff')&&!confirmation&&!task.all_present?`<details><summary>${task.headcount?'עדכון כמות עובדים':'הפעלת שיבוץ אוטומטי'}</summary>
      <form method="post" action="/tasks/staffing"><input type="hidden" name="taskId" value="${task.id}"><label>עובדים נדרשים למשמרת
      <input name="headcount" type="number" min="1" max="20" value="${task.headcount||1}" required></label><button>שמירת שיבוץ</button></form></details>`:''
    return `<article id="task-${task.id}" class="panel task-card task-record"><div class="record-main"><h2>${esc(task.title)}</h2><p><span class="team-chip ${teamTone(task.team_id)}">${esc(task.team_name)}</span> ${timing}</p>
      <p class="record-note">${task.all_present?'השתתפות כל הנוכחים בצוות':task.headcount?`${task.headcount===1?'עובד אחד':`${task.headcount} עובדים`} בו־זמנית${task.sleep?' · כוננות עם שינה':task.standby?' · כוננות':''} · ${task.follows_task_id?`עוברים אליה ישר מ״${esc(task.follows_title)}״`:task.max_shift_minutes?`משך מועדף: ${task.max_shift_minutes/60} שעות`:`משך משמרת אוטומטי, עד ${(task.ceiling_minutes||defaultCeilingMinutes)/60} שעות לאדם`}`:'שיבוץ טרם הופעל'}</p></div>
      <div class="record-actions">${rights.includes('editTask')&&!confirmation?`<a class="btn" href="/tasks?edit=${task.id}#task-editor">עריכת משימה</a>`:''}${staffing}${remove}</div>${confirmation}</article>`
  }).join('')||'<p class="panel empty">אין משימות בתצוגה.</p>'
}

const displayName=p=>`${esc(p.first_name)} ${esc(p.last_name)}`
const profileUrl=id=>`/profile?id=${encodeURIComponent(id)}`
function avatar(p,size='') {
  const initials=Array.from(p.first_name)[0]+(Array.from(p.last_name)[0]||'')
  return `<span class="avatar ${size}" aria-hidden="true">${p.has_photo?`<img src="/profile/photo?id=${encodeURIComponent(p.id)}" alt="">`:esc(initials)}</span>`
}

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

const optionFor=(p,note='',selected=false)=>({id:p.id,name:`${p.first_name} ${p.last_name}${note}`,selected})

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

function activeRequests(account,context){
  const current=calendarPeriod().current.toISOString().slice(0,10)
  return workspace.requests(account.id,context).filter(r=>!r.cancelled&&(
    ['review','final'].includes(r.status)||r.status==='approved'&&r.end_date>=current
  ))
}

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

// In the team that the main manager manages, requests come straight to them.
function ownTeamReview(context,r){
  return context.role==='owner'&&r.status==='review'&&r.team_id===context.team?.team_id
}

function deputyCanReview(context,r){
  return context.deputy && !r.cancelled && r.status==='review' && r.account_id!==context.accountId &&
    context.rights.some(key=>key==='approve'||key==='reject')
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

const shortDay=new Intl.DateTimeFormat('he-IL',{weekday:'short',day:'numeric',month:'numeric',timeZone:'UTC'})
const range=new Intl.DateTimeFormat('he-IL',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
const monthName=new Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric',timeZone:'UTC'})
const dayName=new Intl.DateTimeFormat('he-IL',{dateStyle:'full',timeZone:'UTC'})
const hours=new Intl.NumberFormat('he-IL',{maximumFractionDigits:2})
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

const averageHours=new Intl.NumberFormat('he-IL',{maximumFractionDigits:1})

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

function dateTimeFields(params){
  const field=(name,label,kind,next)=>workspacePicker({name,label,kind,next,value:params?.get(name)||''})
  return `<fieldset class="task-date-pair"><legend>התחלה</legend>${field('start','תאריך התחלה','date','fromTime')}${field('fromTime','שעת התחלה','time','end')}</fieldset>
    <fieldset class="task-date-pair"><legend>סיום</legend>${field('end','תאריך סיום','date','toTime')}${field('toTime','שעת סיום','time','')}</fieldset>`
}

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
  const ranked=rankStaff(db,workspace,context.accountId,new URLSearchParams({team:event.team_id,start:event.start_at.slice(0,10),end:event.end_at.slice(0,10),fromTime:event.start_at.slice(11),toTime:event.end_at.slice(11)}))||[]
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
// In what way a request waits for this person, if at all.
const decisionRole=(context,r)=>({first:!r.cancelled&&context.role==='manager'&&r.status==='review',final:!r.cancelled&&context.role==='owner'&&r.status==='final',
  own:!r.cancelled&&ownTeamReview(context,r),deputy:deputyCanReview(context,r)})
const decides=(context,r)=>Object.values(decisionRole(context,r)).some(Boolean)
const mayDecide=context=>context.role!=='employee'||Boolean(context.deputy)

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

function renderWorkspace(view,account,context,params) {
  if(view==='overview')return renderOverview(account,context)
  if(view==='calendar')return renderGaps(context,params)+renderWorkspaceCalendar(workspace,account,context,params)
  if(view==='workload')return renderWorkload(account,{...context,role:context.role==='owner'?'owner':context.rights.includes('workload')?'manager':'employee'},params)
  if(view==='assistant')return renderAssistant({changes:changes.list(account.id),keys:assistantKey.list(account.id),away:workspace.urgentAbsences(context),now:workspace.moment(),
    mayMark:context.rights.includes('away'),issued:account.assistantKey,preview:account.preview,site:account.site,done:params?.get('done'),step:Number(params?.get('step')),failed:account.assistantFailed})
  if(view==='events')return renderEvents(context,params,account.replacements)
  if(view==='people')return renderDirectory(account,context,params)
  if(view==='invite')return pilotInvitations(workspace.teams(),pilot.codes(account.space),account.issued)
  if(view==='profile'){
    const profile=workspace.visibleProfile(account.id,params?.get('id')||'',context)
    return profile?renderPersonProfile(profile,account,context,params):'<p>הפרופיל אינו זמין.</p>'
  }
  if(view==='tasks'){
    const editable=context.rights.includes(params?.has('edit')?'editTask':'createTask')
    const teams=context.role==='owner'?workspace.teams():context.team?[{id:context.team.team_id,name:context.team.team_name}]:[]
    const tasks=workspace.tasks(context)
    const editId=params?.get('edit'),task=editable&&tasks.find(row=>String(row.id)===editId)
    // The limits of a rotation are kept with its first task.
    let first=task
    while(first?.follows_task_id)first=tasks.find(row=>row.id===first.follows_task_id)
    const fields=task&&!params.has('title')?new URLSearchParams({title:task.title,team:task.team_id,mode:task.start_at?'continuous':'daily',
      start:task.start_date,end:task.end_date,fromTime:task.start_at?.slice(11)||task.start_time,toTime:task.end_at?.slice(11)||task.end_time,
      headcount:task.headcount||1,allPresent:task.all_present?'1':'',durationMode:task.max_shift_minutes?'preferred':'automatic',shiftHours:task.max_shift_minutes?task.max_shift_minutes/60:'',
      ceilingHours:(task.ceiling_minutes||defaultCeilingMinutes)/60,
      standby:task.standby?'1':'',sleep:task.sleep?'1':'',follows:task.follows_task_id||'',stretchHours:first.stretch_minutes?first.stretch_minutes/60:'',offHours:first.off_minutes?first.off_minutes/60:''}):params
    const field=name=>esc(fields?.get(name)||'')
    const options=teams.map(team=>`<option value="${team.id}"${String(team.id)===fields?.get('team')?' selected':''}>${esc(team.name)}</option>`).join('')
    // Each task has one task after it, so a task that already has one is not offered.
    const previousTasks=tasks.filter(item=>!item.all_present&&item.id!==task?.id&&!tasks.some(other=>other.id!==task?.id&&other.follows_task_id===item.id))
    const closeUrl=task?`/tasks#task-${task.id}`:'/tasks'
    const form=editable&&teams.length&&(task||!editId&&(params?.has('new')||params?.has('title')))?`<dialog open class="panel task-editor-dialog" id="task-editor" aria-labelledby="task-editor-title">
      <div class="task-editor-heading"><h2 id="task-editor-title" tabindex="-1" autofocus>${task?'עריכת משימה':'משימה חדשה'}</h2>
      <a class="task-editor-close" href="${closeUrl}" aria-label="${task?'סגירת עריכת משימה':'סגירת יצירת משימה'}">×</a></div>
      <form class="task-create-form" method="post" action="${task?'/tasks/edit':'/tasks'}">
      ${task?`<input type="hidden" name="taskId" value="${task.id}">`:''}
      <fieldset class="task-form-section"><legend>פרטי המשימה</legend><div class="task-form-grid">
        <label>שם משימה<input name="title" maxlength="100" value="${field('title')}" required></label><label>צוות<select name="team">${options}</select></label>
      </div></fieldset>
      <fieldset class="task-form-section"><legend>מתי</legend>
        <label>כיסוי לאורך התקופה<select name="mode"><option value="continuous">רציף מתאריך ושעת ההתחלה עד הסיום</option><option value="daily"${fields?.get('mode')==='daily'?' selected':''}>אותן שעות בכל יום בטווח</option></select></label>
        <div class="task-dates">${dateTimeFields(fields)}</div>
      </fieldset>
      <fieldset class="task-form-section task-attendance"${task&&!context.rights.includes('staff')?' disabled':''}><legend>כמה אנשים ולכמה זמן</legend>
        <p class="muted task-attendance-note">כל חברי הצוות ללא היעדרות מאושרת נדרשים להשתתף. חלון ההשתתפות יכול להימשך עד 8 שעות באותו יום. חפיפה או מנוחה חסרה יוצגו כחוסר בשיבוץ.</p>
        <div class="task-attendance-standard">
        <label>עובדים בו־זמנית<input name="headcount" type="number" min="1" max="20" value="${field('headcount')||1}" required><small>בכל רגע שבו המשימה פעילה.</small></label>
        <div class="task-duration-choice"><label>משך משמרת<select name="durationMode">
          <option value="preferred">הזנת שעות למשמרת</option>
          <option value="automatic"${fields?.get('durationMode')==='automatic'?' selected':''}>אוטומטי לפי זמינות ואילוצים</option>
        </select></label>
        <label class="task-duration-hours">שעות למשמרת<input name="shiftHours" type="number" min="1" max="8" step="0.5" value="${field('shiftHours')}" placeholder="למשל 4"><small>המשמרת האחרונה עשויה להיות קצרה יותר.</small></label>
        <label class="task-duration-ceiling">תקרת שעות לאדם במשמרת<input name="ceilingHours" type="number" min="1" max="8" step="0.5" value="${fields?.has('ceilingHours')?field('ceilingHours'):defaultCeilingMinutes/60}" required><small>בין משמרות יש לפחות 8 שעות מנוחה.</small></label></div>
        <p class="muted task-joined-note">שעות ההחלפה נקבעות לפי המשימה הראשונה בסבב.</p></div>
        <div class="task-special"><h3>מקרים מיוחדים <small>לא חובה</small></h3>
        <label class="task-attendance-option"><input type="checkbox" name="standby" value="1"${fields?.get('standby')==='1'?' checked':''}><span>משימת כוננות<small>העובדים זמינים לקריאה. אפשר לחבר אותה למשימה אחרת.</small></span></label>
        <label class="task-attendance-option"><input type="checkbox" name="allPresent" value="1"${fields?.get('allPresent')==='1'?' checked':''}><span>השתתפות חובה לכל הצוות<small>כל הנוכחים משתתפים, עד 8 שעות באותו יום.</small></span></label>
        <div class="task-standby"><label class="task-attendance-option task-standby-sleep"><input type="checkbox" name="sleep" value="1"${fields?.get('sleep')==='1'?' checked':''}><span>אפשר לישון במשימה<small>זו עדיין משימה: השעות נספרות ברצף ובעומסים, בצבע נפרד.</small></span></label>
        <label class="task-standby-order">עוברים אליה ישר מהמשימה<select name="follows"><option value="">בלי מעבר ישיר</option>${previousTasks.map(item=>
          `<option value="${item.id}" data-team="${item.team_id}"${String(item.id)===fields?.get('follows')?' selected':''}>${esc(item.title)}${teams.length>1?' · '+esc(item.team_name):''}</option>`).join('')}</select>
        <small>מי שמסיים שם ממשיך ישר לכאן. אם חסרים אנשים, מצטרפים עובדים פנויים.</small></label>
        <label class="task-standby-limit">הכי הרבה שעות ברצף בכל הסבב<input name="stretchHours" type="number" min="1" max="24" step="0.5" value="${field('stretchHours')}" placeholder="${defaultStretchMinutes/60}"><small>כולל כוננות. בלי הזנה: ${defaultStretchMinutes/60} שעות. ${lastResortHours>defaultStretchMinutes/60?`עוברים את זה רק במקום חוסר, ועד ${lastResortHours} שעות. אם זה לא מספיק, המקום נשאר פתוח.`:'לא עוברים את זה גם אם נשאר חוסר.'}</small></label>
        <label class="task-standby-limit">הכי מעט שעות חופש אחרי הרצף<input name="offHours" type="number" min="1" max="24" step="0.5" value="${field('offHours')}" placeholder="${defaultOffMinutes/60}"><small>בלי הזנה: לפחות ${defaultOffMinutes/60} שעות, ויותר כשיש מספיק אנשים.</small></label></div>
      </div></fieldset>
      <output class="task-demand-summary" aria-live="polite">הזינו תאריכים ושעות כדי לראות את משך הכיסוי ואת סך שעות העבודה הנדרשות.</output>
      <div class="dialog-actions"><button class="primary">${task?'שמירת שינויים':'יצירה ושיבוץ אוטומטי'}</button><a class="btn" href="${closeUrl}">ביטול</a></div></form></dialog>`:''
    const toolbar=context.rights.includes('createTask')&&teams.length?`<div class="task-list-toolbar"><a class="btn primary" href="/tasks?new=1#task-editor">יצירת משימה חדשה</a></div>`:''
    return toolbar+(editId&&!task?'<p>המשימה אינה זמינה לעריכה.</p>':'')+form+`<div class="task-list">${renderTasks(tasks,context.rights,params?.get('confirm'))}</div>`
  }
  if(view==='notifications'){
    const notices=workspace.notifications(account.id)
    const pending=workspace.pendingInvites(account.id).map(e=>`<article class="panel invite-card"><h3>${esc(e.title)}</h3>
      <p>הזמנה מאת ${displayName(e)} · ${timeSpan(e.start_at,e.end_at)}</p>
      <form class="controls" method="post" action="/notifications/reply"><input type="hidden" name="eventId" value="${e.id}">
      <button class="primary" name="answer" value="accepted">אישור השתתפות</button><button name="answer" value="declined">דחיית הזימון</button></form></article>`).join('')
    const answered=params?.get('answered')
    const feedback=answered==='accepted'?'<p role="status">השתתפותך אושרה והפעילות מופיעה בלוח האישי.</p>':answered==='declined'?'<p role="status">הזימון נדחה והמארגן קיבל עדכון.</p>':''
    return feedback+pending+'<div class="notice-list">'+
      (notices.map(n=>`<article class="account-row${n.read_at?'':' unread'}"><p>${noticeText(n.message)}${n.request?` <a href="/requests#request-${n.request.id}">${n.request.account_id===account.id?'לבקשה':`לבקשה של ${displayName(n.request)}`}</a>`:''}${n.event_date?` <a href="/calendar?scope=personal&amp;mode=day&amp;date=${esc(n.event_date)}">ללוח האישי</a>`:''}${n.read_at?'':' <strong>חדשה</strong>'}</p><small><bdi>${utcStamp(n.created_at)}</bdi></small></article>`).join('')||'<p class="empty">אין התראות בחשבון.</p>')+'</div>'
  }
  if(view==='requests')return renderRequests(account,context,params)
  const details=workspace.profileDetails(account.id)
  const photoForm=`<form class="photo-form" method="post" action="/account/photo" enctype="multipart/form-data" data-photo-form>
    <div class="photo-form-row"><label>תמונת פרופיל<input type="file" name="photo" accept="image/png,image/jpeg,image/webp"></label>
    <button class="primary">שמירת תמונה</button>${details?.has_photo?'<button name="removePhoto" value="1">הסרת תמונה</button>':''}</div>
    <p class="muted">התמונה מוצגת למנהל הראשי ולחברי הצוות.</p></form>`
  if(pilot)return pilotAccount(account,pilot.login(account.id),`<dt>תפקיד</dt><dd>${displayRole(context)}</dd>
    ${context.team?`<dt>צוות</dt><dd>${esc(context.team.team_name)}</dd>`:''}`,Boolean(mailer),params?.get('saved'),context.role==='owner',
    `<div class="profile-heading">${avatar({...account,has_photo:details?.has_photo},'profile-photo-large')}<h2>${displayName(account)}</h2></div>${photoForm}`)
  return `<section class="panel profile-details"><div class="profile-heading">${avatar({...account,has_photo:details?.has_photo},'profile-photo-large')}<h2>${esc(account.first_name)} ${esc(account.last_name)}</h2></div>${photoForm}<dl><dt>תפקיד</dt><dd>${displayRole(context)}</dd>
    <dt>צוות</dt><dd>${context.team?esc(context.team.team_name):'ללא שיוך לצוות'}</dd><dt>מזהה התחברות</dt><dd><bdi>${esc(account.id)}</bdi></dd><dt>אימייל</dt><dd><bdi>${esc(account.email)}</bdi></dd></dl>
    <form method="post" action="/logout"><button>התנתקות</button></form></section>
    <section class="panel"><h2>עריכת פרופיל</h2><form class="profile-form" method="post" action="/account/profile" enctype="multipart/form-data"><label>שם פרטי<input name="firstName" maxlength="60" value="${esc(account.first_name)}" required></label><label>שם משפחה<input name="lastName" maxlength="60" value="${esc(account.last_name)}" required></label>
    <label>תעודת זהות לדוגמה<input name="identityNumber" maxlength="30" value="${esc(details?.identity_number||'')}"></label><label>מספר אישי לדוגמה<input name="personalNumber" maxlength="30" value="${esc(details?.personal_number||'')}"></label>
    <p class="muted">יש להשתמש בפרטי זיהוי ותמונות לדוגמה בסביבה המקומית.</p><button class="primary">שמירת פרופיל</button></form></section>`
}

function respond(res, status, view, error, account, params) {
  // Read the whole page from a single SQLite snapshot, after any writes have committed.
  let html
  if(account){
    db.exec('BEGIN')
    try{html=render(view,error,account,params)}
    finally{db.exec('ROLLBACK')}
  }else html=render(view,error,account,params)
  res.writeHead(status, {'Content-Type':'text/html; charset=utf-8'}).end(html)
}
function redirect(res, location) {
  res.writeHead(303, {Location:location}).end()
}
function createSession(res, id, location='/overview') {
  const token = randomBytes(32).toString('base64url')
  if(pilot){
    pilot.startSession(tokenHash(token),id,now()+lifetime)
    res.setHeader('Set-Cookie',cookie(token,lifetime))
  }else{
    db.prepare('DELETE FROM account_sessions WHERE expires_at<=?').run(now())
    db.prepare('INSERT INTO account_sessions VALUES (?,?,?)').run(tokenHash(token),id,now()+lifetime)
    res.setHeader('Set-Cookie',[cookie(token,lifetime),previewCookie('',0)])
  }
  redirect(res,location)
}

// Signs in a new member. A short plan is ready at once. A longer one goes on while the new member looks around.
async function welcome(res,{id,joined}) {
  if(joined)await Promise.race([handlerFor(joined).planJoined(),new Promise(resolve=>setTimeout(resolve,700))])
  await turnToSave()
  return createSession(res,id)
}
async function currentPasswordError(account,data) {
  if(rateLimited(account.id))return 'בוצעו יותר מדי ניסיונות. נסו שוב בעוד דקה.'
  if(!await matches(data.get('current')||'',pilot.lookup(account.id)))return 'הסיסמה הנוכחית שגויה.'
}
const returnHome=(account,error)=>error||{location:workspace.context(account.id).role==='owner'?'/people':'/overview'}

// Which workspace method an action called, so that a worker can make the same call on a copy. A step for the sign-in
// directory stays here, because the plan does not depend on it.
let called=null
const planner=workspace&&new Proxy(workspace,{get(target,name){
  const value=target[name]
  return typeof value==='function'?(...args)=>{called={name,args:args.filter(arg=>typeof arg!=='function')};return value.apply(target,args)}:value
}})
const copyOf=data=>data instanceof URLSearchParams?new URLSearchParams(data):data
// Changes that need a plan for the same team wait for each other. Otherwise each one saved would spoil the plans of the rest.
const lines=new Map()
async function inLine(teams,work) {
  const before=teams.map(team=>lines.get(team)),turn=(async()=>{
    await Promise.all(before)
    return work()
  })(),done=turn.then(()=>{},()=>{})
  for(const team of teams)lines.set(team,done)
  try{return await turn}
  finally{for(const team of teams)if(lines.get(team)===done)lines.delete(team)}
}
// Runs an action. A plan that it needs is made on another thread first, so that everyone's pages keep opening. When the
// schedule changes on the way the plan is made again, and after a few times it is made here.
const lastRound=6
async function perform(operation,account,given,allowed) {
  // An action that needs no new plan is done at once.
  const first=await attempt(operation,account,given,allowed,0)
  return first.missing?inLine(first.missing,()=>attempt(operation,account,given,allowed,lastRound)):first
}
async function attempt(operation,account,given,allowed,rounds) {
  let plans=[],failed=false
  for(let round=0;;round++){
    const context=workspace.context(account.id),data=copyOf(given)
    if(!allowed(context))return {refused:true}
    const update=()=>operation.update(account,context,data)
    if(rounds&&round>=rounds||!db.location())return {error:await update(),data}
    try{return {error:await workspace.withPlans(plans,update),data}}
    catch(error){
      if(!(error instanceof PlanMissing))throw error
      if(!rounds)return {missing:error.teams}
    }
    try{plans=await plansAhead(db.location(),called,Date.now())}
    catch(error){
      log.failure('Planning ahead failed',error)
      if(failed)round=rounds
      failed=true
    }
  }
}
// Shifts for people who joined with a code. A whole team can join within seconds, so everyone who joins while a plan is
// being made shares the next one.
let joinPlan=null,joinedSince=false
function planJoined() {
  joinedSince=true
  return joinPlan??=(async()=>{
    while(joinedSince){
      joinedSince=false
      const owner=db.prepare('SELECT account_id AS id FROM workspace_owner').get()
      const {error}=await perform({update:()=>planner.planJoined(owner.id)},owner,new URLSearchParams(),()=>!joinedSince)
      if(error)log.error('Planning for new members was refused')
    }
  })().catch(error=>log.failure('Planning for new members failed',error)).finally(()=>{
    joinPlan=null
    checks.refresh()
  })
}
// Planning a team again, one run for each team. The page asks when it is done.
const replans=new Map()
function startReplan(account,data) {
  const team=Number(data.get('team')),known=replans.get(team)
  if(known?.running)return known
  const job={id:randomBytes(9).toString('base64url'),team,running:true}
  const make=()=>workspace.replan(account.id,workspace.context(account.id),data)
  replans.set(team,job)
  job.done=inLine([team],async()=>{
    if(!db.location())return make()
    const state=workspace.teamState(team)
    for(let round=0;round<2;round++){
      const plans=await plansAhead(db.location(),{name:'replan',args:[account.id,workspace.context(account.id),data]},Date.now())
      if(workspace.teamState(team)!==state)return null
      try{return workspace.withPlans(plans,make)}
      catch(error){if(!(error instanceof PlanMissing))throw error}
    }
    return null
  }).then(result=>{job.result=result},error=>{
    log.failure('Replan failed',error,{team})
    job.failed=true
  }).finally(()=>{
    job.running=false
    checks.refresh()
  })
  return job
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

// Makes a change that the assistant prepared and this commander approved. Returns an error text, or nothing.
async function approvePrepared(account,data) {
  const id=Number(data.get('change'))||0,change=changes.get(account.id,id)
  if(change?.state!=='pending')return change?.state==='expired'?'ההצעה ישנה מדי. אפשר לבקש מהעוזר להכין אותה שוב.':'ההצעה כבר טופלה.'
  // The page may show an earlier version of the same proposal.
  if(change.digest!==data.get('digest'))return outOfDate
  let stale=false
  const outcome=await perform({update:()=>{
    const failed=changes.make(planner,account.id,change)
    stale=Boolean(failed?.stale)
    return failed?.error
  }},account,new URLSearchParams(),isCommander)
  if(outcome.refused)return 'אין לך כבר הרשאה לשינוי הזה.'
  if(!outcome.error)return
  if(!stale)return outcome.error
  return await changes.refresh(account.id,change)||outcome.error
}
const workspacePosts={
  '/assistant/approve':{view:'assistant'},'/assistant/reject':{view:'assistant'},'/assistant/keys':{view:'assistant'},'/assistant/keys/revoke':{view:'assistant'},
  '/assistant/back':{view:'assistant',update:(account,context,data)=>planner.endAway(account.id,context,data)},
  ...(pilot?{
    '/people/invite':{view:'invite',ownerOnly:true,update:(account,context,data)=>{
      const team=Number(data.get('team'))
      const shared=data.get('shared')==='1',code=pilot.invite(account.space,account.id,team,shared)
      if(!code)return 'יש לבחור צוות פעיל.'
      account.issued={team,code,shared}
    }},
    '/people/revoke':{view:'invite',ownerOnly:true,update:(account,context,data)=>pilot.revoke(account.space,account.id,Number(data.get('team')))},
    '/people/reset-link':{view:'profile',ownerOnly:true,update:(account,context,data,req)=>{
      const id=data.get('accountId')||'',login=pilot.login(id)
      if(login?.space!==account.space||login.verified_at||workspace.context(id).role==='owner')return 'אי אפשר ליצור קישור לחשבון הזה.'
      account.issuedReset=linkUrl(req,pilot.createLink('issued',{account:id}))
      return {show:new URLSearchParams({id})}
    }},
    '/account/name':{view:'account',update:(account,context,data)=>planner.rename(account.id,data)||{location:'/account?saved=name'}},
    '/account/email':{view:'account',update:async(account,context,data,req)=>{
      const email=(data.get('email')||'').trim().toLowerCase()
      if(!validEmail(email))return 'יש להזין כתובת אימייל תקינה.'
      const wrong=await currentPasswordError(account,data)
      if(wrong)return wrong
      if(!mailer)return pilot.setEmail(account.id,email,false)||{location:'/account?saved=email'}
      const taken=pilot.lookup(email)
      await mailLink(req,taken&&taken.id!==account.id?'exists':'email',{account:account.id,address:email,payload:{email}})
      return {location:'/account?saved=sent'}
    }},
    '/account/password':{view:'account',update:async(account,context,data)=>{
      const password=data.get('password')||'',invalid=passwordError(password)||await currentPasswordError(account,data)
      if(invalid)return invalid
      const {salt,verifier}=await hashPassword(password)
      pilot.setPassword(account.id,salt,verifier)
      return {session:'/account?saved=password'}
    }}
  }:{}),
  '/calendar/staffing':{view:'calendar',update:(account,context,data)=>planner.setShiftStaffing(account.id,context,data)},
  '/workload/replan':{view:'workload'},
  '/workload/approve':{view:'workload',update:(account,context,data)=>planner.approveException(account.id,context,data)},
  '/workload/fill':{view:'workload',update:(account,context,data)=>planner.fillPlace(account.id,context,data)},
  '/workload/solve':{view:'workload',update:(account,context,data)=>planner.applySolution(account.id,context,data)},
  '/account/photo':{view:'account',update:(account,context,data)=>planner.savePhoto(account.id,data)},
  '/account/profile':{view:'account',update:(account,context,data)=>planner.saveProfile(account.id,data)},
  '/people/permissions':{view:'people',update:(account,context,data)=>planner.setPermissions(account.id,data)},
  '/people/manager':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.appointManager(account.id,data)},
  '/people/deputy-approval':{view:'people',update:(account,context,data)=>planner.setDeputyApproval(account.id,data)},
  '/people/deputy':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.appointDeputy(account.id,data)},
  '/people/approval':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.setApproval(account.id,data)},
  '/people/teams':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.createTeam(data,account.id)},
  '/people/teams/rename':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.renameTeam(data)},
  '/people/teams/archive':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.archiveTeam(account.id,data)},
  '/people/teams/restore':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.restoreTeam(account.id,data)},
  '/people/remove':{view:'profile',ownerOnly:true,update:(account,context,data)=>
    planner.removePerson(account.id,data,pilot?pilot.removeLogin(account.space):undefined)||{location:'/people'}},
  '/people/restore':{view:'people',ownerOnly:true,update:(account,context,data)=>
    planner.restorePerson(account.id,data,pilot?pilot.restoreLogin(account.space):undefined)},
  '/people/owners/appoint':{view:'people',ownerOnly:true,update:(account,context,data)=>
    pilot&&!pilot.login(data.get('accountId')||'')?'יש לבחור אדם שיש לו חשבון במערכת.':returnHome(account,planner.appointOwner(account.id,data))},
  '/people/owners/release':{view:'people',ownerOnly:true,update:(account,context,data)=>returnHome(account,planner.releaseOwner(account.id,data))},
  '/people/assign':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.changeMembership(account.id,data)},
  '/people/transfer':{view:'profile',ownerOnly:true,update:(account,context,data)=>planner.changeMembership(account.id,data,true)},
  '/people/transfer-inline':{view:'people',ownerOnly:true,update:(account,context,data)=>{
    data.set('role',data.get('previousRole')||'')
    return planner.changeMembership(account.id,data,true)
  }},
  '/requests':{view:'requests',update:(account,context,data)=>planner.submitRequest(account.id,context,data)},
  '/requests/review':{view:'requests',update:(account,context,data)=>planner.decide(account.id,context,data)},
  '/requests/cancel':{view:'requests',update:(account,context,data)=>planner.cancelRequest(account.id,data)},
  '/tasks':{view:'tasks',update:(account,context,data)=>planner.createTask(account.id,context,data)},
  '/tasks/edit':{view:'tasks',update:(account,context,data)=>planner.editTask(account.id,context,data)},
  '/tasks/staffing':{view:'tasks',update:(account,context,data)=>planner.setTaskStaffing(context,data)},
  '/tasks/cancel':{view:'tasks',update:(account,context,data)=>planner.cancelTask(context,data)},
  '/events':{view:'events',update:(account,context,data)=>planner.createEvent(account.id,context,data)},
  '/events/dismiss':{view:'events',ownerOnly:true,update:(account,context,data)=>planner.dismissStaffing(account.id,data)},
  '/events/replace':{view:'events',update:(account,context,data)=>planner.replaceParticipant(account.id,data)},
  '/events/cancel':{view:'events',update:(account,context,data)=>planner.cancelEvent(context,data)},
  '/notifications/reply':{view:'notifications',update:(account,context,data)=>planner.replyToInvite(account.id,data)}
}
// One message from an assistant that holds a key of this workspace.
const calls=new Map()
async function serveAssistant(req,res,key) {
  const holder=assistantKey?.use(key.hash)
  if(!holder)return res.writeHead(401,{'WWW-Authenticate':'Bearer'}).end()
  const minute=Math.floor(Date.now()/60000),used=calls.get(holder.id)
  calls.set(holder.id,used?.minute===minute?{minute,count:used.count+1}:{minute,count:1})
  if(calls.get(holder.id).count>120)return res.writeHead(429,{'Retry-After':'60'}).end()
  const chunks=[]
  let size=0
  for await(const chunk of req){size+=chunk.length;if(size>64*1024)return res.writeHead(413).end();chunks.push(chunk)}
  let message
  try{message=JSON.parse(Buffer.concat(chunks).toString('utf8'))}
  catch{message=null}
  const site=`${origin?'https':'http'}://${req.headers.host}`,mayPrepare=holder.may_prepare===1
  const {status,body}=await answerMessage(message,req.headers,{instructions,tools:{list:()=>assistant.list(mayPrepare),call:(name,args)=>assistant.call(holder.account_id,mayPrepare,site,name,args)}})
  if(!body)return res.writeHead(status).end()
  res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(body))
}
// The site may have stopped before the last people who joined got shifts.
if(pilot&&workspace)planJoined()
return Object.assign(handle,{serveAssistant,planJoined})
async function handle(req,res,url,sessionHash,session) {
  if(workspace&&req.method==='POST')res.once('close',checks.refresh)
  const path=url.pathname
  const signedIn = pilot ? session && {...session.user,space:session.space} : sessionHash && sessionFor.get(sessionHash,now())
  const canPreview=Boolean(!pilot&&signedIn&&workspace.context(signedIn.id).role==='owner')
  const previewId=/(?:^|;\s*)workforce_preview=(W-[A-F0-9]{16})(?:;|$)/.exec(req.headers.cookie||'')?.[1]
  const switchable=canPreview?testAccounts.all(signedIn.id):null
  const target=switchable?.find(person=>person.id===previewId)
  const account=canPreview?{...(target||signedIn),preview:Boolean(target),switchable,ownerName:`${signedIn.first_name} ${signedIn.last_name}`}:signedIn
  if(account)account.site=`${origin?'https':'http'}://${req.headers.host}`
  if(account)account.assistant=withAssistant
  if((path==='/assistant'||path.startsWith('/assistant/'))&&account&&(!withAssistant||!isCommander(workspace.context(account.id))))return req.method==='GET'?redirect(res,'/overview'):res.writeHead(403).end()
  if(req.method==='GET'){
    if(path==='/assistant/workforce.mcpb'){
      if(!account)return redirect(res,'/login')
      return res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="workforce.mcpb"'}).end(assistantPackage(account.site))
    }
    if(path==='/activity-alerts'){
      if(!account)return res.writeHead(401).end()
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Unread':workspace.unread(account.id)}).end(actionAlerts(account,workspace.context(account.id)))
    }
    if(path==='/people/find'){
      const rows=account&&findPeople(account,workspace.context(account.id),url.searchParams)
      return res.writeHead(rows?200:400,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(rows||[]))
    }
    if(path==='/events/ranking'){
      const ranked=account&&rankStaff(db,workspace,account.id,url.searchParams)
      const context=ranked&&workspace.context(account.id)
      const names=ranked&&new Map(workspace.roster(context.role==='employee'?{...context,role:'manager'}:context).map(p=>[p.id,`${p.first_name} ${p.last_name}${p.deputy?' · סגן':''}`]))
      const rows=ranked&&ranked.map(row=>({...row,name:names.get(row.id)}))
      return res.writeHead(rows?200:400,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(rows))
    }
    if(fonts.has(path))return res.writeHead(200,{'Content-Type':'font/woff2','Cache-Control':'public, max-age=31536000, immutable'}).end(fonts.get(path))
    if(path==='/theme.mjs')return res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(themeScript)
    if(path==='/account.css')return res.writeHead(200,{'Content-Type':'text/css; charset=utf-8'}).end(workspaceCss)
    if(path==='/workspace-pickers.mjs'||path==='/date-time-input.mjs')return res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(path==='/workspace-pickers.mjs'?pickerScript:dateTimeModule)
    if(path==='/profile/photo'){
      const id=url.searchParams.get('id')||''
      const photo=account&&workspace.visibleProfile(account.id,id,workspace.context(account.id))&&workspace.profilePhoto(id)
      return photo?res.writeHead(200,{'Content-Type':photo.photo_type}).end(photo.photo):res.writeHead(404).end()
    }
    if(path==='/workload/replanning'){
      const job=account&&[...replans.values()].find(job=>job.id===url.searchParams.get('id'))
      return res.writeHead(account?200:400,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({running:Boolean(job?.running)}))
    }
    if(pilot&&path==='/invite'){
      if(!account)return redirect(res,'/login')
      return workspace.context(account.id).role==='owner'?respond(res,200,'invite','',account):redirect(res,'/people')
    }
    if(path==='/')return redirect(res,account?'/overview':'/login')
    if(['/overview','/account','/people','/profile','/requests','/calendar','/notifications','/tasks','/events','/workload','/assistant'].includes(path)){
      if(!account)return redirect(res,'/login')
      if(path==='/events'&&!hasEvents(workspace.context(account.id)))return redirect(res,'/calendar?scope=personal')
      if(path==='/profile'&&!workspace.visibleProfile(account.id,url.searchParams.get('id')||'',workspace.context(account.id)))return respond(res,404,'profile','הפרופיל אינו זמין.',account)
      if(path==='/requests')workspace.readRequests(account.id,workspace.context(account.id))
      respond(res,200,path.slice(1),'',account,url.searchParams)
      // This visit still marks the new rows. The count starts again from the next notice.
      if(path==='/notifications')workspace.readNotifications(account.id)
      return
    }
    if(pilot&&path==='/link'){
      const token=url.searchParams.get('token')||'',link=pilot.findLink(token)
      return respond(res,link?200:400,'link','',null,link&&{...link,token})
    }
    if(path==='/login'||path==='/register'||pilot&&['/join','/forgot'].includes(path))return account?redirect(res,'/overview'):respond(res,200,path.slice(1))
  }
  const operation=Object.hasOwn(workspacePosts,path)?workspacePosts[path]:null
  const previewAction=path==='/people/preview'
  if(req.method!=='POST'||(!operation&&!previewAction&&!(pilot&&['/join','/forgot','/link'].includes(path))&&!['/login','/register','/logout'].includes(path)))return res.writeHead(404).end()
  if(req.headers.origin!==(origin?.origin||`http://${req.headers.host}`)&&!fromForwarded(req))return res.writeHead(403).end()
  if(pilot&&(previewAction||path==='/account/profile'))return res.writeHead(403).end()
  if(path==='/logout'){
    if(pilot && sessionHash)pilot.logout(sessionHash)
    else if(sessionHash)db.prepare('DELETE FROM account_sessions WHERE token_hash=?').run(sessionHash)
    res.setHeader('Set-Cookie',pilot?cookie('',0):[cookie('',0),previewCookie('',0)]);return redirect(res,'/login')
  }
  const view=operation?.view||path.slice(1)
  const context=account&&workspace.context(account.id)
  if(previewAction){
    if(!canPreview)return res.writeHead(403).end()
  }else if(operation){
    if(!account)return redirect(res,'/login')
    if(path.startsWith('/events')&&!hasEvents(context))return res.writeHead(403).end()
    if(operation.ownerOnly&&context.role!=='owner')return respond(res,403,'account','אין לך הרשאה לבצע את הפעולה.',account)
  }else if(path!=='/link'){
    if(account)return redirect(res,'/overview')
  }
  const contentType=req.headers['content-type']||''
  const multipart=['/account/profile','/account/photo'].includes(path)&&contentType.startsWith('multipart/form-data;')
  if(!multipart&&!contentType.startsWith('application/x-www-form-urlencoded'))return res.writeHead(415).end()
  try{
    const chunks=[]
    let size=0
    // An activity can name every member of a team of 1,000, twice.
    const most=multipart?280*1024:account?128*1024:8192
    for await(const chunk of req){size+=chunk.length;if(size>most)return res.writeHead(413).end();chunks.push(chunk)}
    const body=Buffer.concat(chunks)
    let data=multipart?await new Response(body,{headers:{'content-type':contentType}}).formData():new URLSearchParams(body.toString('utf8'))
    if(pilot&&account&&pilot.session(sessionHash)?.user.id!==account.id)return redirect(res,'/login')
    if(previewAction){
      const id=data.get('accountId')||''
      if(!id){
        res.setHeader('Set-Cookie',previewCookie('',0))
        return redirect(res,'/people')
      }
      if(!switchable.some(person=>person.id===id))return res.writeHead(400).end()
      res.setHeader('Set-Cookie',previewCookie(id,lifetime))
      return redirect(res,'/people')
    }
    if(operation){
      if(path==='/requests/review'&&data.get('decision')==='approve'){
        const reader=workspace.context(account.id),request=workspace.requests(account.id,reader).find(r=>r.id===Number(data.get('requestId')))
        if(request&&workspace.savedEffect(account.id,reader,request))await checks.ready(request.id)
      }
      const fresh=workspace.context(account.id)
      if(operation.ownerOnly&&fresh.role!=='owner')return res.writeHead(403).end()
      if(path==='/assistant/approve'){
        const error=await approvePrepared(account,data)
        return error?respond(res,409,view,error,account):redirect(res,'/assistant?done=approved')
      }
      if(path==='/assistant/reject')return redirect(res,'/assistant'+(changes.close(account.id,Number(data.get('change'))||0,'rejected')?'?done=rejected':''))
      if(path.startsWith('/assistant/keys')){
        // A key belongs to the person who signed in, not to an account that the main manager only looks at.
        if(account.preview)return res.writeHead(403).end()
        if(path==='/assistant/keys/revoke')return redirect(res,'/assistant'+(assistantKey.revoke(account.id,data.get('key'))?'?done=revoked#connect':''))
        const made=assistantKey.create(account.id,data.get('label')||'',data.get('scope')==='prepare',account.space||null)
        account.assistantKey=made.token
        account.assistantFailed=Boolean(made.error)
        return respond(res,made.error?400:200,view,made.error||'',account)
      }
      if(path==='/workload/replan'){
        const query=new URLSearchParams([...data].filter(([key])=>['mode','date','week','month','scope','from','to'].includes(key)))
        if(!workspace.mayReplan(account.id,fresh,Number(data.get('team'))))return respond(res,403,view,'אין הרשאה לתכנן מחדש את המשמרות של הצוות הזה.',account,query)
        const job=startReplan(account,data)
        // A short plan is ready at once. For a longer one the page opens and waits.
        await Promise.race([job.done,new Promise(resolve=>setTimeout(resolve,700))])
        query.set('replan',job.id)
        return redirect(res,'/workload?'+query)
      }
      const outcome=await perform({update:(...given)=>operation.update(...given,req)},account,data,context=>(!operation.ownerOnly||context.role==='owner')&&!(pilot&&pilot.session(sessionHash)?.user.id!==account.id))
      if(outcome.refused)return res.writeHead(403).end()
      const {error}=outcome
      data=outcome.data
      if(error?.preview){
        account.replacements=error.preview
        return respond(res,200,view,'',account,data)
      }
      if(error?.location)return redirect(res,error.location)
      if(error?.session)return createSession(res,account.id,error.session)
      if(error?.show)return respond(res,200,view,'',account,error.show)
      if(['/workload/solve','/workload/approve','/workload/fill'].includes(path)){
        const query=new URLSearchParams([...data].filter(([key])=>['mode','date','week','month','scope','from','to','open'].includes(key)))
        if(error)return respond(res,400,view,error,account,query)
        query.set('solved',path==='/workload/approve'?data.get('undo')==='1'?'undone':'approved':'1')
        return redirect(res,'/workload?'+query+'#exceptions')
      }
      if(!error&&path==='/assistant/back')return redirect(res,'/assistant?done=back')
      if(!error&&path==='/people/invite')return respond(res,200,'invite','',account)
      if(!error&&pilot&&path==='/people/teams/archive')pilot.revoke(account.space,account.id,Number(data.get('teamId')))
      // A commander sees what the cancellation did to the schedule. The person's own page stays as it was.
      if(!error&&path==='/requests/cancel'&&fresh.role!=='employee')return redirect(res,'/requests?'+new URLSearchParams({open:data.get('requestId'),done:'cancelled',moved:data.get('moved')||'0'}))
      if(!error&&path==='/notifications/reply')return redirect(res,'/notifications?answered='+encodeURIComponent(data.get('answer')))
      if(path==='/calendar/staffing'&&error?.warning)account.staffing=error.warning
      if(path==='/calendar/staffing'){
        const query=new URLSearchParams({mode:data.get('mode')||'day',date:parseDateInput(data.get('date'))||'',scope:data.get('scope')||''})
        for(const key of ['from','to'])if(data.has(key))query.set(key,data.get(key))
        if(!error)return redirect(res,'/calendar?'+query)
        for(const key of ['staff','starts','stops'])query.set(key,data.get(key)||'')
        if(error.warning)return respond(res,200,'calendar','',account,query)
        query.set('staffError','1')
        return respond(res,400,'calendar',error,account,query)
      }
      if(!error&&['/tasks','/tasks/edit'].includes(path)){
        const date=parseDateInput(data.get('start'))
        const scope=context.role==='owner'?`team-${Number(data.get('team'))}`:'team'
        return redirect(res,`/calendar?mode=day&date=${date}&scope=${scope}`)
      }
      if(!error&&path==='/people/permissions')return redirect(res,'/people?panel=permissions&saved=1&member='+encodeURIComponent(data.get('accountId')))
      if(!error&&['/people/approval','/people/deputy-approval'].includes(path)&&data.get('panel')==='permissions')
        return redirect(res,'/people?panel=permissions&saved=1')
      if(['/people/manager','/people/deputy','/people/approval'].includes(path)&&!error)return redirect(res,'/people?openTeam='+Number(data.get('team'))+'#team-'+Number(data.get('team')))
      let query=null
      if(path==='/tasks/edit'){
        data.set('edit',data.get('taskId')||'')
        query=data
      }
      if(['/people/transfer','/people/remove','/people/reset-link'].includes(path))query=new URLSearchParams({id:data.get('accountId')||''})
      if(path==='/people/transfer-inline'){
        if(error)query=new URLSearchParams({transferPerson:data.get('accountId')||''})
        else return redirect(res,`/people?openTeam=${encodeURIComponent(data.get('team'))}#team-${encodeURIComponent(data.get('team'))}`)
      }
      // A refused decision shows the request open, with its warning.
      if(error&&path==='/requests/review')query=new URLSearchParams({open:data.get('requestId')||''})
      return error?respond(res,400,view,error,account,query||(['/tasks','/events','/requests'].includes(path)?data:undefined)):
        redirect(res,'/'+view+(query?'?'+query:''))
    }
    const password=data.get('password')||''
    if(pilot&&path==='/link'){
      const token=data.get('token')||'',link=pilot.findLink(token)
      if(!link)return respond(res,400,view,'',null,null)
      if(link.purpose==='signup'){
        if(!pilot.useLink(token))return respond(res,400,view,'',null,null)
        const {code,...details}=link.payload
        await turnToSave()
        const result=pilot.register({...details,code,verified:true,today:calendarPeriod().current.toISOString().slice(0,10)})
        return result.error?respond(res,400,code===null?'register':'join',result.error):welcome(res,result)
      }
      if(link.purpose==='email'){
        const error=pilot.useLink(token)?pilot.setEmail(link.account_id,link.payload.email,true):'הקישור אינו תקף.'
        return error?respond(res,400,'login',error):redirect(res,'/account?saved=email')
      }
      const error=passwordError(password)
      if(error)return respond(res,400,view,error,null,{...link,token})
      const {salt,verifier}=await hashPassword(password)
      if(!pilot.useLink(token)||!pilot.setPassword(link.account_id,salt,verifier))return respond(res,400,view,'',null,null)
      return createSession(res,link.account_id)
    }
    const key=(data.get(path==='/login'?'identifier':'email')||'').trim().toLowerCase()
    // Preserve only non-secret fields, never the password or invitation code.
    const retry=pilot && ['/register','/join'].includes(path) ? {
      firstName:(data.get('firstName')||'').slice(0,60), lastName:(data.get('lastName')||'').slice(0,60),
      email:key.slice(0,254), teamName:(data.get('teamName')||'').slice(0,80), samples:data.has('samples')
    } : null
    if(rateLimited(key)){
      res.setHeader('Retry-After','60')
      return respond(res,429,view,'בוצעו יותר מדי ניסיונות. נסו שוב בעוד דקה.',null,retry)
    }
    if(path==='/forgot'){
      if(!mailer)return respond(res,400,view)
      const id=validEmail(key)&&pilot.recoverable(key)
      // Not awaited, so the response time does not reveal whether the account exists.
      if(id)mailLink(req,'reset',{account:id,address:key}).catch(error=>log.failure('Mail failed',error))
      return respond(res,200,'sent')
    }
    if(pilot&&(path==='/register'||path==='/join')){
      const first=data.get('firstName')?.trim(),last=data.get('lastName')?.trim()
      const invalid=!first||!last||first.length>60||last.length>60||!validEmail(key)?'יש למלא שם פרטי, שם משפחה וכתובת אימייל תקינה.':passwordError(password)
      if(invalid)return respond(res,400,view,invalid,null,retry)
      const details={first,last,email:key,...await hashPassword(password),teamName:data.get('teamName')?.trim(),
        code:path==='/join'?data.get('code')||'':null,samples:data.has('samples')}
      if(mailer){
        const checked=pilot.check(details)
        if(checked.error&&!checked.taken)return respond(res,400,view,checked.error,null,retry)
        try{await mailLink(req,checked.taken?'exists':'signup',{address:key,payload:checked.taken?null:details})}
        catch(error){
          log.failure('Mail failed',error)
          return respond(res,502,view,'לא הצלחנו לשלוח את האימייל. נסו שוב בעוד כמה דקות.',null,retry)
        }
        return respond(res,200,'sent')
      }
      await turnToSave()
      const result=pilot.register({...details,today:calendarPeriod().current.toISOString().slice(0,10)})
      if(result.error)return respond(res,400,view,result.error,null,retry)
      if(path==='/join')forgetAttempt(key)
      return welcome(res,result)
    }
    if(path==='/register'){
      const first=data.get('firstName')?.trim(),last=data.get('lastName')?.trim(),email=data.get('email')?.trim().toLowerCase()
      if(!first||!last||first.length>60||last.length>60||!email||email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<12||password.length>128)
        return respond(res,400,view,'יש למלא שם, אימייל תקין וסיסמה של 12 תווים לפחות.')
      const id='W-'+randomBytes(8).toString('hex').toUpperCase()
      const {salt,verifier}=await hashPassword(password)
      const inserted=db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING').run(id,email,first,last,salt,verifier)
      if(!inserted.changes)return respond(res,409,view,'לא ניתן ליצור חשבון עם האימייל הזה.')
      return createSession(res,id)
    }
    const identifier=data.get('identifier')?.trim()||''
    const candidate=identifier.length<=254&&(pilot?pilot.lookup(identifier):accountFor.get(identifier.toLowerCase(),identifier.toUpperCase()))
    if(!await matches(password,candidate))return respond(res,401,view,'פרטי ההתחברות שגויים.')
    forgetAttempt(key)
    return createSession(res,candidate.id)
  }catch(error){
    if(multipart&&error instanceof TypeError)return res.writeHead(400).end()
    throw error
  }
}
}

const localDatabase=pilot?null:openAccountDatabase()
const defaultHandler=createHandler(localDatabase)
const handlers=new WeakMap()
function handlerFor(db) {
  if(!handlers.has(db))handlers.set(db,createHandler(db))
  return handlers.get(db)
}
const localAuthority=host==='::1'?'[::1]':'127.0.0.1'
// Hosts ask this before they send visitors. It answers only when the database does.
function healthy() {
  try{
    if(pilot)pilot.assertReadable()
    else localDatabase.prepare('SELECT 1 FROM accounts LIMIT 1').get()
    return true
  }catch(error){
    log.failure('Health check failed',error)
    return false
  }
}
export const server=http.createServer(async(req,res)=>{
  const request=traffic.follow(req,res)
  try{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    // With no-referrer, browsers send Origin: null on form posts and the origin check rejects them.
    res.setHeader('Referrer-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    if(origin)res.setHeader('Strict-Transport-Security','max-age=31536000')
    if(req.method==='GET'&&req.url==='/healthz'){
      const well=healthy()
      return res.writeHead(well?200:503,{'Content-Type':'text/plain'}).end(well?'ok':'unavailable')
    }
    const listeningPort=server.address().port
    const hosts=origin?[origin.host]:[`${localAuthority}:${listeningPort}`]
    if(host==='127.0.0.1')hosts.push(`localhost:${listeningPort}`)
    if(forwarded)hosts.push(forwarded)
    if(!hosts.includes(req.headers.host))return res.writeHead(403).end()
    if(!req.url.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\'))return res.writeHead(400).end()
    const url=new URL(req.url,'http://localhost')
    if(url.pathname==='/mcp'){
      if(!withAssistant)return res.writeHead(404).end()
      // Apps on this computer send no Origin. A web page does, and none may use this address.
      if(req.headers.origin!==undefined)return res.writeHead(403).end()
      if(req.method!=='POST')return res.writeHead(405,{Allow:'POST'}).end()
      const key=readKey(req.headers.authorization),db=key&&(pilot?key.space&&pilot.space(key.space):!key.space&&localDatabase)
      if(!db)return res.writeHead(401,{'WWW-Authenticate':'Bearer'}).end()
      return await (pilot?handlerFor(db):defaultHandler).serveAssistant(req,res,key)
    }
    const token=/(?:^|;\s*)workforce_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'')?.[1]
    const hash=token&&tokenHash(token)
    const session=pilot?.session(hash)
    const handler=session?handlerFor(session.db):defaultHandler
    await handler(req,res,url,hash,session)
  }catch(error){
    request.failed(error)
    if(!res.headersSent)res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8'})
    res.end('אירעה תקלה. נסו שוב.\nמספר התקלה: '+request.id)
  }
})
server.on('close',()=>{
  traffic.summarize()
  localDatabase?.close()
})
setInterval(traffic.summarize,summaryMs).unref()
// Browsers keep a connection for the next page. Closing it early can lose a form that is just being sent.
server.keepAliveTimeout=65000
server.listen(port,host,()=>{
  if(demo)return
  console.log(`Workforce accounts: ${origin?.origin||'http://'+localAuthority+':'+server.address().port}/login`)
  log.info('Server started',{port:server.address().port,node:process.versions.node,storage:pilot?'pilot':'local',level:logging.level})
  // A host stops the server this way. Requests that are being answered get a few seconds to end.
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{
    log.info('Server stopping',{signal})
    server.close(()=>{
      pilot?.close()
      process.exit(0)
    })
    server.closeIdleConnections()
    setTimeout(()=>server.closeAllConnections(),5000).unref()
  })
  process.on('uncaughtExceptionMonitor',error=>log.failure('Server crashed',error))
})
