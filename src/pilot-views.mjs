import { escapeHtml as esc } from './workspace-layout.mjs'

export function pilotForm(view, retry=null) {
  const login = view === 'login', join = view === 'join'
  const label = login ? 'התחברות' : join ? 'הצטרפות לצוות' : 'פתיחת סביבת ניסיון'
  const username = login
    ? '<label>שם משתמש או מזהה התחברות<input name="identifier" autocomplete="username" maxlength="32" required dir="ltr"></label>'
    : `<label>שם משתמש בדוי<input name="username"${retry?' value="'+esc(retry.username)+'"':''} placeholder="teamlead27" autocomplete="username" minlength="3" maxlength="32" required dir="ltr" aria-describedby="alias-hint"></label><small id="alias-hint">הכינוי יוצג לצוות. התחילו באות באנגלית והשתמשו באותיות באנגלית ובספרות.</small>`
  const extra = login ? '' : join
    ? '<label>קוד הזמנה חד־פעמי<input name="code" dir="ltr" autocomplete="off" maxlength="32" required></label>'
    : `<label>שם הצוות הראשון<input name="teamName"${retry?' value="'+esc(retry.teamName)+'"':''} placeholder="למשל, צוות הקבלה" maxlength="80" required></label>`
  return `<form class="pilot-form" method="post" action="/${view}">
      ${extra}${username}
      <label>סיסמה<input type="password" name="password" autocomplete="${login?'current-password':'new-password'}" ${login?'':'minlength="12" aria-describedby="password-help"'} maxlength="128" required dir="ltr"></label>
      ${login?'':'<small id="password-help">בחרו סיסמה ייחודית לניסיון, באורך 12 תווים לפחות. בשלב זה אין שחזור סיסמה.</small>'}
      ${view==='register'?`<label class="pilot-sample"><input name="samples" type="checkbox"${!retry||retry.samples?' checked':''}>להוסיף 4 עובדים לדוגמה ומשמרות ל־5 ימים</label>`:''}
      <button class="primary">${label}</button>
    </form>
    <div class="pilot-links">${login?'<a href="/register">פתיחת סביבת ניסיון</a>':'<a href="/login">חזרה להתחברות</a>'}
    ${join?'<a href="/register">פתיחת סביבה משלי</a>':'<a href="/join">יש לי קוד הזמנה</a>'}</div>`
}

export function pilotWelcome(owner, hasTasks) {
  return `<section class="panel pilot-intro"><h2>${owner?'סביבת הניסיון שלך':'הצטרפת לצוות'}</h2>
    <p>השתמשו בנתונים בדויים בלבד. אין להזין פרטים אישיים, מידע רגיש או מידע מבצעי.</p>
    <div class="pilot-links">
      <a href="/calendar">${owner?'לוח הצוות':'המשמרות בצוות'}</a>
      ${owner?`<a href="/people#invite">הזמנת חברים</a><a href="/tasks">${hasTasks?'עריכת משימות':'יצירת משימה ראשונה'}</a>`:'<a href="/calendar?scope=personal">הלוח האישי שלי</a>'}
    </div></section>`
}

export function pilotInvitations(teams, pending, issued) {
  if (!teams.length) return ''
  return `<section class="panel pilot-invite" id="invite">
    <h2>הזמנה לצוות</h2>
    <p>כל קוד מאפשר לאדם אחד להצטרף כעובד במשך 24 שעות. יצירת קוד חדש מבטלת את הקוד הקודם של אותו צוות.</p>
    <form method="post" action="/people/invite#invite">
      <label>צוות<select name="team">${teams.map(t=>`<option value="${t.id}"${t.id===issued?.team?' selected':''}>${esc(t.name)}</option>`).join('')}</select></label>
      <button class="primary">יצירת קוד הזמנה</button>
    </form>
    ${issued?`<div role="status"><label>קוד חד־פעמי לצוות ${esc(teams.find(t=>t.id===issued.team)?.name)}
      <input data-invite-code dir="ltr" readonly value="${esc(issued.code)}"></label>
      <button type="button" data-copy-code hidden>העתקת הקוד</button>
      <p>הקוד מוצג רק עכשיו. שלחו אותו באופן פרטי ובקשו לבחור ״יש לי קוד הזמנה״ במסך ההתחברות.</p></div>`:''}
    ${teams.filter(t=>pending.has(t.id)).map(t=>`<form method="post" action="/people/revoke#invite">
      <input type="hidden" name="team" value="${t.id}"><span>קוד פעיל · ${esc(t.name)}</span><button>ביטול קוד</button></form>`).join('')}
    <p>לאחר ההצטרפות אפשר למנות מנהל מתוך הצוות כדי שיטפל בבקשות היעדרות.</p>
  </section>`
}
