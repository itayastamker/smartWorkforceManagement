const $ = id => document.getElementById(id)
const en = new URLSearchParams(location.search).get('lang') === 'en'
const t = (he, english) => en ? english : he
const locale = t('he-IL','en-GB')
document.documentElement.lang = t('he','en')
document.documentElement.dir = t('rtl','ltr')
document.title = t('לוח פלוגתי','Company calendar')
const unit = n => t('מחלקה ' + (n === 1 ? 'א׳' : 'ב׳'), 'Platoon ' + n)
const roleName = n => n ? t('מ״מ · ','Platoon commander · ') + unit(n) : t('מ״פ · כלל הפלוגה','Company commander · All platoons')
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const plus = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12)
const key = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
const now = new Date()
const current = plus(now,-now.getDay())
let week = current
let role = 0, filter = 0
const storageKey = 'company.admin.week.v1'
let tasks = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
if (!tasks) {
  tasks = [1,2].map(n => ({unit:n, week:key(current), days:[0,1,2,3,4,5,6], sample:n, all:n===1, start:'08:00',end:'22:00'}))
  sessionStorage.setItem(storageKey, JSON.stringify(tasks))
}
const title = task => task.sample === 1 ? t('מענה מנהלתי','Admin desk') : task.sample === 2 ? t('קבלת קהל','Visitor reception') : task.name
const dayName = (n, format='short') => plus(week,n).toLocaleDateString(locale,{weekday:format})
const time = str => Number(str.slice(0,2))*60 + Number(str.slice(3))
const color = task => task.unit === 1 ? 'a' : 'b'
const matches = (task,day) => task.week===key(week) && task.days.includes(day) && (!(role||filter) || task.unit===(role||filter))
function dayColumn(day) {
  const events = tasks.filter(task=>matches(task,day) && !task.all).sort((a,b)=>time(a.start)-time(b.start))
  const groups = []
  for(const task of events) {
    let group = groups.at(-1)
    if (!group || time(task.start)>=group.end) { group={end:0, lanes:[], items:[]}; groups.push(group) }
    let lane=group.lanes.findIndex(end=>end<=time(task.start))
    if(lane<0) lane=group.lanes.length
    group.lanes[lane]=time(task.end)
    group.end=Math.max(group.end,time(task.end))
    group.items.push({task,lane})
  }
  return '<div class="col">'+groups.flatMap(group=>group.items.map(({task,lane})=>{
    const width=100/group.lanes.length
    return `<div class="event ${color(task)}" style="top:${time(task.start)/1440*100}%;height:${(time(task.end)-time(task.start))/1440*100}%;inset-inline-start:calc(${lane*width}% + 2px);width:calc(${width}% - 4px)"><b>${escape(title(task))}</b><bdi dir="ltr">${task.start}–${task.end}</bdi><br>${unit(task.unit)}</div>`
  })).join('')+'</div>'
}
function draw() {
  const days=Array.from({length:7},(_,i)=>i)
  const last=plus(week,6)
  const range=new Intl.DateTimeFormat(locale,{day:'numeric',month:'long',year:'numeric'}).formatRange(week,last)
  const previousScroll=document.querySelector('.scroll')
  const y=previousScroll?.scrollTop ?? 225, x=previousScroll?.scrollLeft ?? 0
  $('planner').innerHTML=`<header><strong>${document.title}</strong><div class="controls"><label for="role">${t('תצוגת הדגמה','Demo role')}</label><select id="role">${[0,1,2].map(n=>`<option value="${n}" ${role===n?'selected':''}>${roleName(n)}</option>`).join('')}</select><a href="?lang=${en?'he':'en'}">${t('English','עברית')}</a></div></header>
  <main><div class="top"><div><h1>${t('לוח שבועי','Weekly calendar')}</h1><p>${range}</p></div><div class="controls"><button id="prev" aria-label="${t('השבוע הקודם','Previous week')}">${en?'‹':'›'}</button><button id="today">${t('השבוע','This week')}</button><button id="next" aria-label="${t('השבוע הבא','Next week')}">${en?'›':'‹'}</button>${role?`<button class="primary" id="new">+ ${t('משימה שבועית','Weekly task')}</button>`:''}</div></div>
  <nav class="filters">${role?unit(role):[0,1,2].map(n=>`<button data-unit="${n}" aria-pressed="${n===filter}">${n?`<i class="dot ${n===1?'a':'b'}"></i>${unit(n)}`:t('כל הפלוגה','All platoons')}</button>`).join('')}</nav>
  <div class="scroll" tabindex="0" aria-label="${t('לוח שבועי לפי ימים ושעות','Calendar by day and hour')}"><div class="grid"><div class="head"></div>${days.map(i=>`<div class="head ${key(plus(week,i))===key(now)?'today':''}"><span>${dayName(i)}</span><b>${plus(week,i).getDate()}</b></div>`).join('')}
  <div class="all"><small>${t('כל היום','All day')}</small></div>${days.map(i=>'<div class="all">'+tasks.filter(task=>matches(task,i)&&task.all).map(task=>`<span class="chip ${color(task)}">${escape(title(task))} · ${unit(task.unit)}</span>`).join('')+'</div>').join('')}
  <div class="axis">${Array.from({length:24},(_,h)=>`<span dir="ltr" style="top:${h*32}px">${String(h).padStart(2,'0')}:00</span>`).join('')}</div>${days.map(dayColumn).join('')}</div></div>
  <div class="bottom"><span>${t('דמו · השינויים נשמרים בלשונית הזו','Demo · Changes are saved in this tab')}</span><a href="./requests.html?lang=${en?'en':'he'}">${t('דמו קודם · בקשות היעדרות','Earlier demo · Time-off requests')}</a></div></main>`
  const scroll=document.querySelector('.scroll')
  scroll.scrollTop=y; scroll.scrollLeft=x
  $('role').onchange=e=>{role=Number(e.target.value);filter=0;draw()}
  document.querySelectorAll('[data-unit]').forEach(button=>button.onclick=()=>{filter=Number(button.dataset.unit);draw()})
  $('prev').onclick=()=>{week=plus(week,-7);draw()}
  $('next').onclick=()=>{week=plus(week,7);draw()}
  $('today').onclick=()=>{week=current;draw()}
  if(role) $('new').onclick=openEditor
}
function openEditor() {
  $('taskForm').reset()
  $('editor').querySelector('h2').textContent=t('משימה שבועית','Weekly task')+' · '+unit(role)
  $('nameLabel').htmlFor='taskName'
  $('nameLabel').textContent=t('שם המשימה המנהלתית','Administrative task name')
  $('editor').querySelector('legend').textContent=t('ימים בשבוע הנבחר','Days in the selected week')
  $('days').innerHTML=Array.from({length:7},(_,i)=>`<label><input type="checkbox" value="${i}" checked>${dayName(i)}</label>`).join('')
  $('fullLabel').textContent=t('כל היממה','All day')
  $('hours').hidden=false
  $('fullDay').onchange=()=>{$('hours').hidden=$('fullDay').checked}
  $('fromLabel').textContent=t('התחלה','Start')
  $('untilLabel').textContent=t('סיום','End')
  $('error').textContent=''
  $('cancel').textContent=t('ביטול','Cancel')
  $('save').textContent=t('הוספה ללוח','Add to calendar')
  $('editor').showModal()
}
$('cancel').onclick=()=>$('editor').close()
$('taskForm').onsubmit=e=>{
  e.preventDefault()
  const days=Array.from(document.querySelectorAll('#days input:checked'),box=>Number(box.value))
  const name=$('taskName').value.trim(), all=$('fullDay').checked, start=$('start').value, end=$('end').value
  if(!role || !name || !days.length || (!all && start>=end)) {
    $('error').textContent=t('יש למלא שם, לבחור ימים ולהזין טווח שעות תקין.','Enter a name, select days and check the time range.')
    return
  }
  tasks.push({unit:role,week:key(week),days,name,all,start,end})
  sessionStorage.setItem(storageKey,JSON.stringify(tasks))
  $('editor').close()
  draw()
}
draw()
