import { displayRole, escapeHtml as esc } from '../workspace-layout.mjs'
import { timeSpan, utcStamp } from '../workspace-ui.mjs'
import { avatar, displayName, noticeText } from './format.mjs'
import { pilotAccount } from '../pilot-views.mjs'

// What belongs to the person who signed in: notices, picture and details.
export function accountPages({workspace, pilot, mailer}) {
  function renderNotifications(account,params) {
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

  function renderAccount(account,context,params) {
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

  return {renderNotifications, renderAccount}
}
