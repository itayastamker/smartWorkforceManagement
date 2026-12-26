import { escapeHtml as esc } from './workspace-layout.mjs'

// The three ways in stay visible together, so nobody opens a new workspace while trying to sign in.
export function pilotTabs(view) {
  const tabs=[['login','התחברות'],['register','סביבה חדשה'],['join','קוד הזמנה']]
  return `<nav class="view-modes auth-tabs" aria-label="דרכי כניסה">${tabs.map(([id,label])=>
    `<a href="/${id}"${id===view?' aria-current="page"':''}>${label}</a>`).join('')}</nav>`
}

export function pilotIntro(view) {
  if(view==='login')return 'נכנסים עם האימייל והסיסמה שנבחרו בהרשמה.'
  if(!['register','join'].includes(view))return ''
  const signIn='כבר יש לך חשבון? <a href="/login">מעבר להתחברות</a>'
  return (view==='join'?'למי שקיבל קוד מהמנהל הראשי ומצטרף בפעם הראשונה.':'פתיחת סביבה חדשה ונפרדת, עם צוות ראשון שבניהולך. אין להזין מידע רגיש.')+'<br>'+signIn
}

const emailField=(value='')=>`<label>אימייל<input name="email" type="email" value="${esc(value)}" autocomplete="email" maxlength="254" required dir="ltr"></label>`
const newPassword=(label='סיסמה')=>`<label>${label}<input type="password" name="password" autocomplete="new-password" minlength="12" aria-describedby="password-help" maxlength="128" required dir="ltr"></label>
  <small id="password-help">לפחות 12 תווים.</small>`
const nameFields=(first='',last='')=>`<label>שם פרטי<input name="firstName" value="${esc(first)}" autocomplete="given-name" maxlength="60" required></label>
  <label>שם משפחה<input name="lastName" value="${esc(last)}" autocomplete="family-name" maxlength="60" required></label>`
export const pilotTitles={login:'התחברות',join:'הצטרפות לצוות',register:'פתיחת סביבת ניסיון',forgot:'שחזור סיסמה',sent:'בדקו את האימייל',link:'המשך מהקישור'}

export function pilotForm(view, params=null, canMail=false) {
  if (view === 'sent') return `<p role="status">אם הפרטים נכונים, שלחנו קישור לכתובת שהוזנה. ההודעה יכולה להגיע גם לתיקיית הספאם.</p>`
  if (view === 'forgot') return canMail
    ? `<form class="pilot-form" method="post" action="/forgot"><p>נשלח קישור לבחירת סיסמה חדשה לכתובת האימייל המאומתת של החשבון.</p>${emailField()}<button class="primary">שליחת קישור</button></form>`
    : `<p>שליחת אימייל עדיין לא מופעלת במערכת. בקשו מהמנהל הראשי בארגון ליצור עבורכם קישור לאיפוס סיסמה, מתוך הפרופיל שלכם.</p>`
  if (view === 'link') return linkForm(params)
  const login = view === 'login', join = view === 'join'
  const fields = login
    ? `<label>אימייל, שם משתמש או מזהה התחברות<input name="identifier" autocomplete="username" maxlength="254" required dir="ltr"></label>
      <label>סיסמה<input type="password" name="password" autocomplete="current-password" maxlength="128" required dir="ltr"></label>`
    : `${join
      ? '<label>קוד הזמנה חד־פעמי<input name="code" dir="ltr" autocomplete="off" maxlength="32" required></label>'
      : `<label>שם הצוות הראשון<input name="teamName" value="${esc(params?.teamName||'')}" placeholder="למשל, צוות הקבלה" maxlength="80" required></label>`}
      ${nameFields(params?.firstName,params?.lastName)}${emailField(params?.email)}
      <small>השם יוצג לחברי הארגון. האימייל משמש לכניסה ולשחזור סיסמה, ומוצג רק לך ולמנהל הראשי.</small>${newPassword()}`
  return `<form class="pilot-form" method="post" action="/${view}">
      ${fields}
      ${view==='register'?`<label class="pilot-sample"><input name="samples" type="checkbox"${!params||params.samples?' checked':''}>להוסיף 4 עובדים לדוגמה ומשמרות ל־5 ימים</label>`:''}
      <button class="primary">${pilotTitles[view]}</button>
    </form>${login?'<div class="pilot-links"><a href="/forgot">שכחתי סיסמה</a></div>':''}`
}

// Mail scanners open links on their own, so nothing happens until the person presses the button.
function linkForm(link) {
  if (!link) return `<p>הקישור אינו תקף או שכבר נעשה בו שימוש. אפשר לבקש קישור חדש.</p>`
  const [text,fields,button] = {
    signup:['נשאר רק לאשר את כתובת האימייל.','','אישור והמשך'],
    email:['אישור הכתובת יאפשר להתחבר ולשחזר סיסמה באמצעותה.','','אישור הכתובת']
  }[link.purpose] || ['בחרו סיסמה חדשה. לאחר השמירה החשבון ינותק מכל המכשירים.',newPassword('סיסמה חדשה'),'שמירת הסיסמה']
  return `<form class="pilot-form" method="post" action="/link"><input type="hidden" name="token" value="${esc(link.token)}">
    <p>${text}</p>${fields}<button class="primary">${button}</button></form>`
}

export function pilotAccount(account, login, details, canMail, saved, owner, heading) {
  const current='<label>הסיסמה הנוכחית<input type="password" name="current" autocomplete="current-password" maxlength="128" required dir="ltr"></label>'
  const status=login.verified_at?'מאומת':'טרם אומת'
  return `${saved?`<p role="status">${{name:'השם עודכן.',email:'כתובת האימייל עודכנה.',sent:'שלחנו קישור לאישור הכתובת. הכתובת תתעדכן לאחר פתיחת הקישור.',password:'הסיסמה עודכנה ושאר המכשירים נותקו.'}[saved]||''}</p>`:''}
    <section class="panel profile-details">${heading}<dl>
      <dt>אימייל</dt><dd>${login.email?`<bdi>${esc(login.email)}</bdi> · ${status}`:'לא הוזן'}</dd>
      ${login.username===account.id.toLowerCase()?'':`<dt>שם משתמש</dt><dd><bdi>${esc(login.username)}</bdi></dd>`}
      <dt>מזהה התחברות</dt><dd><bdi>${esc(account.id)}</bdi></dd>${details}</dl>
      <form method="post" action="/logout"><button>התנתקות</button></form></section>
    ${login.verified_at?'':`<section class="panel"><p>${!login.email?'לחשבון אין אימייל, ולכן אי אפשר לשחזר סיסמה לבד. אפשר להוסיף אימייל כאן למטה.':
      canMail?'האימייל טרם אומת. כדי לאמת אותו, שמרו את הכתובת שוב בטופס האימייל ופתחו את הקישור שיישלח.':
      `אימות אימייל ייפתח לאחר הפעלת שליחת האימייל במערכת. ${owner?'עד אז אין דרך לשחזר את הסיסמה שלך, לכן שמרו אותה במקום בטוח.':'עד אז המנהל הראשי יכול ליצור קישור לאיפוס סיסמה.'}`}</p></section>`}
    <section class="panel"><h2>עדכון שם</h2><form method="post" action="/account/name">${nameFields(account.first_name,account.last_name)}<button class="primary">שמירת השם</button></form></section>
    <section class="panel"><h2>אימייל</h2><form method="post" action="/account/email">${emailField(login.email||'')}${current}<button>שמירת האימייל</button></form></section>
    <section class="panel"><h2>החלפת סיסמה</h2><form method="post" action="/account/password">${current}${newPassword('סיסמה חדשה')}<button>החלפת הסיסמה</button></form></section>`
}

export function pilotWelcome(owner, hasTasks) {
  return `<section class="panel pilot-intro"><h2>${owner?'סביבת הניסיון שלך':'הצטרפת לצוות'}</h2>
    <p>סביבת ניסיון. אין להזין מידע רגיש, מידע רפואי או מידע מבצעי.</p>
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
      <p>הקוד מוצג רק עכשיו. שלחו אותו באופן פרטי ובקשו לבחור ״קוד הזמנה״ במסך ההתחברות.</p></div>`:''}
    ${teams.filter(t=>pending.has(t.id)).map(t=>`<form method="post" action="/people/revoke#invite">
      <input type="hidden" name="team" value="${t.id}"><span>קוד פעיל · ${esc(t.name)}</span><button>ביטול קוד</button></form>`).join('')}
    <p>לאחר ההצטרפות אפשר למנות מנהל מתוך הצוות כדי שיטפל בבקשות היעדרות.</p>
  </section>`
}
