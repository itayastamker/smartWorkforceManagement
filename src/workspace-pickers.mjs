import { addTypedSeparator, fitsTypedInput, formatDateInput, parseDateInput, parseTimeInput, weeksInMonth } from './date-time-input.mjs'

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
    input.dispatchEvent(new Event('change',{bubbles:true}))
    input.setCustomValidity('')
    close()
    advance()
  }
  function renderCalendar(){
    const start=new Date(month)
    start.setUTCDate(1-start.getUTCDay())
    const picked=parse(input.value),currentDate=today()
    const weekdays=Array.from({length:7},(_,i)=>`<span>${days.format(new Date(+start+i*86400000))}</span>`).join('')
    const choices=Array.from({length:42},(_,i)=>{
      const day=new Date(+start+i*86400000),stamp=iso(day)
      return `<button type="button" data-day="${stamp}" aria-label="${fullDate.format(day)}" aria-pressed="${stamp===picked}"${stamp===currentDate?' aria-current="date"':''}${day.getUTCMonth()!==month.getUTCMonth()?' class="picker-outside"':''}>${day.getUTCDate()}</button>`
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
    if(value){input.value=format(value);input.setCustomValidity('');input.dispatchEvent(new Event('change',{bubbles:true}))}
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
    if(parse(input.value)||!input.required&&!input.value.trim())return
    event.preventDefault();input.setCustomValidity(message);input.reportValidity()
  })
}

document.querySelectorAll('[data-picker]').forEach(init)
const weekMonth=document.querySelector('[data-week-month]')
if(weekMonth){
  const week=weekMonth.form.elements.namedItem('date')
  weekMonth.addEventListener('change',()=>{
    const options=weeksInMonth(weekMonth.value)
    if(!options.length)return
    week.replaceChildren(...options.map(item=>new Option(item.label,item.date)))
    const current=today()
    if(current.startsWith(weekMonth.value))week.value=options.filter(item=>item.date<=current).at(-1).date
  })
}
document.querySelectorAll('[data-auto-submit]').forEach(form=>{
  // Typed dates still need the button. Choosing from a list applies at once.
  const button=form.querySelector('button:not([type])')
  if(!form.querySelector('[data-picker]'))button.hidden=true
  form.addEventListener('change',event=>{if(event.target.matches('select'))form.requestSubmit()})
})
// On a phone every task takes a line for each shift. A day with many tasks opens as a list of tasks.
const foldRowsFrom=7
for(const day of document.querySelectorAll('.day-line')){
  const rows=[...day.querySelectorAll('.line-row:not(.line-extra)')]
  if(rows.length<foldRowsFrom)continue
  for(const row of rows){
    const lane=row.querySelector('.line-lane'),shifts=lane.querySelectorAll(':scope>li:not(.line-now-mark)').length
    const gaps=lane.querySelectorAll('.has-gap').length,toggle=document.createElement('button')
    toggle.type='button'
    toggle.className='line-toggle'
    toggle.textContent=(shifts===1?'משמרת אחת':`${shifts} משמרות`)+(gaps?` · ${gaps} עם חוסר`:'')
    toggle.classList.toggle('has-gaps',gaps>0)
    toggle.setAttribute('aria-label',row.querySelector('.line-task strong').textContent+', '+toggle.textContent)
    toggle.setAttribute('aria-expanded','false')
    toggle.addEventListener('click',()=>toggle.setAttribute('aria-expanded',String(!row.classList.toggle('is-folded'))))
    row.querySelector('.line-task').append(toggle)
    row.classList.add('is-folded')
  }
}
// The note of who is away opens beside its dot: while the mouse is on it, or until the next click or tap.
const awayMarks='[popovertarget^="away-"]',awayBlocks='.week-bars [data-away]'
if(document.querySelector(awayMarks)){
  let opened=null,pinned=false,timer
  const close=()=>{
    clearTimeout(timer)
    if(!opened)return
    opened.mark.classList.remove('is-open')
    if(opened.note.matches(':popover-open'))opened.note.hidePopover()
    opened=null
    pinned=false
  }
  const show=mark=>{
    if(opened?.mark===mark)return
    close()
    const note=document.getElementById(mark.dataset.away||mark.getAttribute('popovertarget'))
    note.showPopover()
    const at=mark.getBoundingClientRect(),{width,height}=note.getBoundingClientRect(),gap=4,edge=8
    const left=Math.min(Math.max(edge,at.left+at.width/2-width/2),document.documentElement.clientWidth-width-edge)
    const below=at.bottom+gap
    Object.assign(note.style,{inset:'auto',margin:'0',left:left+'px',top:(below+height+edge>innerHeight&&at.top-gap-height>=edge?at.top-gap-height:below)+'px'})
    mark.classList.add('is-open')
    opened={mark,note}
  }
  // The mouse may cross from the dot to the note, to follow the link in it.
  document.addEventListener('pointerover',event=>{
    if(event.pointerType!=='mouse')return
    const mark=event.target.closest?.(awayMarks+','+awayBlocks)
    if(mark){
      clearTimeout(timer)
      if(!pinned&&opened?.mark!==mark)timer=setTimeout(()=>show(mark),90)
    }else if(opened?.note.contains(event.target))clearTimeout(timer)
    else if(!pinned){
      clearTimeout(timer)
      if(opened)timer=setTimeout(close,180)
    }
  })
  document.addEventListener('click',event=>{
    const mark=event.target.closest(awayMarks)
    if(!mark)return
    event.preventDefault()
    if(opened?.mark===mark&&pinned)return close()
    show(mark)
    pinned=true
  })
  // Escape or a click elsewhere closes the note itself.
  document.addEventListener('toggle',event=>{if(event.newState==='closed'&&opened?.note===event.target)close()},true)
  window.addEventListener('scroll',close,{passive:true,capture:true})
}
// The home page speaks of this moment, so a page that stays open is brought up to date.
const home=document.querySelector('[data-home]')
if(home){
  const refreshHome=async()=>{
    if(document.hidden)return
    try{
      const response=await fetch('/overview',{cache:'no-store'})
      if(!response.ok)return
      const page=new DOMParser().parseFromString(await response.text(),'text/html'),next=page.querySelector('[data-home]')
      if(!next)return
      const label=fold=>fold.querySelector('summary strong')?.textContent||fold.className
      const open=new Set([...home.querySelectorAll('details[open]')].map(label))
      for(const fold of next.querySelectorAll('details'))fold.open=open.has(label(fold))
      // Whoever is on a link or a fold stays on it.
      const place=element=>element.matches('summary')?label(element.parentElement):element.getAttribute('href'),spots='a,summary'
      const focused=home.contains(document.activeElement)&&document.activeElement.matches(spots)?place(document.activeElement):null
      home.innerHTML=next.innerHTML
      if(focused)[...home.querySelectorAll(spots)].find(element=>place(element)===focused)?.focus({preventScroll:true})
      const line=document.querySelector('.today-line'),now=page.querySelector('.today-line')
      if(line&&now)line.innerHTML=now.innerHTML
    }catch{ /* The last numbers stay until the connection is back. */ }
  }
  setInterval(refreshHome,60000)
  document.addEventListener('visibilitychange',refreshHome)
  window.addEventListener('pageshow',event=>{if(event.persisted)refreshHome()})
}
// The week board already holds every day, so choosing one needs no page load.
const weekBoard=document.querySelector('[data-week-board]')
weekBoard?.querySelector('.week-overview').addEventListener('click',event=>{
  const date=event.target.closest('[data-day]')?.dataset.day
  if(!date||event.ctrlKey||event.metaKey||event.shiftKey)return
  event.preventDefault()
  for(const cell of weekBoard.querySelectorAll('[data-day]'))cell.classList.toggle('is-shown',cell.dataset.day===date)
  for(const day of weekBoard.querySelectorAll('[data-day-line]'))day.hidden=day.dataset.dayLine!==date
  for(const link of weekBoard.querySelectorAll('.week-overview thead a')){
    if(link.parentElement.dataset.day===date){
      link.setAttribute('aria-current','true')
      history.replaceState(null,'',link.href)
    }else link.removeAttribute('aria-current')
  }
})
document.addEventListener('click',event=>{
  const button=event.target.closest('.wl-expand')
  if(!button)return
  const open=button.getAttribute('aria-expanded')==='true'
  button.setAttribute('aria-expanded',String(!open))
  document.getElementById(button.getAttribute('aria-controls')).hidden=open
})

// Links inside a [data-partial] list replace only that list, so opening a team or turning a page keeps the place on the screen.
// Without this script the same links and forms load the whole page.
let partialVersion=0
async function loadPartial(id,url,{typing=false,anchor=null,focus=null}={}){
  const version=++partialVersion,region=document.getElementById(id)
  region.setAttribute('aria-busy','true')
  let next
  try{
    const response=await fetch(url)
    if(response.ok&&!response.redirected)next=new DOMParser().parseFromString(await response.text(),'text/html').getElementById(id)
  }catch{}
  if(version!==partialVersion)return region.removeAttribute('aria-busy')
  if(!next)return window.location.assign(url)
  const top=anchor?.getBoundingClientRect().top,anchorId=anchor?.closest('[id]').id
  region.replaceWith(next)
  setUpPeople(next)
  setUpRequests()
  if(typing)history.replaceState(null,'',url)
  else history.pushState({partial:true},'',url)
  const moved=anchorId&&document.getElementById(anchorId)?.querySelector('[aria-expanded]')
  if(moved){
    window.scrollBy(0,moved.getBoundingClientRect().top-top)
    moved.focus({preventScroll:true})
  }else if(focus)(next.querySelector(`[data-step=${focus}]`)||next.querySelector('[data-step]'))?.focus({preventScroll:true})
}
window.addEventListener('popstate',()=>{if(document.querySelector('[data-partial]'))window.location.reload()})
document.addEventListener('click',event=>{
  const link=event.target.closest('[data-partial] :is(.org-team-head,.wl-disclosure,.list-pager a)')
  if(!link?.href||event.button||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
  event.preventDefault()
  const step=link.dataset.step
  loadPartial(link.closest('[data-partial]').id,link.href,step?{focus:step}:{anchor:link})
})
let searchTimer
function searchList(form,wait){
  clearTimeout(searchTimer)
  searchTimer=setTimeout(()=>{
    const url=new URL(form.action)
    url.search=new URLSearchParams([...new FormData(form)].filter(([,value])=>value))
    if(form.isConnected)loadPartial(form.dataset.results,url.href,{typing:true})
  },wait)
}
document.addEventListener('input',event=>{const form=event.target.closest('.list-filters');if(form)searchList(form,event.target.matches('select')?0:250)})
document.addEventListener('submit',event=>{if(event.target.matches('.list-filters')){event.preventDefault();searchList(event.target,0)}})

// A field that finds one person among many. The form is sent only with a name chosen from the list.
function setUpPersonPicker(field){
  const goes=field.matches('.is-search'),input=field.querySelector('[role=combobox]'),value=field.querySelector('[type=hidden]'),list=field.querySelector('[role=listbox]')
  list.id='person-options-'+Math.random().toString(36).slice(2)
  input.setAttribute('aria-controls',list.id)
  let version=0,timer,chosen=input.value,active=-1
  const items=()=>[...list.querySelectorAll('[role=option]')]
  const close=()=>{list.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');active=-1}
  function choose(item){
    if(goes)return window.location.assign(item.dataset.href)
    value.value=item.dataset.id
    input.value=chosen=item.textContent
    input.setCustomValidity('')
    close()
  }
  function mark(index){
    const all=items()
    if(!all.length)return
    active=(index+all.length)%all.length
    all.forEach((item,at)=>item.setAttribute('aria-selected',String(at===active)))
    all[active].scrollIntoView({block:'nearest'})
    input.setAttribute('aria-activedescendant',all[active].id)
  }
  async function search(text){
    const seq=++version
    // A search box waits for the second letter. The other filters of its form, such as the dates, go along.
    if(goes&&text.trim().length<2)return close()
    const query=new URLSearchParams(goes?[...input.form.querySelectorAll('[type=hidden]')].map(item=>[item.name,item.value]):[])
    for(const [key,item] of Object.entries({kind:field.dataset.personPicker,team:field.dataset.team,event:field.dataset.event,q:text}))query.set(key,item)
    let found=null
    try{const response=await fetch('/people/find?'+query);if(response.ok)found=await response.json()}catch{}
    if(seq!==version||document.activeElement!==input)return
    list.replaceChildren(...(found?.length?found:[null]).map((person,index)=>{
      const item=document.createElement('li')
      item.textContent=person?person.name:found?'לא נמצאו אנשים בשם הזה':'החיפוש נכשל. נסו שוב.'
      if(person?.note)item.append(Object.assign(document.createElement('small'),{textContent:person.note}))
      if(person&&!person.more){item.setAttribute('role','option');item.id=list.id+'-'+index;item.dataset.id=person.id;if(person.href)item.dataset.href=person.href}
      return item
    }))
    list.hidden=false
    active=-1
    input.setAttribute('aria-expanded','true')
  }
  input.addEventListener('focus',()=>{if(goes)return search(input.value);input.select();search('')})
  input.addEventListener('input',()=>{
    if(!goes)input.setCustomValidity(input.value===chosen?'':'יש לבחור שם מהרשימה.')
    clearTimeout(timer)
    timer=setTimeout(()=>search(input.value),180)
  })
  input.addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();mark(active+(event.key==='ArrowDown'?1:active<0?0:-1))}
    else if(event.key==='Enter'&&goes&&active<0){version++;clearTimeout(timer);close()}
    else if(event.key==='Enter'&&!list.hidden){event.preventDefault();if(active>=0)choose(items()[active])}
    else if(event.key==='Escape'&&!list.hidden){event.preventDefault();event.stopPropagation();close()}
  })
  list.addEventListener('pointerdown',event=>event.preventDefault())
  list.addEventListener('click',event=>{const item=event.target.closest('[role=option]');if(item)choose(item)})
  input.addEventListener('blur',()=>{version++;clearTimeout(timer);close()})
}
function setUpPeople(root){
  // Results follow the typing, so the button is only for browsers without this script.
  root.querySelectorAll('.list-filters button').forEach(button=>{button.hidden=true})
  root.querySelectorAll('[data-person-picker]').forEach(setUpPersonPicker)
}
setUpPeople(document)

// Everyone in the team can be ticked for a shift. A long team shows the chosen people and the first matches.
document.querySelectorAll('[data-filter-list]').forEach(list=>{
  const input=list.querySelector('[type=search]'),status=list.querySelector('[role=status]'),rows=[...list.querySelectorAll('label:has([type=checkbox])')]
  const names=rows.map(row=>row.textContent.trim().toLocaleLowerCase('he-IL')),limit=Number(list.dataset.filterList)
  function filter(){
    const parts=input.value.trim().toLocaleLowerCase('he-IL').split(/\s+/)
    let found=0
    rows.forEach((row,index)=>{
      const match=parts.every(part=>names[index].includes(part))
      if(match)found++
      row.hidden=!(match&&found<=limit||row.querySelector('input').checked)
    })
    status.textContent=found>limit?`מוצגים ${limit} מתוך ${found}. חיפוש לפי שם יציג את השאר.`:found?'':'לא נמצאו אנשים בשם הזה.'
  }
  input.closest('label').hidden=false
  input.addEventListener('input',filter)
  input.addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault()})
  filter()
})
const workspaceDialog=document.querySelector('#shift-editor, #task-editor, #gaps, #solutions')
if(workspaceDialog?.showModal){
  const error=document.querySelector('.workspace-main > .formError')
  if(error)(workspaceDialog.querySelector('.shift-edit-options, form')||workspaceDialog.firstElementChild).before(error)
  workspaceDialog.removeAttribute('open')
  workspaceDialog.showModal()
  workspaceDialog.addEventListener('cancel',event=>{
    event.preventDefault()
    window.location.assign(workspaceDialog.querySelector('[data-shift-close], .task-editor-close').href)
  })
}
const taskForm=document.querySelector('.task-create-form')
if(taskForm){
  const summary=taskForm.querySelector('output')
  const empty=summary.textContent
  const number=new Intl.NumberFormat('he-IL',{maximumFractionDigits:2})
  const durationMode=taskForm.elements.namedItem('durationMode')
  const shiftHours=taskForm.elements.namedItem('shiftHours')
  const ceilingHours=taskForm.elements.namedItem('ceilingHours')
  const allPresent=taskForm.elements.namedItem('allPresent')
  const headcount=taskForm.elements.namedItem('headcount')
  const standby=taskForm.elements.namedItem('standby')
  const follows=taskForm.elements.namedItem('follows')
  const sleep=taskForm.elements.namedItem('sleep')
  const team=taskForm.elements.namedItem('team')
  function updateDuration(){
    for(const option of follows.options)option.hidden=option.disabled=Boolean(option.value)&&option.dataset.team!==team.value
    if(follows.selectedOptions[0]?.disabled)follows.value=''
    standby.disabled=allPresent.checked
    sleep.disabled=follows.disabled=allPresent.checked||!standby.checked
    const joined=!follows.disabled&&Boolean(follows.value)
    for(const field of taskForm.querySelectorAll('.task-standby-limit'))field.hidden=!joined||!sleep.checked
    durationMode.disabled=allPresent.checked||joined
    headcount.disabled=allPresent.checked
    shiftHours.required=!durationMode.disabled&&durationMode.value==='preferred'
    shiftHours.disabled=!shiftHours.required
    ceilingHours.disabled=durationMode.disabled||durationMode.value!=='automatic'
  }
  for(const field of [durationMode,standby,sleep,follows,team])field.addEventListener('change',updateDuration)
  allPresent.addEventListener('change',()=>{updateDuration();updateDemand()})
  updateDuration()
  function updateDemand(){
    const fields=new FormData(taskForm)
    const start=parseDateInput(fields.get('start')),end=parseDateInput(fields.get('end'))
    const from=parseTimeInput(fields.get('fromTime')),to=parseTimeInput(fields.get('toTime'))
    const count=allPresent.checked?1:Number(fields.get('headcount'))
    if(!start||!end||end<start||!from||!to||!Number.isInteger(count)||count<1||count>20){
      summary.textContent=empty
      return
    }
    const days=(Date.parse(end)-Date.parse(start))/86400000
    const daily=fields.get('mode')==='daily'
    const hours=(Date.parse((daily?start:end)+'T'+to+'Z')-Date.parse(start+'T'+from+'Z'))/3600000
    const coverage=hours*(daily?days+1:1)
    summary.textContent=coverage>0&&days<=365?`כיסוי: ${number.format(coverage)} שעות${allPresent.checked?' · כל הנוכחים בצוות':` · סך שעות עבודה נדרשות: ${number.format(coverage*count)}`}`:empty
  }
  taskForm.addEventListener('input',updateDemand)
  taskForm.addEventListener('change',updateDemand)
  updateDemand()
}
document.addEventListener('pointerdown',event=>{if(active&&!active.field.contains(event.target))active.close()})


const invitees=document.querySelector('[data-invitees]')
if(invitees){
  const form=invitees.closest('form'),fields=form.elements
  const count=form.querySelector('[data-count]'),publish=form.querySelector('[data-publish]')
  const fill=form.querySelector('[data-fill]'),all=form.querySelector('[data-all]')
  const template=invitees.querySelector('template'),box=invitees.querySelector('.candidates')
  const search=invitees.querySelector('[data-candidate-search]'),found=invitees.querySelector('[data-candidate-count]'),more=invitees.querySelector('[data-candidate-more]')
  const step=20
  let limit=step
  const candidates=new Map()
  function add(row){
    const c={row,pick:row.querySelector('[name=participant]'),must:row.querySelector('[name=mandatory]')}
    c.must.onchange=()=>{if(c.must.checked)c.pick.checked=true;summary()}
    c.pick.onchange=()=>{
      if(!c.pick.checked)c.must.checked=false
      if(c.blocked)c.pick.disabled=c.must.disabled=true
      summary()
    }
    candidates.set(c.pick.value,c)
    return c
  }
  function create({id,name}){
    const row=template.content.firstElementChild.cloneNode(true)
    row.dataset.team=fields.team.value
    row.querySelector('label span').textContent=name
    for(const input of row.querySelectorAll('input'))input.value=id
    return add(row)
  }
  for(const row of box.querySelectorAll('.candidate'))add(row)
  // A large team shows the people already chosen, then the best matches, a few at a time.
  function paint(){
    const parts=search.querySelector('input').value.trim().toLocaleLowerCase('he-IL').split(/\s+/)
    let matches=ranked.filter(c=>parts.every(part=>c.name.includes(part)))
    if(ranked.length>step)matches=[...matches.filter(c=>c.pick.checked),...matches.filter(c=>!c.pick.checked)]
    const visible=new Set(matches.slice(0,limit))
    for(const c of ranked)c.row.hidden=!visible.has(c)
    box.append(...matches.map(c=>c.row))
    search.hidden=ranked.length<=step
    more.hidden=matches.length<=limit
    found.textContent=ranked.length<=step?'':matches.length?`מוצגים ${visible.size} מתוך ${matches.length}`:'לא נמצאו אנשים בשם הזה.'
  }
  search.addEventListener('input',()=>{limit=step;paint()})
  search.addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault()})
  more.onclick=()=>{limit+=step;paint()}
  let ready=false,ranked=[],version=0,timer
  const owners=[...form.querySelectorAll('[name=inviteOwner]')]
  const invitedOwner=()=>owners.filter(box=>box.checked).length
  for(const box of owners)box.onchange=summary
  const needed=()=>Number(fields.needed.value)
  const selected=()=>ranked.filter(c=>c.pick.checked)
  function summary(){
    if(!ready)return
    const n=needed(),picks=selected(),free=ranked.filter(c=>!c.reason).length
    const available=free+picks.filter(c=>c.movable).length
    const excess=picks.length+invitedOwner()-n
    const problem=picks.some(c=>c.blocked)?'יש להסיר משתתפים חסומים':
      !Number.isInteger(n)||n<1?'יש לבחור כמות חיובית':
      available+invitedOwner()<n?'חסרים '+(n-available-invitedOwner())+' זמינים בצוות':
      excess>0?'יש להסיר '+excess:excess<0?'נותרו '+(-excess)+' לבחירה':'השיבוץ מלא'
    count.textContent='נבחרו '+(picks.length+invitedOwner())+' מתוך '+n+' · חובה '+picks.filter(c=>c.must.checked).length+' · '+problem
    publish.disabled=!!excess||!Number.isInteger(n)||n<1||picks.some(c=>c.blocked)
    fill.disabled=!(excess<0&&Number.isInteger(n))
    all.disabled=!ranked.length||free!==ranked.length
  }
  let shown=''
  function refresh(){
    // Leaving a field repeats its last value. Reloading then would hide the list under the first click on it.
    const request=[fields.team.value,parseDateInput(fields.start.value),parseTimeInput(fields.fromTime.value),
      parseDateInput(fields.end.value),parseTimeInput(fields.toTime.value)].join()
    if(ready&&request===shown)return
    const seq=++version
    clearTimeout(timer)
    ready=false
    fill.disabled=all.disabled=publish.disabled=true
    invitees.hidden=true
    count.textContent='בחרו צוות והזינו טווח שעות ותאריכים תקין להצגת ההמלצות.'
    const query=new URLSearchParams()
    for(const key of ['team','start','end','fromTime','toTime'])query.set(key,fields.namedItem(key).value)
    if(!parseDateInput(query.get('start'))||!parseDateInput(query.get('end'))||!parseTimeInput(query.get('fromTime'))||!parseTimeInput(query.get('toTime')))return
    count.textContent='בודק זמינות ועומסים…'
    timer=setTimeout(async()=>{
      try{
        const result=await fetch('/events/ranking?'+query)
        const scores=await result.json()
        if(seq!==version)return
        if(!result.ok){count.textContent='בדקו את טווח הפעילות ואת הצוות שנבחר.';return}
        ranked=[]
        for(const c of candidates.values()){
          c.row.hidden=true
          c.pick.disabled=c.must.disabled=true
          if(c.row.dataset.team!==query.get('team'))c.pick.checked=c.must.checked=false
        }
        for(const score of scores){
          const c=candidates.get(score.id)||create(score)
          c.name=score.name.toLocaleLowerCase('he-IL')
          ranked.push(c)
          c.reason=score.reason
          c.movable=score.movable
          c.blocked=!!score.reason&&!score.movable
          c.row.classList.toggle('blocked',c.blocked)
          c.pick.disabled=c.blocked&&!c.pick.checked
          c.must.disabled=c.blocked&&!c.must.checked
          c.row.querySelector('meter').value=score.score
          c.row.querySelector('.rank span').textContent=(score.reason||'התאמה '+score.score+' מתוך 100')+(c.movable?' · אפשר עם החלפה במשמרת':'')+' · '+score.hours+' שעות'
        }
        ready=true
        shown=request
        limit=step
        paint()
        invitees.hidden=false
        summary()
      }catch{if(seq===version)count.textContent='טעינת ההמלצות נכשלה. רעננו את העמוד.'}
    },180)
  }
  fill.onclick=()=>{
    let left=needed()-selected().length-invitedOwner()
    for(const c of ranked)if(left>0&&!c.pick.checked&&!c.reason){c.pick.checked=true;left--}
    paint()
    summary()
  }
  all.onclick=()=>{fields.needed.value=ranked.length+invitedOwner();for(const c of ranked)c.pick.checked=true;paint();summary()}
  form.querySelector('[data-clear]').onclick=()=>{
    for(const box of owners)box.checked=false
    for(const c of ranked)c.pick.checked=c.must.checked=false
    paint()
    summary()
  }
  fields.needed.oninput=()=>ready?summary():refresh()
  form.addEventListener('submit',event=>{if(!event.submitter||event.submitter.name!=='send'&&publish.disabled)event.preventDefault()})
  for(const name of ['team','start','end','fromTime','toTime']){
    const input=fields.namedItem(name)
    input.addEventListener('change',refresh)
    input.addEventListener('input',refresh)
  }
  if(fields.draft){
    for(const name of ['title','start','end','fromTime','toTime','needed'])fields.namedItem(name).readOnly=true
    for(const option of fields.team.options)option.disabled=!option.selected
    form.querySelectorAll('[data-picker-open],[data-all]').forEach(el=>el.hidden=true)
  }
  refresh()
}

const accessDialog=document.querySelector('#access-dialog')
if(accessDialog){
  const openAccess=document.querySelector('[data-open-access]')
  openAccess.onclick=()=>accessDialog.showModal()
  accessDialog.querySelector('[data-close-access]').onclick=()=>accessDialog.close()
  accessDialog.addEventListener('close',()=>{
    if(accessDialog.hasAttribute('data-open'))history.replaceState(null,'','/people')
    openAccess.focus()
  })
  if(accessDialog.hasAttribute('data-open'))accessDialog.showModal()
}

document.querySelectorAll('.rights-list form').forEach(form=>{
  const inputs=[...form.querySelectorAll('input[name=right]:enabled')]
  const counter=form.closest('details').querySelector('summary small')
  const update=()=>counter.textContent=inputs.filter(input=>input.checked).length+' מתוך '+inputs.length
  form.addEventListener('change',update)
  form.querySelectorAll('[data-rights]').forEach(button=>button.onclick=()=>{
    for(const input of inputs)input.checked=button.dataset.rights==='all'
    update()
  })
})
document.querySelector('#access-dialog .rights-list[open]')?.scrollIntoView({block:'nearest'})

// Phone photos are far larger than the server accepts, so crop and shrink the picture first.
const photoForm=document.querySelector('[data-photo-form]')
if(photoForm){
  const input=photoForm.elements.namedItem('photo')
  input.addEventListener('change',async()=>{
    const file=input.files[0]
    input.setCustomValidity('')
    if(!file)return
    try{
      const picture=await createImageBitmap(file)
      const side=Math.min(picture.width,picture.height),size=Math.min(side,480)
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=size
      const pen=canvas.getContext('2d')
      pen.fillStyle='#fff'
      pen.fillRect(0,0,size,size)
      pen.drawImage(picture,(picture.width-side)/2,(picture.height-side)/2,side,side,0,0,size,size)
      const small=await new Promise(done=>canvas.toBlob(done,'image/jpeg',.86))
      if(input.files[0]!==file)return
      const files=new DataTransfer()
      files.items.add(new File([small],'photo.jpg',{type:'image/jpeg'}))
      input.files=files.files
      photoForm.requestSubmit(photoForm.querySelector('.primary'))
    }catch{
      input.setCustomValidity('לא ניתן לפתוח את הקובץ כתמונה. נסו קובץ JPEG או PNG.')
      input.reportValidity()
    }
  })
}

const actionAlerts=document.getElementById('action-alerts')
const codeField=document.querySelector('[data-invite-code]')
const copyCode=document.querySelector('[data-copy-code]')
if(codeField&&copyCode){
  // Refreshing the page must not send the form again, because a new code would cancel this one.
  history.replaceState(null,'','/invite')
  copyCode.hidden=false
  copyCode.onclick=async()=>{
    codeField.select()
    try{
      await navigator.clipboard.writeText(codeField.value)
      copyCode.textContent='הועתק'
    }catch{
      copyCode.textContent='מסומן להעתקה ידנית'
    }
  }
}
if(actionAlerts){
  let lastAlerts=actionAlerts.innerHTML
  function showUnread(count){
    for(const link of document.querySelectorAll('.header-bell, nav a[href="/notifications"]')){
      const badge=link.querySelector('em')||link.appendChild(document.createElement('em'))
      if(count)badge.textContent=count
      else badge.remove()
      if(link.matches('.header-bell'))link.setAttribute('aria-label','התראות'+(count?` · ${count} חדשות`:''))
    }
  }
  async function refreshAlerts(){
    if(document.hidden)return
    try{
      const response=await fetch('/activity-alerts',{cache:'no-store'})
      if(!response.ok)return
      showUnread(Number(response.headers.get('X-Unread')))
      const next=await response.text()
      if(next!==lastAlerts){
        actionAlerts.innerHTML=next
        lastAlerts=next
      }
    }catch{ /* Keep pending actions visible while offline. */ }
  }
  setInterval(refreshAlerts,30000)
  document.addEventListener('visibilitychange',refreshAlerts)
  // Going back shows a stored page, with the count from before.
  window.addEventListener('pageshow',event=>{if(event.persisted)refreshAlerts()})
}

// Answers that are still being worked out come in without a reload.
let effectTimer
async function refreshEffects(wait){
  try{
    const open=document.querySelector('.request:has([data-waiting])')?.id.slice('request-'.length)
    const response=await fetch(location.pathname==='/requests'?location.href:'/requests?open='+open)
    if(!response.ok)throw Error('No answer')
    const page=new DOMParser().parseFromString(await response.text(),'text/html')
    for(const card of document.querySelectorAll('.request:has([data-waiting])')){
      const now=page.getElementById(card.id)
      // Buttons that someone is already using stay as they are. The approval is checked again before it is saved.
      if(now)for(const part of card.querySelectorAll('[data-live]')){
        const next=now.querySelector(`[data-live="${part.dataset.live}"]`)
        if(next&&!part.querySelector('details[open], :focus')&&next.outerHTML!==part.outerHTML)part.replaceWith(next)
      }
    }
  }catch{ /* Tried again while offline. */ }
  effectTimer=null
  setUpRequests(Math.min(wait*1.3,10000))
}
function setUpRequests(wait=1000){
  if(!effectTimer&&document.querySelector('.request [data-waiting]'))effectTimer=setTimeout(refreshEffects,wait,wait)
}
setUpRequests()

// Notices link to one request. Its row opens, also when it is on another page of the list.
const askedRequest=/^#request-(\d+)$/.exec(location.hash)?.[1]
if(askedRequest&&location.pathname==='/requests'){
  const card=document.getElementById('request-'+askedRequest)
  if(card){
    for(let part=card.querySelector('.request-card');part;part=part.parentElement?.closest('details'))part.open=true
    card.scrollIntoView({block:'center'})
  }else if(!new URLSearchParams(location.search).has('open'))location.replace('/requests?open='+askedRequest+location.hash)
}

// A press is one action, also when saving takes a while.
document.addEventListener('submit',event=>{
  const form=event.target
  if(event.defaultPrevented||form.method!=='post')return
  if(form.dataset.sent)return event.preventDefault()
  form.dataset.sent='1'
  setTimeout(()=>{
    if(!form.dataset.sent)return
    const wait=document.createElement('p')
    wait.className='form-wait'
    wait.setAttribute('role','status')
    wait.textContent='שומרים. אם צריך לתכנן משמרות, זה יכול לקחת כמה שניות.'
    form.append(wait)
  },1000)
})
window.addEventListener('pageshow',()=>{
  for(const form of document.querySelectorAll('form[data-sent]')){
    delete form.dataset.sent
    form.querySelector('.form-wait')?.remove()
  }
})

const replanning=document.querySelector('[data-replanning]')
if(replanning){
  const ask=async()=>{
    try{
      const answer=await fetch('/workload/replanning?id='+encodeURIComponent(replanning.dataset.replanning))
      if(answer.ok&&!(await answer.json()).running)return window.location.reload()
    }catch{}
    setTimeout(ask,1000)
  }
  setTimeout(ask,1000)
}
