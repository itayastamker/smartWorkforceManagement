// The words of requests and of what they do to the schedule. Everything here is text made from values, with no storage.
import { clockStamp } from '../words.mjs'

export const requestLabels={review:'ממתינה למנהל הצוות',final:'ממתינה לאישור סופי',approved:'מאושרת',rejected:'נדחתה',rejected_initial:'נדחתה',cancelled:'בוטלה',shortened:'החזרה הוקדמה',reassigned:'הועברה לבדיקה בצוות החדש'}
export const readableStamp=stamp=>{
  const [date,time]=clockStamp(stamp).split('T')
  return `${date.split('-').reverse().join('.')} בשעה ${time}`
}
export const timesOf=(start_at,end_at)=>`${readableStamp(start_at)} עד ${readableStamp(end_at)}`
export const leaveOf=(leaves_at,returns_at)=>`יציאה ${readableStamp(leaves_at)}, חזרה ${readableStamp(returns_at)}`

// Midnight closes the day before it, so the last day of a request is always the date of its return.
export const closing=stamp=>stamp.endsWith('T00:00')?new Date(Date.parse(stamp+'Z')-86400000).toISOString().slice(0,10)+'T24:00':stamp

// Says what a person did in each step of a request, not the state the request moved to.
export function requestSteps(history) {
  let forwarded=false
  return history.map(step=>{
    const by='על ידי '+(step.first_name+' '+step.last_name).trim()
    const early=forwarded
    if(step.action==='final')forwarded=true
    if(step.action==='reassigned')forwarded=false
    const text={
      submitted:`הוגשה ${by} · ${leaveOf(step.asked_from,step.asked_until)}`,
      final:step.by_owner?`הועברה לאישור סופי ${by}, בעקבות שינוי תפקיד`:`הומלצה לאישור ${by} והועברה לאישור סופי`,
      approved:early?`אושרה סופית ${by}`:step.by_owner?`אושרה ${by}`:`אושרה סופית ${by}, בסמכות שהואצלה מהמנהל הראשי`,
      rejected:early?`נדחתה ${by} בשלב האישור הסופי`:`נדחתה ${by}`,
      rejected_initial:`נדחתה ${by}`,cancelled:`בוטלה ${by}`,
      shortened:`ההיעדרות קוצרה ${by}, בעקבות חזרה מוקדמת`,
      reassigned:`הועברה לבדיקה בצוות החדש ${by}`
    }[step.action]
    return {text,at:step.at}
  })
}

// What the team's manager said about a request that waits for the main manager, or who approved it in the main manager's place.
export function requestAdvice(status,history) {
  const step=history.findLast(row=>['final','reassigned','approved'].includes(row.action)),by=step&&(step.first_name+' '+step.last_name).trim()
  if(status==='final')return step?.action==='final'&&!step.by_owner?{text:'מומלץ לאשר',by,at:step.at}:{text:'אין המלצה של מנהל הצוות'}
  const passedOn=history.some(row=>row.action==='final')
  return status==='approved'&&step?.action==='approved'&&!step.by_owner&&!passedOn?{text:'אושרה בסמכות שהואצלה',by,at:step.at}:null
}
export const inHours=value=>String(+value.toFixed(2))
const gapText=({title,starts,stops,missing})=>{
  const [from,to]=[starts,stops].map(ms=>new Date(ms).toISOString().slice(0,16)),end=closing(to)
  const when=from.slice(0,10)===end.slice(0,10)?`${readableStamp(from).split(' ')[0]} בין ${from.slice(11)} ל־${end.slice(11)}`:timesOf(from,to)
  return `${title}, ${when}: ${missing===1?'חסר לוחם אחד':`חסרים ${missing} לוחמים`}.`
}

// What gets worse when a request is approved, one sentence for each problem.
export const effectWarnings=({gaps,worse})=>[...gaps.slice(0,5).map(gapText),...gaps.length>5?[gaps.length===6?'ועוד משמרת אחת עם חוסר.':`ועוד ${gaps.length-5} משמרות עם חוסר.`]:[],...worse]

// Where places will probably stay open when more than two requests are approved. The hours depend on the order.
export function roughGaps(gaps) {
  const day=ms=>new Date(ms).toISOString().slice(0,10).split('-').reverse().join('.')
  const from=day(Math.min(...gaps.map(gap=>gap.starts))),to=day(Math.max(...gaps.map(gap=>gap.stops))-1)
  return `צפוי חוסר ב${[...new Set(gaps.map(gap=>`״${gap.title}״`))].join(', ')}, בסביבות ${from===to?from:`${from} עד ${to}`}. המשמרות והשעות תלויות בסדר האישורים, ויופיעו בכל בקשה לפני שמאשרים אותה.`
}

// The same in a few words, for the row of a request.
export function effectSummary(effect) {
  if(effect.pending)return {text:'בודק אם יחסרו לוחמים…',tone:''}
  if(effect.failed)return {text:'הבדיקה אם יחסרו לוחמים לא הצליחה',tone:''}
  if(effect.blocked)return {text:'אי אפשר לאשר עדיין',tone:'is-warning'}
  const {gaps,worse,together=[],names=[]}=effect
  const most=Math.max(...gaps.map(gap=>gap.missing)),titles=new Set(gaps.map(gap=>gap.title))
  const [text,tone]=gaps.length?[`${most===1?'יחסר לוחם אחד':`יחסרו ${most} לוחמים`} ${titles.size===1?`ב״${gaps[0].title}״${gaps.length===1?'':`, ב־${gaps.length} משמרות`}`:`ב־${gaps.length} משמרות`}`,'is-warning']:
    worse.length?['אין חוסר, אבל העומס על הצוות יגדל','is-warning']:
    effect.combining?['אין חוסר לבד. בודק יחד עם בקשות אחרות…','']:
    together.length?[names.length===1?`חסר רק אם תאושר גם הבקשה של ${names[0]}`:'צפוי חוסר רק אם יאושרו גם הבקשות האחרות','is-caution']:
    effect.unsure?['אין חוסר לבד','']:['אין חוסר','is-fine']
  return {text:text+(effect.updating?' · מתעדכן…':''),tone}
}
