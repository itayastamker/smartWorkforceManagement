import { addTypedSeparator, fitsTypedInput, formatDateInput, parseDateInput, parseTimeInput } from './date-time-input.mjs'

const labels=new Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric',timeZone:'UTC'})
const days=new Intl.DateTimeFormat('he-IL',{weekday:'short',timeZone:'UTC'})
const fullDate=new Intl.DateTimeFormat('he-IL',{dateStyle:'full',timeZone:'UTC'})
const localDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'})
const iso=day=>day.toISOString().slice(0,10)
const two=value=>String(value).padStart(2,'0')
const today=()=>localDate.format(new Date())
let active=null

function init(field) {
  const date=field.dataset.picker==='date'
  const parse=date?parseDateInput:parseTimeInput
  const format=date?formatDateInput:value=>value
  const input=field.querySelector('input'),trigger=field.querySelector('[data-picker-open]'),panel=field.querySelector('[data-picker-panel]')
  const form=input.form
  const message=date?'הקלידו תאריך בפורמט יום/חודש/שנה.':'הקלידו שעה בפורמט HH:MM, למשל 09:05.'
  let month

  function close(){
    trigger.setAttribute('aria-expanded','false')
    panel.hidden=true
    if(active?.field===field)active=null
  }
  function advance(){
    const next=field.dataset.next?form.elements.namedItem(field.dataset.next):form.querySelector('button[type="submit"],button:not([type])')
    next?.focus()
  }
  function commit(value){
    input.value=format(value)
    input.setCustomValidity('')
    close()
    advance()
  }
  function renderCalendar(){
    const start=new Date(month)
    start.setUTCDate(1-start.getUTCDay())
    const picked=parse(input.value)
    const weekdays=Array.from({length:7},(_,i)=>`<span>${days.format(new Date(+start+i*86400000))}</span>`).join('')
    const choices=Array.from({length:42},(_,i)=>{
      const day=new Date(+start+i*86400000),stamp=iso(day)
      return `<button type="button" data-day="${stamp}" aria-label="${fullDate.format(day)}" aria-pressed="${stamp===picked}"${day.getUTCMonth()!==month.getUTCMonth()?' class="picker-outside"':''}>${day.getUTCDate()}</button>`
    }).join('')
    panel.innerHTML=`<div class="picker-navigation"><button type="button" data-move="-1">הקודם</button><strong>${labels.format(month)}</strong><button type="button" data-move="1">הבא</button></div><div class="picker-days">${weekdays}${choices}</div>`
    panel.querySelectorAll('[data-move]').forEach(button=>button.onclick=()=>{
      month.setUTCMonth(month.getUTCMonth()+Number(button.dataset.move))
      renderCalendar()
      panel.querySelector('[data-move="'+button.dataset.move+'"]').focus()
    })
    panel.querySelectorAll('[data-day]').forEach(button=>button.onclick=()=>commit(button.dataset.day))
  }
  function renderClock(hour=null){
    const minutes=hour!==null
    const heading=minutes?`דקות לשעה ${hour}`:'בחירת שעה'
    panel.innerHTML=`<div class="picker-navigation"><strong>${heading}</strong>${minutes?'<button type="button" data-back>בחירת שעה אחרת</button>':''}</div><div class="picker-clock">${Array.from({length:minutes?60:24},(_,i)=>`<button type="button" data-clock="${two(i)}" aria-label="${minutes?'דקה':'שעה'} ${two(i)}">${two(i)}</button>`).join('')}</div>`
    const back=panel.querySelector('[data-back]')
    if(back)back.onclick=()=>{renderClock();panel.querySelector('[data-clock="'+hour+'"]').focus()}
    panel.querySelectorAll('[data-clock]').forEach(button=>button.onclick=()=>{
      if(minutes)commit(`${hour}:${button.dataset.clock}`)
      else{
        renderClock(button.dataset.clock)
        const selected=parse(input.value)?.slice(3)||'00'
        panel.querySelector('[data-clock="'+selected+'"]').focus()
      }
    })
  }

  trigger.hidden=false
  trigger.onclick=()=>{
    if(!panel.hidden){close();return}
    active?.close()
    active={field,close}
    if(date){month=new Date((parse(input.value)||today()).slice(0,7)+'-01T12:00:00Z');renderCalendar()}
    else renderClock()
    panel.hidden=false
    trigger.setAttribute('aria-expanded','true')
    const selected=date?(panel.querySelector('[aria-pressed="true"]')||panel.querySelector(`[data-day="${today()}"]`)):
      panel.querySelector(`[data-clock="${parse(input.value)?.slice(0,2)||'00'}"]`)
    selected?.focus()
  }
  input.addEventListener('beforeinput',event=>{
    if(event.inputType!=='insertText'||!event.data)return
    const start=input.selectionStart,end=input.selectionEnd
    const next=input.value.slice(0,start)+event.data+input.value.slice(end)
    if(!fitsTypedInput(field.dataset.picker,next))event.preventDefault()
  })
  input.addEventListener('paste',event=>{
    if(!event.clipboardData)return
    event.preventDefault()
    const value=parse(event.clipboardData.getData('text'))
    if(value){input.value=format(value);input.setCustomValidity('')}
    else{
      input.setCustomValidity(message);input.reportValidity();input.setCustomValidity('')
    }
  })
  input.addEventListener('input',event=>{
    input.setCustomValidity('')
    if(event.inputType==='insertText'&&/^\d$/.test(event.data||'')&&input.selectionStart===input.value.length){
      const formatted=addTypedSeparator(field.dataset.picker,input.value)
      if(formatted!==input.value)input.value=formatted
    }
  })
  input.addEventListener('change',()=>{const value=parse(input.value);if(value)input.value=format(value)})
  input.addEventListener('keydown',event=>{
    if(event.key!=='Enter')return
    event.preventDefault()
    const value=parse(input.value)
    if(value)commit(value)
    else{input.setCustomValidity(message);input.reportValidity()}
  })
  field.addEventListener('keydown',event=>{if(event.key==='Escape'&&!panel.hidden){event.preventDefault();close();input.focus()}})
  form.addEventListener('submit',event=>{
    if(parse(input.value))return
    event.preventDefault();input.setCustomValidity(message);input.reportValidity()
  })
}

document.querySelectorAll('[data-picker]').forEach(init)
document.addEventListener('pointerdown',event=>{if(active&&!active.field.contains(event.target))active.close()})
