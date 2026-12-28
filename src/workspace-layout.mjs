import { hasEvents, isCommander } from './permissions.mjs'
import { icon } from './workspace-ui.mjs'
import { personField } from './people-lists.mjs'
export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const roleLabels = {owner:'מנהל ראשי',manager:'מנהל צוות',employee:'עובד'}

export const displayRole = person => person.deputy ? 'סגן מנהל הצוות' : roleLabels[person.role || 'employee']

export const brand='<strong class="brand"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span class="brand-name">מערכת ניהול כוח אדם</span></strong>'

// On phones the main links form a bottom bar and the rest open from the "more" button.
const mainLinks=[['overview','תמונת מצב'],['calendar','לוח זמנים'],['tasks','משימות'],['requests','בקשות ואישורים','בקשות']]
const moreLinks=[['people','כוח אדם'],['workload','חלוקת עומסים'],['events','פעילויות חד־פעמיות'],['assistant','עוזר AI'],['notifications','התראות'],['account','החשבון שלי']]

export const previewOptions=account=>[{id:'',name:`${account.ownerName} · מנהל ראשי`,selected:!account.preview},
  ...account.switchable.map(person=>({id:person.id,name:`${person.first_name} ${person.last_name}`,selected:person.id===account.id}))]

export function renderWorkspaceLayout({view,title,note,content,account,context,accountAvatar,unread,requestBadge}) {
  // Whoever decides sees how many requests wait, until they are decided. An employee sees how many changed since the last visit.
  const badges={requests:requestBadge,notifications:unread}
  const link=([id,label,short])=>`<a href="/${id}"${view===id||id==='people'&&['profile','invite'].includes(view)?' aria-current="page"':''}>${icon(id)}<span${short?` data-short="${short}"`:''}>${label}</span>${badges[id]?` <em>${badges[id]}</em>`:''}</a>`
  const name=`${escapeHtml(account.first_name)} ${escapeHtml(account.last_name)}`
  const role=`<small>${displayRole(context)}${context.team?' · '+escapeHtml(context.team.team_name):''}</small>`
  const person=`<span class="workspace-account-name">${accountAvatar}<span><b>${name}${account.preview?' · בדיקה':''}</b>${role}</span></span>`
  const accountMenu=account.switchable?`<details class="workspace-account-switch"><summary>${person}</summary>
    <div class="panel"><form method="post" action="/people/preview">${personField({label:'מעבר לחשבון בדיקה',name:'accountId',kind:'preview',options:previewOptions(account)})}<button>מעבר לחשבון</button></form><a href="/account">החשבון שלי</a></div></details>`:
    `<a class="workspace-account" href="/account">${person}</a>`
  const bell=`<a class="header-bell" href="/notifications" aria-label="התראות${unread?` · ${unread} חדשות`:''}">${icon('notifications')}${unread?`<em>${unread}</em>`:''}</a>`
  const theme=`<button type="button" class="header-theme" data-theme-toggle hidden aria-label="מצב כהה" title="מצב כהה">${icon('theme')}${icon('sun')}</button>`
  return `<header>${brand}<div class="header-tools">${bell}${theme}${accountMenu}</div></header>
    <div class="shell workspace-layout"><aside class="workspace-sidebar" id="appNavigation">
      <nav aria-label="ניווט ראשי">${mainLinks.map(link).join('')}
        <button type="button" class="nav-more" popovertarget="nav-more">${icon('more')}<span>עוד</span></button>
        <div class="nav-rest" id="nav-more" popover>${moreLinks.filter(([id])=>(id!=='events'||hasEvents(context))&&(id!=='assistant'||account.assistant&&isCommander(context))).map(link).join('')}</div></nav>
    </aside><main class="workspace-main account-form"><div class="top"><h1>${escapeHtml(title)}</h1>${note?`<p class="today-line">${note}</p>`:''}</div>${content}</main></div>`
}
