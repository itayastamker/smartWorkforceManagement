// Presentation helpers shared by the server-rendered pages.
const paths={
  overview:'<path d="M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z"/>',
  calendar:'<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>',
  tasks:'<path d="M10 6h10M10 12h10M10 18h10M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17"/>',
  requests:'<path d="M6 3h9l4 4v14H6zM15 3v4h4M9 14l2.2 2.2L15.5 12"/>',
  people:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1a6.5 5 0 0 1 13 0v1M16 5a3.5 3.5 0 0 1 0 6.5M18 15q3.5 1 3.5 5"/>',
  workload:'<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  events:'<path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6.1L12 16.6l-5.4 3 1.2-6.1L3.3 9.3l6.1-.7z"/>',
  notifications:'<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/>',
  account:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 6.5 0 0 1 16 0"/>',
  assistant:'<path d="M4 5h16v11h-8l-4.5 4V16H4z"/><path d="M12 7.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>',
  more:'<path d="M4 7h16M4 12h16M4 17h16"/>',
  theme:'<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  approved:'<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.8 2.8L16.2 9.5"/>',
  clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>'
}
export const icon=name=>`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`

// Every team keeps one colour across the calendar, people, tasks and reports.
export const teamTone=id=>`tone-${(Math.max(1,Number(id)||1)-1)%8+1}`

const dayMonth=new Intl.DateTimeFormat('he-IL',{day:'numeric',month:'short',timeZone:'UTC'})
const dayMonthYear=new Intl.DateTimeFormat('he-IL',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
const weekdayDate=new Intl.DateTimeFormat('he-IL',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'})
const localStamp=new Intl.DateTimeFormat('he-IL',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jerusalem'})
const localParts=new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jerusalem'})
const noon=iso=>new Date(iso+'T12:00Z')

export function dateSpan(start,end=start) {
  if(start===end)return dayMonthYear.format(noon(start))
  return dayMonthYear.formatRange(noon(start),noon(end))
}

// Dates in numbers for a short note. Days in a row become one range: 29–30.12, 2.1.
export function shortDays(dates) {
  const ranges=[]
  for(const date of [...new Set(dates)].sort()){
    const last=ranges.at(-1)
    if(last&&Date.parse(date)-Date.parse(last[1])===86400000)last[1]=date
    else ranges.push([date,date])
  }
  const text=date=>`${+date.slice(8)}.${+date.slice(5,7)}`
  return ranges.map(([start,end])=>start===end?text(start):`${start.slice(0,7)===end.slice(0,7)?+start.slice(8):text(start)}–${text(end)}`).join(', ')
}

export function timeSpan(startAt,endAt) {
  const [day,from]=startAt.split('T'),[lastDay,to]=endAt.split('T')
  return day===lastDay?`${weekdayDate.format(noon(day))} · <bdi dir="ltr">${from}–${to}</bdi>`:
    `${dayMonth.format(noon(day))} <bdi>${from}</bdi> – ${dayMonth.format(noon(lastDay))} <bdi>${to}</bdi>`
}

// A return at midnight is stored as T24:00 and read as 00:00 of the next day.
export function clockStamp(stamp) {
  if(!stamp.endsWith('T24:00'))return stamp
  return new Date(Date.parse(stamp+'Z')).toISOString().slice(0,16)
}

export function absenceSpan(request) {
  const point=(label,stamp)=>{
    const [day,time]=clockStamp(stamp).split('T')
    return `<span class="absence-point">${label}: ${weekdayDate.format(noon(day))} ${day.slice(0,4)}, <bdi>${time}</bdi></span>`
  }
  return point('יציאה',request.leaves_at)+' '+point('חזרה',request.returns_at)
}

// A stored time in short. "now" is the local moment.
export function recentStamp(value,now) {
  const [day,time]=localParts.format(new Date(String(value).replace(' ','T')+'Z')).split(' '),[year,month,date]=day.split('-')
  const ago=Math.round((Date.parse(now.slice(0,10))-Date.parse(day))/86400000)
  return `${ago===0?'היום':ago===1?'אתמול':`${+date}.${+month}${year===now.slice(0,4)?'':'.'+year}`}, <bdi>${time}</bdi>`
}

// SQLite timestamps are stored in UTC without a zone suffix.
export function utcStamp(value) {
  const date=new Date(String(value).replace(' ','T')+'Z')
  return Number.isNaN(+date)?String(value):localStamp.format(date)
}
