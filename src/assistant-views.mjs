// The page where a commander approves what the assistant prepared, and connects an assistant to the account.
import { escapeHtml as esc } from './workspace-layout.mjs'
import { recentStamp, timeSpan } from './workspace-ui.mjs'

const clock=ms=>new Date(ms).toISOString().slice(0,16)
const number=value=>`<bdi>${+value.toFixed(2)}</bdi>`
const names=list=>list.map(esc).join(', ')
const shownRows=8
// With several suggestions, the shifts of each one wait behind a line, so that all of them are seen together.
const foldFrom=3
const states={approved:'אושרה',rejected:'נדחתה',withdrawn:'העוזר משך אותה',expired:'פג תוקף',pending:'מחכה'}

function row(item) {
  const what=item.state==='gone'?'המשמרת יורדת מהלוח':item.state==='new'?`משמרת חדשה${item.in.length?`: ${names(item.in)}`:''}`:
    [item.out.length&&`יוצא: ${names(item.out)}`,item.in.length&&`נכנס: ${names(item.in)}`].filter(Boolean).join(' · ')
  return `<li><strong>${esc(item.title)}</strong> · ${timeSpan(clock(item.starts),clock(item.stops))}<br>${what}${item.missing?` <strong class="workspace-staffing-gap">${item.missing===1?'חסר חייל אחד':`חסרים ${item.missing} חיילים`}</strong>`:item.had?' <strong>המקום הפנוי מתמלא</strong>':''}</li>`
}
function effect({shifts,people,open,rows,breaks,warnings},fold) {
  const more=open.after-open.before
  return `<ul class="change-facts"><li>${!shifts?'אף משמרת לא משתנה':`${shifts===1?'משמרת אחת משתנה':`${shifts} משמרות משתנות`}${people?`, אצל ${people===1?'אדם אחד':`${people} אנשים`}`:''}`}</li>
    <li${more>0?' class="is-worse"':''}>מקומות פנויים בלוח: ${more?`${number(open.before)} ← <strong>${number(open.after)}</strong>`:`${number(open.after)}, בלי שינוי`}</li>
    ${breaks.slice(0,5).map(item=>`<li class="is-worse">חריגה חדשה: ${esc(item.name)}, ${item.kind==='stretch'?`${number(item.hours)} שעות ברצף, במקום עד ${number(item.limit)}`:`${number(item.hours)} שעות מנוחה, במקום ${number(item.limit)}`}</li>`).join('')}${breaks.length>5?`<li class="is-worse">ועוד ${breaks.length-5} חריגות</li>`:''}
    ${warnings.map(text=>`<li class="is-worse">${esc(text)}</li>`).join('')}</ul>
    ${!rows.length?'':fold?`<details><summary>${shifts===1?'המשמרת שמשתנה':`המשמרות שמשתנות · ${shifts}`}</summary>${rowList(rows,shifts)}</details>`:rowList(rows,shifts)}`
}
function rowList(rows,shifts) {
  return `<ul class="change-rows">${rows.slice(0,shownRows).map(row).join('')}</ul>${rows.length>shownRows?`<details><summary>עוד ${shifts-shownRows} משמרות</summary><ul class="change-rows">${rows.slice(shownRows).map(row).join('')}</ul>${shifts>rows.length?`<p>ועוד ${shifts-rows.length} משמרות נוספות, שלא מוצגות כאן.</p>`:''}</details>`:''}`
}
const card=(change,now,fold)=>`<li class="panel assistant-change" id="change-${change.id}"><h3>${esc(change.title)}</h3>${effect(change.effect,fold)}
  <div class="controls"><form method="post" action="/assistant/approve"><input type="hidden" name="change" value="${change.id}"><input type="hidden" name="digest" value="${change.digest}"><button class="primary">אישור וביצוע</button></form>
    <form method="post" action="/assistant/reject"><input type="hidden" name="change" value="${change.id}"><button>דחייה</button></form><span class="muted">הוכנה ${recentStamp(change.created_at,now)}</span></div></li>`

export function renderAssistant({changes,keys,away,now,mayMark,issued,preview,site,done}) {
  const waiting=changes.filter(change=>change.state==='pending').reverse(),past=changes.filter(change=>change.state!=='pending').slice(0,15)
  const connect=preview?'<p>אפשר לחבר עוזר רק מהחשבון שלך. חזרו לחשבון שלך מהתפריט למעלה.</p>':`
    <ol class="assistant-steps"><li>בוחרים מה מותר לעוזר ויוצרים מפתח. המפתח מוצג פעם אחת.
      <form class="assistant-key-form" method="post" action="/assistant/keys#connect"><label>שם החיבור<input name="label" maxlength="40" value="Claude" required></label>
        <label>מה מותר לעוזר<select name="scope"><option value="prepare">לשאול, ולהכין שינויים לאישור שלי</option><option value="read">רק לשאול</option></select></label><button class="primary">יצירת מפתח</button></form>
      ${issued?`<div role="status"><label>המפתח שלך<input data-invite-code dir="ltr" readonly value="${esc(issued)}"></label><button type="button" data-copy-code hidden>העתקת המפתח</button><p>לא לשלוח אותו לאף אחד. מי שמחזיק בו רואה את מה שמותר לך לראות.</p></div>`:''}</li>
      <li>מורידים את ההרחבה ופותחים אותה באפליקציית Claude במחשב הזה: <a class="btn" href="/assistant/workforce.mcpb" download>הורדת ההרחבה</a>
        <p class="muted">אם לחיצה כפולה לא פותחת אותה: ב־Claude נכנסים ל־Settings, ‏Extensions, ‏Advanced settings, ‏Install Extension.</p></li>
      <li>מדביקים את המפתח ומפעילים. אחר כך שואלים ב־Claude, למשל: ״מה דורש טיפול בלוח היום?״</li></ol>
    <details><summary>חיבור מתוכנה אחרת במחשב הזה</summary><p>כתובת השרת: <bdi dir="ltr">${esc(site)}/mcp</bdi>. המפתח נשלח בכותרת <bdi dir="ltr">Authorization: Bearer</bdi>.</p></details>
    ${keys.length?`<h3>חיבורים פעילים</h3><ul class="assistant-keys">${keys.map(key=>`<li><span><strong>${esc(key.label)}</strong> · ${key.may_prepare?'שואל ומכין שינויים':'רק שואל'}<small>${key.last_used_at?`בשימוש לאחרונה ${recentStamp(key.last_used_at,now)}`:'עוד לא היה בשימוש'} · בתוקף עד <bdi>${new Date(key.expires_at).toISOString().slice(0,10).split('-').reverse().join('.')}</bdi></small></span>
      <form method="post" action="/assistant/keys/revoke"><input type="hidden" name="key" value="${key.id}"><button class="danger">ניתוק</button></form></li>`).join('')}</ul>`:''}`
  return `${done?`<p class="notice" role="status">${{approved:'השינוי נשמר בלוח. מי שהמשמרות שלו השתנו קיבל התראה.',rejected:'ההצעה נדחתה. שום דבר לא השתנה.',back:'הסימון הסתיים, והאדם שוב זמין לשיבוץ.',revoked:'החיבור נותק.'}[done]||''}</p>`:''}
    <section aria-labelledby="assistant-waiting"><h2 id="assistant-waiting">מחכות לאישור שלך${waiting.length?` · ${waiting.length}`:''}</h2>
      ${waiting.length?`<ul class="assistant-changes">${waiting.map(change=>card(change,now,waiting.length>=foldFrom)).join('')}</ul>`:'<p class="panel empty">אין הצעות שמחכות. העוזר מכין שינויים, ורק אישור שלך כאן מבצע אותם.</p>'}</section>
    ${away.length?`<section class="panel"><h2>סומנו כלא זמינים</h2><ul class="assistant-keys">${away.map(item=>`<li><span><strong>${esc(item.first_name)} ${esc(item.last_name)}</strong> · ${esc(item.team_name)}<small>${timeSpan(item.leaves_at,clock(Date.parse(item.returns_at+'Z')))}</small></span>
      ${mayMark?`<form method="post" action="/assistant/back"><input type="hidden" name="absence" value="${item.id}"><button>שוב זמין</button></form>`:''}</li>`).join('')}</ul></section>`:''}
    <section class="panel" id="connect"><h2>חיבור של Claude</h2><p><strong>נתונים בדויים בלבד.</strong> השאלות והתשובות, כולל שמות, צוותים ומשמרות, עוברות דרך חברת ה־AI. סיבות של בקשות יציאה, מספרים מזהים ואימייל לא נשלחים.</p>${connect}</section>
    ${past.length?`<details class="panel"><summary>הצעות קודמות</summary><ul class="assistant-keys">${past.map(change=>`<li><span>${esc(change.title)}<small>${states[change.state]} · ${recentStamp(change.decided_at||change.created_at,now)}</small></span></li>`).join('')}</ul></details>`:''}`
}
