export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const roleLabels = {owner:'מנהל ראשי',manager:'מנהל צוות',employee:'עובד'}

const links = [
  ['overview','◫','תמונת מצב'],['calendar','▦','לוח זמנים'],['people','♙','כוח אדם'],
  ['workload','▥','חלוקת עומסים'],['tasks','☷','משימות'],['events','◇','פעילויות חד־פעמיות'],
  ['requests','✓','בקשות ואישורים'],['account','♙','החשבון שלי']
]

export function renderWorkspaceLayout({view,title,content,account,context,unread,unreadRequests}) {
  const navigation=links.map(([id,icon,label])=>`<a href="/${id}"${view===id||id==='people'&&view==='profile'?' aria-current="page"':''}><span aria-hidden="true">${icon}</span>${label}${id==='requests'&&unreadRequests?` <em>${unreadRequests}</em>`:''}</a>`).join('')
  return `<header><strong>מערכת ניהול כוח אדם</strong><a class="workspace-account" href="/account">${escapeHtml(account.first_name)} ${escapeHtml(account.last_name)}</a></header>
    <div class="shell workspace-layout"><aside class="workspace-sidebar" id="appNavigation">
      <div class="profile"><b>${escapeHtml(account.first_name)} ${escapeHtml(account.last_name)}</b><small>${roleLabels[context.role]}${context.team?' · '+escapeHtml(context.team.team_name):''}</small></div>
      <nav aria-label="ניווט ראשי">${navigation}<form method="post" action="/notifications/read"><button${view==='notifications'?' aria-current="page"':''}><span aria-hidden="true">◉</span>התראות${unread?` <em>(${unread})</em>`:''}</button></form></nav>
    </aside><main class="workspace-main account-form"><div class="top"><h1>${escapeHtml(title)}</h1></div>${content}</main></div>`
}
