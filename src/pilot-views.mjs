import { escapeHtml as esc } from './workspace-layout.mjs'

const until=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',weekday:'long',hour:'2-digit',minute:'2-digit'})

// The three ways in stay visible together, so nobody opens a new workspace while trying to sign in.
export function pilotTabs(view) {
  const tabs=[['login','התחברות'],['register','סביבה חדשה'],['join','קוד הזמנה']]
  return `<nav class="view-modes auth-tabs" aria-label="דרכי כניסה">${tabs.map(([id,label])=>
    `<a href="/${id}"${id===view?' aria-current="page"':''}>${label}</a>`).join('')}</nav>`
}

export function pilotIntro(view) {
  if(view==='login')return 'נכנסים עם שם המשתמש והסיסמה שנבחרו בהרשמה.'
  const signIn='כבר יש לך חשבון? <a href="/login">מעבר להתחברות</a>'
  return (view==='join'?'למי שקיבל קוד מהמנהל הראשי ומצטרף בפעם הראשונה.':'פתיחת סביבה חדשה ונפרדת, עם צוות ראשון שבניהולך. אין להזין פרטים אישיים או מידע רגיש.')+'<br>'+signIn
}

export function pilotForm(view, retry=null) {
  const login = view === 'login', join = view === 'join'
  const label = login ? 'התחברות' : join ? 'הצטרפות לצוות' : 'פתיחת סביבת ניסיון'
  const username = login
    ? '<label>שם משתמש או מזהה התחברות<input name="identifier" autocomplete="username" maxlength="32" required dir="ltr"></label>'
    : `<label>שם משתמש בדוי<input name="username"${retry?' value="'+esc(retry.username)+'"':''} placeholder="teamlead27" autocomplete="username" minlength="3" maxlength="32" required dir="ltr" aria-describedby="alias-hint"></label><small id="alias-hint">הכינוי יוצג לצוות. התחילו באות באנגלית והשתמשו באותיות באנגלית ובספרות.</small>`
  const extra = login ? '' : join
    ? '<label>קוד הזמנה<input name="code" dir="ltr" autocomplete="off" maxlength="32" required></label>'
    : `<label>שם הצוות הראשון<input name="teamName"${retry?' value="'+esc(retry.teamName)+'"':''} placeholder="למשל, צוות הקבלה" maxlength="80" required></label>`
  return `<form class="pilot-form" method="post" action="/${view}">
      ${extra}${username}
      <label>סיסמה<input type="password" name="password" autocomplete="${login?'current-password':'new-password'}" ${login?'':'minlength="12" aria-describedby="password-help"'} maxlength="128" required dir="ltr"></label>
      ${login?'':'<small id="password-help">בחרו סיסמה ייחודית לניסיון, באורך 12 תווים לפחות. בשלב זה אין שחזור סיסמה.</small>'}
      ${view==='register'?`<label class="pilot-sample"><input name="samples" type="checkbox"${!retry||retry.samples?' checked':''}>להוסיף 4 עובדים לדוגמה ומשמרות ל־5 ימים</label>`:''}
      <button class="primary">${label}</button>
    </form>`
}

export function pilotWelcome(owner, hasTasks) {
  return `<section class="panel pilot-intro"><h2>${owner?'סביבת הניסיון שלך':'הצטרפת לצוות'}</h2>
    <p>השתמשו בנתונים בדויים בלבד. אין להזין פרטים אישיים, מידע רגיש או מידע מבצעי.</p>
    <div class="pilot-links">
      <a href="/calendar">${owner?'לוח הצוות':'המשמרות בצוות'}</a>
      ${owner?`<a href="/invite">הזמנת חברים</a><a href="/tasks">${hasTasks?'עריכת משימות':'יצירת משימה ראשונה'}</a>`:'<a href="/calendar?scope=personal">הלוח האישי שלי</a>'}
    </div></section>`
}

function joinedList({active,joined}) {
  const count=joined.length===1?'אדם אחד הצטרף':`${joined.length.toLocaleString('he-IL')} אנשים הצטרפו`
  if(!joined.length)return '<p class="muted">עדיין אף אחד לא הצטרף עם הקוד.</p>'
  return `<details><summary>${count} עם הקוד${active?'':' לפני שבוטל'}</summary>
    <ul class="invite-joined">${joined.map(({id,username})=>`<li><a href="/profile?id=${encodeURIComponent(id)}"><bdi>${esc(username)}</bdi></a></li>`).join('')}</ul></details>`
}

// The button on the people page. It says when a code still lets people in.
export function pilotInviteLink(codes) {
  const active=[...codes.values()].filter(code=>code.expires).length
  return `<a class="btn" href="/invite">הזמנה לצוות${active?` <span class="status">${active===1?'קוד פעיל':active+' קודים פעילים'}</span>`:''}</a>`
}

export function pilotInvitations(teams, codes, issued) {
  const back='<p><a href="/people">חזרה לכוח אדם</a></p>'
  if (!teams.length) return '<p class="panel empty">אין צוותים פעילים. אפשר ליצור צוות בעמוד כוח אדם.</p>'+back
  const name=id=>esc(teams.find(t=>t.id===id)?.name)
  return `<section class="panel pilot-invite" id="invite">
    <p>קוד לצוות שלם מצרף את כל מי שמזין אותו, כל אחד בהרשמה משלו. קוד לאדם אחד מתאים להרשמה אחת. כל קוד תקף 24 שעות ומבטל את הקוד הקודם של אותו צוות.</p>
    <form method="post" action="/people/invite">
      <label>צוות<select name="team">${teams.map(t=>`<option value="${t.id}"${t.id===issued?.team?' selected':''}>${esc(t.name)}</option>`).join('')}</select></label>
      <button class="primary" name="shared" value="1">יצירת קוד לצוות שלם</button><button>קוד לאדם אחד</button>
    </form>
    ${issued?`<div role="status"><label>${issued.shared?'קוד לצוות שלם':'קוד לאדם אחד'} · ${name(issued.team)}
      <input data-invite-code dir="ltr" readonly value="${esc(issued.code)}"></label>
      <button type="button" data-copy-code hidden>העתקת הקוד</button>
      <p>הקוד מוצג רק עכשיו. ${issued.shared?'שלחו אותו רק לחברי הצוות, כי כל מי שיש לו הקוד יכול להצטרף.':'שלחו אותו באופן פרטי.'} בקשו לבחור ״קוד הזמנה״ במסך ההתחברות.</p></div>`:''}
    ${teams.filter(t=>codes.has(t.id)).map(({id})=>{
      const {expires,shared}=codes.get(id)
      return `<div class="invite-code">${expires?`<form method="post" action="/people/revoke">
      <input type="hidden" name="team" value="${id}"><span>${shared?.active?'קוד פעיל לצוות שלם':'קוד פעיל לאדם אחד'} · ${name(id)} · עד ${until.format(expires*1000)}</span><button>ביטול קוד</button></form>`:
      `<p>קוד לצוות שלם שבוטל · ${name(id)}</p>`}${shared?joinedList(shared):''}</div>`
    }).join('')}
    <p>בצוות שעדיין אין לו מנהל, אפשר למנות אחרי ההצטרפות אחד מחברי הצוות, כדי שיטפל בבקשות היעדרות.</p>
  </section>${back}`
}
