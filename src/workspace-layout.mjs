import { hasEvents } from './permissions.mjs'
export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const roleLabels = {owner:'מנהל ראשי',manager:'מנהל צוות',employee:'עובד'}

export const displayRole = person => person.deputy ? 'סגן מנהל הצוות' : roleLabels[person.role || 'employee']

const links = [
  ['overview','◫','תמונת מצב'],['calendar','▦','לוח זמנים'],['people','♙','כוח אדם'],
  ['workload','▥','חלוקת עומסים'],['tasks','☷','משימות'],['events','◇','פעילויות חד־פעמיות'],
  ['requests','✓','בקשות ואישורים'],['account','♙','החשבון שלי']
]

export function renderWorkspaceLayout({view,title,content,account,context,accountAvatar,unread,unreadRequests}) {
  const navigation=links.filter(([id])=>id!=='events'||hasEvents(context)).map(([id,icon,label])=>`<a href="/${id}"${view===id||id==='people'&&view==='profile'?' aria-current="page"':''}><span aria-hidden="true">${icon}</span>${label}${id==='requests'&&unreadRequests?` <em>${unreadRequests}</em>`:''}</a>`).join('')
  const name=`${escapeHtml(account.first_name)} ${escapeHtml(account.last_name)}`
  const accountMenu=account.switchable?`<details class="workspace-account-switch"><summary><span class="workspace-account-name">${accountAvatar}${name}${account.preview?' · בדיקה':''}</span></summary>
    <div class="panel"><form method="post" action="/people/preview"><label>מעבר לחשבון בדיקה<select name="accountId">
    <option value="">${escapeHtml(account.ownerName)} · מנהל ראשי</option>${account.switchable.map(person=>`<option value="${escapeHtml(person.id)}"${person.id===account.id?' selected':''}>${escapeHtml(person.first_name)} ${escapeHtml(person.last_name)}</option>`).join('')}</select></label><button>מעבר לחשבון</button></form><a href="/account">החשבון שלי</a></div></details>`:
    `<a class="workspace-account workspace-account-name" href="/account">${accountAvatar}${name}</a>`
  return `<header><strong>מערכת ניהול כוח אדם</strong>${accountMenu}</header>
    <div class="shell workspace-layout"><aside class="workspace-sidebar" id="appNavigation">
      <div class="profile workspace-profile-card">${accountAvatar}<div><b>${name}</b><small>${displayRole(context)}${context.team?' · '+escapeHtml(context.team.team_name):''}</small></div></div>
      <nav aria-label="ניווט ראשי">${navigation}<form method="post" action="/notifications/read"><button${view==='notifications'?' aria-current="page"':''}><span aria-hidden="true">◉</span>התראות${unread?` <em>(${unread})</em>`:''}</button></form></nav>
    </aside><main class="workspace-main account-form"><div class="top"><h1>${escapeHtml(title)}</h1></div>${content}</main></div>`
}
