// Each option points to a day in the chosen month, including the first partial week.
export function weeksInMonth(month) {
  const first=parseDateInput(month+'-01')
  if(!first)return []
  const weeks=[],dayMs=86400000
  const date=new Date(first+'T12:00:00Z')
  const dates=new Intl.DateTimeFormat('he-IL',{day:'numeric',month:'short',timeZone:'UTC'})
  for(let start=+date-date.getUTCDay()*dayMs;start<=+date||new Date(start).getUTCMonth()===date.getUTCMonth();start+=7*dayMs){
    const end=start+6*dayMs
    weeks.push({
      date:new Date(Math.max(start,+date)).toISOString().slice(0,10),
      label:`שבוע ${weeks.length+1} · ${dates.formatRange(new Date(start),new Date(end))}`
    })
  }
  return weeks
}

export function parseDateInput(value) {
  const text=typeof value==='string'?value.trim():''
  const local=/^(\d{1,2})([/.])(\d{1,2})\2(\d{4})$/.exec(text)
  const iso=local?`${local[4]}-${local[3].padStart(2,'0')}-${local[1].padStart(2,'0')}`:text
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)||iso.startsWith('0000-'))return null
  return new Date(iso+'T12:00:00Z').toJSON()?.slice(0,10)===iso?iso:null
}

export function parseTimeInput(value) {
  const text=typeof value==='string'?value.trim():''
  const match=/^(\d{1,2}):?(\d{2})$/.exec(text)
  if(!match||Number(match[1])>23||Number(match[2])>59)return null
  return `${match[1].padStart(2,'0')}:${match[2]}`
}

export function formatDateInput(iso) {
  const date=parseDateInput(iso)
  return date?date.split('-').reverse().join('/'):iso||''
}

export function addTypedSeparator(kind,value) {
  if(kind==='time'){
    const parts=/^(\d{2})(\d{0,2})$/.exec(value)
    return parts&&Number(parts[1])<=23?`${parts[1]}:${parts[2]}`:value
  }
  if(/^\d{2}$/.test(value))return value+'/'
  const month=/^\d{1,2}([/.])\d{2}$/.exec(value)
  return month?value+month[1]:value
}

export function fitsTypedInput(kind,value) {
  if(kind==='time')return /^\d{0,4}$/.test(value)||/^\d{1,2}:\d{0,2}$/.test(value)
  return /^\d{0,2}$/.test(value)||/^\d{1,2}([/.])(?:\d{0,2}|\d{1,2}\1\d{0,4})$/.test(value)||/^\d{4}-\d{0,2}(?:-\d{0,2})?$/.test(value)
}
