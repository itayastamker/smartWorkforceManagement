import { escapeHtml as esc } from './workspace-layout.mjs'

// Hosts often block SMTP, so messages go through the provider's HTTPS interface.
export function openMailer(env) {
  const key=env.ACCOUNT_MAIL_KEY,from=env.ACCOUNT_MAIL_FROM
  if(!key&&!from)return null
  if(!key||!from)throw Error('Set both ACCOUNT_MAIL_KEY and ACCOUNT_MAIL_FROM')
  const endpoint=env.ACCOUNT_MAIL_ENDPOINT||'https://api.brevo.com/v3/smtp/email'
  return async function send(to,subject,lines,link) {
    const response=await fetch(endpoint,{method:'POST',signal:AbortSignal.timeout(10000),
      headers:{'api-key':key,'content-type':'application/json',accept:'application/json'},
      body:JSON.stringify({sender:{name:'מערכת ניהול כוח אדם',email:from},to:[{email:to}],subject,
        htmlContent:`<!doctype html><html lang="he" dir="rtl"><body style="font-family:Arial,sans-serif">
          ${lines.map(line=>`<p>${esc(line)}</p>`).join('')}${link?`<p><a href="${esc(link)}">${esc(link)}</a></p>`:''}</body></html>`})})
    if(!response.ok)throw Object.assign(Error('Mail provider refused the message'),{code:'MAIL_'+response.status})
  }
}

export const messages={
  signup:['אישור הרשמה למערכת ניהול כוח אדם',['כדי להשלים את ההרשמה, פתחו את הקישור. הוא תקף ל־24 שעות.','אם לא נרשמתם, אפשר להתעלם מההודעה.']],
  email:['אימות כתובת האימייל',['כדי לאמת את הכתובת, פתחו את הקישור. הוא תקף ל־24 שעות.','אם לא ביקשתם זאת, אפשר להתעלם מההודעה.']],
  reset:['איפוס סיסמה',['כדי לבחור סיסמה חדשה, פתחו את הקישור. הוא תקף ל־30 דקות ולשימוש אחד.','אם לא ביקשתם זאת, אפשר להתעלם מההודעה. הסיסמה לא השתנתה.']],
  exists:['כבר יש חשבון עם הכתובת הזאת',['התקבלה בקשה להשתמש בכתובת הזאת, אבל כבר קיים איתה חשבון. אפשר להתחבר אליו, או לבחור ״שכחתי סיסמה״ במסך ההתחברות.']]
}
