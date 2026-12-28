import { isCommander } from '../permissions.mjs'
import { brand, escapeHtml as esc, renderWorkspaceLayout } from '../workspace-layout.mjs'
import { pilotForm, pilotIntro, pilotInvitations, pilotTabs, pilotTitles } from '../pilot-views.mjs'
import { calendarPeriod, renderWorkspaceCalendar } from '../workspace-calendar.mjs'
import { avatar, dayName } from './format.mjs'
import { decides, mayDecide } from '../request-decisions.mjs'
import { authBoard, demoSignIn } from './sign-in.mjs'
import { renderAssistant } from '../assistant-views.mjs'

// The whole page around each view: title, alerts, menu and message.
export function pageFrame({workspace, undecided, changes, pilot, mailer, demo, renderOverview, renderGaps, renderWorkload, assistantKey, renderEvents, renderDirectory, renderTaskPage, renderNotifications, renderRequests, renderAccount, renderPersonProfile}) {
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
    if(view==='tasks')return renderTaskPage(context,params)
    if(view==='notifications')return renderNotifications(account,params)
    if(view==='requests')return renderRequests(account,context,params)
    return renderAccount(account,context,params)
  }

  return {actionAlerts, render}
}
