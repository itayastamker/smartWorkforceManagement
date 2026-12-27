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
const card=(change,now,fold)=>`<li class="panel assistant-change${fold?' is-short':''}" id="change-${change.id}"><h3>${esc(change.title)}</h3>${effect(change.effect,fold)}
  <div class="controls"><form method="post" action="/assistant/approve"><input type="hidden" name="change" value="${change.id}"><input type="hidden" name="digest" value="${change.digest}"><button class="primary">אישור וביצוע</button></form>
    <form method="post" action="/assistant/reject"><input type="hidden" name="change" value="${change.id}"><button>דחייה</button></form><span class="muted">הוכנה ${recentStamp(change.created_at,now)}</span></div></li>`

const examples=['מה דורש טיפול בלוח היום?','מי יכול להחליף את דנה כהן במשמרת הלילה?','מה יקרה אם יוסי לוי חולה עד מחר?','תכין תכנון מחדש למשמרות של הצוות שלי']
const asking=`<ul class="assistant-examples" aria-label="דוגמאות לשאלות">${examples.map(text=>`<li>״${text}״</li>`).join('')}</ul>`
const privacy='<p class="assistant-privacy"><strong>נתונים בדויים בלבד.</strong> השאלות והתשובות, כולל שמות, צוותים ומשמרות, עוברות דרך חברת ה־AI. סיבות של בקשות יציאה, מספרים מזהים ואימייל לא נשלחים.</p>'

const download=`<a class="btn primary" href="/assistant/workforce.mcpb" download>הורדת ההרחבה</a>`
const downloadHelp=`<details><summary>הקובץ לא נפתח?</summary><p>ב־Claude נכנסים ל־<bdi>Settings</bdi>, אחר כך <bdi>Extensions</bdi>, <bdi>Advanced settings</bdi>, <bdi>Install Extension</bdi>, ובוחרים את הקובץ שירד.</p></details>`
const keyForm=`<form class="assistant-key-form" method="post" action="/assistant/keys#connect"><button class="primary">יצירת מפתח</button>
    <details><summary>שינוי ההרשאה או שם החיבור</summary><div><label>מה מותר לעוזר<select name="scope"><option value="prepare">לשאול, ולהכין שינויים לאישור שלי</option><option value="read">רק לשאול</option></select></label>
      <label>שם החיבור<input name="label" maxlength="40" value="Claude" required></label></div></details></form>`
const shownKey=issued=>`<div class="assistant-key" role="status"><label>המפתח שלך<input data-invite-code dir="ltr" readonly value="${esc(issued)}"></label><button type="button" class="primary" data-copy-code hidden>העתקת המפתח</button>
    <p>המפתח מוצג רק עכשיו. לא לשלוח אותו לאף אחד: מי שמחזיק בו רואה את מה שמותר לך לראות.</p></div>`
const otherApp=site=>`<details><summary>חיבור מתוכנה אחרת במחשב הזה</summary><p>כתובת השרת: <bdi dir="ltr">${esc(site)}/mcp</bdi>. המפתח נשלח בכותרת <bdi dir="ltr">Authorization: Bearer</bdi>.</p></details>`
const keyList=(keys,now)=>`<ul class="assistant-keys">${keys.map(key=>`<li><span><strong>${esc(key.label)}</strong> · ${key.may_prepare?'שואל ומכין שינויים':'רק שואל'}<small>${key.last_used_at?`בשימוש לאחרונה ${recentStamp(key.last_used_at,now)}`:'עוד לא היה בשימוש'} · בתוקף עד <bdi>${new Date(key.expires_at).toISOString().slice(0,10).split('-').reverse().join('.')}</bdi></small></span>
      <form method="post" action="/assistant/keys/revoke"><input type="hidden" name="key" value="${key.id}"><button class="danger">ניתוק</button></form></li>`).join('')}</ul>`

// The first connection, one step on the screen at a time. The site cannot see what happens in Claude, so no step is
// marked as done, and all of this gives way once a key has been used. The extension comes first, because Claude asks for the key when it opens it.
const stepNames=['התקנה ב־Claude','מפתח','שאלה ראשונה']
function firstConnection({step,keys,issued,now,site}) {
  const link=(to,text,main=false)=>`<a class="btn${main?' primary':''}" href="/assistant?step=${to}#connect">${text}</a>`
  const body=step===1?`<h3>מתקינים את ההרחבה ב־Claude</h3>
      <ol class="assistant-actions"><li>פותחים את אפליקציית Claude במחשב הזה, שבו האתר פועל. <a href="https://claude.ai/download" target="_blank" rel="noopener noreferrer">אין לי את האפליקציה</a></li>
        <li>לוחצים כאן על ״הורדת ההרחבה״.</li><li>פותחים את הקובץ שירד בלחיצה כפולה, ולוחצים ב־Claude על <bdi>Install</bdi>.</li><li>Claude יבקש ״מפתח חיבור״. משאירים את החלון פתוח וממשיכים כאן.</li></ol>
      <div class="controls">${download}${link(2,'התקנתי, אפשר להמשיך')}</div>${downloadHelp}`:
    step===2?`<h3>נותנים ל־Claude מפתח לחשבון שלך</h3>
      ${issued?`<ol class="assistant-actions"><li>מעתיקים את המפתח.</li><li>חוזרים ל־Claude ומדביקים אותו בשדה ״מפתח חיבור״. את כתובת האתר משאירים כמו שהיא.</li><li>שומרים, ומוודאים שההרחבה מופעלת.</li></ol>${shownKey(issued)}<div class="controls">${link(3,'הדבקתי, אפשר להמשיך')}</div>`:
        `<p>המפתח מאפשר לעוזר לענות על שאלות ולהכין הצעות. שינוי בלוח נשמר רק אחרי אישור שלך באתר.</p>${keys.length?'<p>כבר יש לך מפתח שעוד לא היה בשימוש. אי אפשר להציג אותו שוב, ולכן אם הוא לא הודבק ב־Claude, יוצרים חדש.</p>':''}${keyForm}<div class="controls">${link(1,'חזרה')}</div>`}`:
    `<h3>שואלים את השאלה הראשונה</h3><ol class="assistant-actions"><li>פותחים שיחה חדשה ב־Claude וכותבים שאלה בעברית רגילה. אפשר להתחיל באחת מאלה:${asking}</li>
        <li>אם Claude מבקש רשות להשתמש ב״מערכת ניהול כוח אדם״, מאשרים.</li><li>אחרי בקשה לשינוי חוזרים לעמוד הזה ומאשרים או דוחים את ההצעה.</li></ol>
      <p class="muted" role="status">Claude עוד לא פנה לאתר. אחרי החיבור העמוד הזה יציג רק את ההצעות שמחכות לך.</p>
      <div class="controls"><a class="btn" href="/assistant?step=3">שאלתי, לבדוק שוב</a></div>
      <details><summary>זה לא עובד?</summary><p>אפשר <a href="/assistant?step=2#connect">ליצור מפתח חדש</a> ולהדביק אותו בהגדרות ההרחבה ב־Claude, או <a href="/assistant?step=1#connect">להתקין שוב</a>. האתר צריך להיות פתוח במחשב הזה.</p></details>`
  return `<section class="panel assistant-start" id="connect"><h2>חיבור ראשון, שלושה צעדים</h2>
    <ol class="assistant-steps">${stepNames.map((name,index)=>`<li><a href="/assistant?step=${index+1}#connect"${index+1===step?' aria-current="step"':''}>${name}</a></li>`).join('')}</ol>
    <div class="assistant-step">${body}</div>
    ${keys.length||step===2?`<details class="assistant-more"><summary>הגדרות נוספות</summary>${keys.length?`<h3>מפתחות שנוצרו</h3>${keyList(keys,now)}`:''}${otherApp(site)}</details>`:''}</section>`
}

export function renderAssistant({changes,keys,away,now,mayMark,issued,preview,site,done,step,failed}) {
  const waiting=changes.filter(change=>change.state==='pending').reverse(),past=changes.filter(change=>change.state!=='pending').slice(0,15)
  const connected=keys.some(key=>key.last_used_at)
  const stage=issued||failed?2:[1,2,3].includes(step)?step:1
  const intro=`<p class="assistant-intro">עוזר שעונה על שאלות על הלוח ומכין הצעות לשינוי. <strong>השיחה איתו היא באפליקציית Claude במחשב הזה, ובאתר מאשרים או דוחים את מה שהכין.</strong> בלי אישור שלך שום דבר לא משתנה.</p>`
  const list=waiting.length?`<section aria-labelledby="assistant-waiting"><h2 id="assistant-waiting">מחכות לאישור שלך · ${waiting.length}</h2>
      <ul class="assistant-changes">${waiting.map(change=>card(change,now,waiting.length>=foldFrom)).join('')}</ul></section>`:
    connected?`<section class="panel assistant-idle" aria-labelledby="assistant-waiting"><h2 id="assistant-waiting">אין הצעות שמחכות לך</h2><p>העוזר מחובר. פותחים שיחה ב־Claude במחשב הזה ושואלים, למשל:</p>${asking}</section>`:''
  const connection=preview?'<p class="panel">אפשר לחבר עוזר רק מהחשבון שלך. חזרו לחשבון שלך מהתפריט למעלה.</p>':
    !connected?firstConnection({step:stage,keys,issued,now,site}):
    `<details class="panel assistant-settings" id="connect"${issued||failed||done==='revoked'?' open':''}><summary>החיבור ל־Claude פעיל · הגדרות</summary>
      ${issued?shownKey(issued):''}<h3>חיבורים</h3>${keyList(keys,now)}
      <details><summary>חיבור נוסף, למשל ממחשב אחר</summary><p>מתקינים את ההרחבה ב־Claude, יוצרים מפתח ומדביקים אותו שם.</p><div class="controls">${download}</div>${keyForm}${downloadHelp}</details>${otherApp(site)}</details>`
  return `${done?`<p class="notice" role="status">${{approved:'השינוי נשמר בלוח. מי שהמשמרות שלו השתנו קיבל התראה.',rejected:'ההצעה נדחתה. שום דבר לא השתנה.',back:'הסימון הסתיים, והאדם שוב זמין לשיבוץ.',revoked:'החיבור נותק.'}[done]||''}</p>`:''}
    ${intro}${list}
    ${away.length?`<section class="panel"><h2>סומנו כלא זמינים</h2><ul class="assistant-keys">${away.map(item=>`<li><span><strong>${esc(item.first_name)} ${esc(item.last_name)}</strong> · ${esc(item.team_name)}<small>${timeSpan(item.leaves_at,clock(Date.parse(item.returns_at+'Z')))}</small></span>
      ${mayMark?`<form method="post" action="/assistant/back"><input type="hidden" name="absence" value="${item.id}"><button>שוב זמין</button></form>`:''}</li>`).join('')}</ul></section>`:''}
    ${connection}
    ${past.length?`<details class="panel assistant-settings"><summary>הצעות קודמות · ${past.length}</summary><ul class="assistant-keys">${past.map(change=>`<li><span>${esc(change.title)}<small>${states[change.state]} · ${recentStamp(change.decided_at||change.created_at,now)}</small></span></li>`).join('')}</ul></details>`:''}
    ${privacy}`
}
