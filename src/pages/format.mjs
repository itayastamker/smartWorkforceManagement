// Small pieces that several pages share: names, dates, numbers and fields.
import { escapeHtml as esc } from '../workspace-layout.mjs'
import { workspacePicker } from '../workspace-inputs.mjs'

// Notices from earlier versions wrote dates with slashes, which change places inside Hebrew text.
export function noticeText(message){
  return esc(message).replace(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g,'<bdi>$1.$2.$3</bdi>').replace(/\b(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})\b/g,'<bdi>$3.$2.$1</bdi> בשעה <bdi>$4</bdi>')
}
export const displayName=p=>`${esc(p.first_name)} ${esc(p.last_name)}`
export const profileUrl=id=>`/profile?id=${encodeURIComponent(id)}`

export function avatar(p,size='') {
  const initials=Array.from(p.first_name)[0]+(Array.from(p.last_name)[0]||'')
  return `<span class="avatar ${size}" aria-hidden="true">${p.has_photo?`<img src="/profile/photo?id=${encodeURIComponent(p.id)}" alt="">`:esc(initials)}</span>`
}
export const optionFor=(p,note='',selected=false)=>({id:p.id,name:`${p.first_name} ${p.last_name}${note}`,selected})
export const shortDay=new Intl.DateTimeFormat('he-IL',{weekday:'short',day:'numeric',month:'numeric',timeZone:'UTC'})
export const range=new Intl.DateTimeFormat('he-IL',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
export const monthName=new Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric',timeZone:'UTC'})
export const dayName=new Intl.DateTimeFormat('he-IL',{dateStyle:'full',timeZone:'UTC'})
export const hours=new Intl.NumberFormat('he-IL',{maximumFractionDigits:2})
export const averageHours=new Intl.NumberFormat('he-IL',{maximumFractionDigits:1})

export function dateTimeFields(params){
  const field=(name,label,kind,next)=>workspacePicker({name,label,kind,next,value:params?.get(name)||''})
  return `<fieldset class="task-date-pair"><legend>התחלה</legend>${field('start','תאריך התחלה','date','fromTime')}${field('fromTime','שעת התחלה','time','end')}</fieldset>
    <fieldset class="task-date-pair"><legend>סיום</legend>${field('end','תאריך סיום','date','toTime')}${field('toTime','שעת סיום','time','')}</fieldset>`
}
