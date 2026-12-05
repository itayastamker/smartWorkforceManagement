const $ = id => document.getElementById(id)
const en = new URLSearchParams(location.search).get('lang') === 'en'
const t = (he, english) => en ? english : he
const locale = t('he-IL','en-GB')
document.documentElement.lang = t('he','en')
document.documentElement.dir = t('rtl','ltr')
document.title = t('מערכת ניהול כוח אדם · דמו','Smart Workforce · Demo')
const unit = n => t('מחלקה ' + (n === 1 ? 'א׳' : 'ב׳'), 'Platoon ' + n)
const roleName = n => n ? t('מ״מ · ','Platoon commander · ') + unit(n) : t('מ״פ · כלל הפלוגה','Company commander · All platoons')
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const plus = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12)
const key = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
const now = new Date()
const current = plus(now,-now.getDay())

let week=current, userId=0, filter=0, page='home', personal=false;
let calendarMode='week', calendarMonth=new Date(now.getFullYear(),now.getMonth(),1,12), rangeFrom=key(current),rangeTo=key(plus(current,89)),rangeError='';
const storageKey='company.integrated.demo.v3';
let requestFilter='all', search='', drawer=false, templates=false, agenda=false;
const seedPeople=[{id:0,u:0,r:'chief',name:'מפקד הפלוגה',en:'Company commander'},... [1,2].flatMap(u=>[{id:u,u,r:'manager',name:'מפקד מחלקה '+(u===1?'א׳':'ב׳'),en:'Platoon commander '+u},...Array.from({length:12},(_,i)=>({id:u*100+i+1,u,r:'employee',name:'חייל '+String(i+1).padStart(2,'0')+' · '+(u===1?'א׳':'ב׳'),en:'Soldier '+String(i+1).padStart(2,'0')+' · '+u}))])];
let state;
try{state=JSON.parse(localStorage.getItem(storageKey))}catch{}
if(!state||!Array.isArray(state.people))state={people:seedPeople,tasks:[{id:1,unit:1,sample:1,days:[0,1,2,3,4,5,6],all:true,start:'00:00',end:'24:00'},{id:2,unit:2,sample:2,days:[0,1,2,3,4,5,6],all:false,start:'08:00',end:'22:00'}],requests:[],notifications:[]};
const save=()=>{try{localStorage.setItem(storageKey,JSON.stringify(state))}catch{}};
state.preferences ||= {};
state.events ||= [];
state.civilianArchive ||= [];
state.weekPlans ||= {};
state.weekTemplates ||= [];
state.weekSelections ||= [];
for(const e of state.events){e.agenda=(e.agenda||[]).map((a,i)=>({...a,id:a.id||'legacy-'+i,at:a.at||e.from.slice(0,10)+'T'+a.time}));e.agendaHistory ||= [];e.changeHistory ||= [];e.createdBy ??= 0;e.invitations ||= [];e.beforeMinutes=Number.isInteger(e.beforeMinutes)?e.beforeMinutes:0;e.afterMinutes=Number.isInteger(e.afterMinutes)?e.afterMinutes:0;}
function applyTheme(){
 const theme=state.preferences[userId]||'dark';
 document.documentElement.dataset.theme=theme;
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='light'?'#f5f5f7':'#0b1119');
}
const me=()=>state.people.find(p=>p.id===userId)||state.people[0];
const manager=()=>me().r!=='employee';
const name=p=>p?(en?p.en:p.name):'—';
const person=id=>state.people.find(p=>p.id===Number(id));
const who=id=>name(person(id));
const title=task=>task.sample===1?t('מגדל שמירה (דמו)','Watch tower (demo)'):task.sample===2?t('צומת (דמו)','Junction (demo)'):task.name;
const dayName=i=>plus(week,i).toLocaleDateString(locale,{weekday:'short'});
const clock=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
const color=task=>task.unit===1?'a':'b';
const status=s=>({review:t('ממתינה למ״מ','Pending manager'),final:t('ממתינה למ״פ','Pending final approval'),approved:t('מאושרת','Approved'),rejected:t('נדחתה','Rejected'),cancelled:t('בוטלה','Cancelled'),superseded:t('הוחלפה','Superseded')})[s]||s;
const active=r=>['review','final','approved'].includes(r.status);
const overlaps=(a,b)=>a.from<b.to&&b.from<a.to;
const shiftLocalTime=(v,minutes)=>{const d=new Date(v);d.setMinutes(d.getMinutes()+minutes);return key(d)+'T'+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
const eventWindow=e=>({from:shiftLocalTime(e.from,-(e.beforeMinutes||0)),to:shiftLocalTime(e.to,e.afterMinutes||0)});
const eventHasBuffer=e=>Boolean(e.beforeMinutes||e.afterMinutes);
// Demo visibility policy: status is less sensitive than reasons and decision notes.
const canSee=r=>{
 const viewer=me(),owner=person(r.owner);
 if(!owner)return false;
 if(viewer.r==='chief'||r.owner===userId)return true;
 if(viewer.r==='manager')return owner.r==='employee'||owner.r==='manager';
 return owner.r==='employee'&&owner.u===viewer.u;
};
const canReadRequestDetails=r=>canSee(r)&&(me().r==='chief'||r.owner===userId||(me().r==='manager'&&person(r.owner)?.r==='employee'&&person(r.owner)?.u===me().u));
const canReviewRequest=r=>me().r==='manager'&&person(r.owner)?.r==='employee'&&person(r.owner)?.u===me().u&&r.owner!==userId&&r.status==='review';
const canApproveRequest=r=>me().r==='chief'&&r.owner!==userId&&r.status==='final';
const canSeeApprovedCalendar=r=>{
 if(r.status!=='approved'||!canSee(r))return false;
 if(person(r.owner)?.r==='manager'&&me().r==='employee')return false;
 return personal?r.owner===userId:(!filter||person(r.owner)?.u===filter);
};
const notify=(to,message)=>state.notifications.unshift({to,message,at:new Date().toISOString(),read:false});
const note=(r,text)=>r.history.push({by:userId,text,at:new Date().toISOString()});
const visiblePeople=()=>state.people.filter(p=>p.r==='employee'&&(me().r==='chief'||me().r==='manager'||p.u===me().u)&&(filter===0||p.u===filter));
const taskVisible=task=>(me().r==='employee'?task.unit===me().u:!filter||task.unit===filter);
const dateTime=v=>new Date(v).toLocaleString(locale,{dateStyle:'short',timeStyle:'short'});
function header(titleText,sub,actions=''){return '<div class="top"><div><h1>'+titleText+'</h1><p>'+sub+'</p></div><div class="controls">'+actions+'</div></div>'}
// Synthetic scheduling demonstration only. Not a live staffing or operational system.
const DEMO_RULES=Object.freeze({maxShift:240,minRest:480,maxDaily:480,maxWeekly:1920});
const hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
function buildDemoSchedule(w, tasks, people, requests, options={}){
 const slots=[];
 for(const task of tasks){
  if(task.week&&task.week!==key(w))continue;
  const start=task.all?0:clock(task.start),end=task.all?1440:clock(task.end);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)continue;
  const count=Math.ceil((end-start)/DEMO_RULES.maxShift);
  for(const day of task.days){
   for(let i=0;i<count;i++){
    const a=start+Math.floor((end-start)*i/count),b=start+Math.floor((end-start)*(i+1)/count);
    const from=key(plus(w,day))+'T'+hhmm(a),to=b===1440?key(plus(w,day+1))+'T00:00':key(plus(w,day))+'T'+hhmm(b);
    const night=Math.max(0,Math.min(b,360)-a)+Math.max(0,b-Math.max(a,1320));
    slots.push({task,day,a,b,from,to,begin:day*1440+a,end:day*1440+b,minutes:b-a,night,assignee:null});
   }
  }
 }
 const slotKey=x=>String(x.task.id)+'|'+x.from+'|'+x.to;
 const fixed=options.fixed||[], fixedKeys=new Set(fixed.map(slotKey));
 const previous=new Map((options.previous||[]).map(x=>[slotKey(x),x.assignee]));
 const planned=slots.filter(x=>!fixedKeys.has(slotKey(x))&&(!options.cutoff||x.from>options.cutoff));
 slots.length=0;slots.push(...fixed.map(x=>({...x,locked:true})),...planned);
 slots.sort((a,b)=>a.begin-b.begin||a.end-b.end||a.task.id-b.task.id);
 const records=new Map(people.filter(p=>p.r==='employee').map(p=>[p.id,{p,total:0,night:0,count:0,last:-Infinity,daily:Array(7).fill(0)}]));
 for(const slot of slots){
  if(slot.locked){
   const c=records.get(slot.assignee);
   if(c){c.total+=slot.minutes;c.night+=slot.night;c.count++;c.last=Math.max(c.last,slot.end);c.daily[slot.day]+=slot.minutes}
   continue;
  }
  const candidates=[...records.values()].filter(c=>c.p.u===slot.task.unit&&slot.begin-c.last>=DEMO_RULES.minRest&&c.daily[slot.day]+slot.minutes<=DEMO_RULES.maxDaily&&c.total+slot.minutes<=DEMO_RULES.maxWeekly&&!requests.some(r=>r.owner===c.p.id&&r.status==='approved'&&overlaps(r,slot))&&!(options.busy||[]).some(r=>r.owner===c.p.id&&overlaps(r,slot)));
  candidates.sort((a,b)=>(a.total+a.night*.5)-(b.total+b.night*.5)||a.count-b.count||a.night-b.night||a.last-b.last||a.p.id-b.p.id);
  const c=candidates.find(c=>c.p.id===previous.get(slotKey(slot)))||candidates[0];if(!c)continue;
  slot.assignee=c.p.id;c.total+=slot.minutes;c.night+=slot.night;c.count++;c.last=slot.end;c.daily[slot.day]+=slot.minutes;
 }
 return slots;
}
// Local planning snapshots, not evidence of work actually performed.
const tasksForWeek=w=>{const k=key(w);return state.tasks.filter(task=>task.week?task.week===k:!state.weekSelections.some(a=>a.week===k&&a.unit===task.unit))};
function weekPlan(w, {requests=state.requests,events=state.events,write=false,at=localStamp()}={}){
 const k=key(w), stored=state.weekPlans[k];
 const busy=events.filter(e=>e.status==='confirmed').flatMap(e=>e.people.map(owner=>({owner,...eventWindow(e)})));
 const previous=stored?.slots||[];
 const baseline=stored?previous:buildDemoSchedule(w,tasksForWeek(w),state.people,requests);
 const fixed=baseline.filter(x=>x.from<=at).map(x=>({...x,locked:true,estimated:x.estimated??(!stored)}));
 const slots=buildDemoSchedule(w,tasksForWeek(w),state.people,requests,{fixed,previous,cutoff:at,busy});
 if(write){const next={recordedAt:stored?.recordedAt||new Date().toISOString(),slots};if(JSON.stringify(stored)!==JSON.stringify(next)){state.weekPlans[k]=next;save()}}
 return slots;
}
const schedule=()=>weekPlan(week,{write:true});
function refreshKnownPlans(){
 const dates=new Set([key(current),...Object.keys(state.weekPlans)]);
 for(const k of dates)weekPlan(new Date(k+'T12:00'),{write:true});
}
function eventHoursForWeek(e,w){
 const start=Math.max(new Date(e.from).getTime(),new Date(key(w)+'T00:00').getTime());
 const end=Math.min(new Date(e.to).getTime(),new Date(key(plus(w,7))+'T00:00').getTime());
 return Number.isFinite(start)&&Number.isFinite(end)?Math.max(0,end-start)/3600000:0;
}
function renderWorkload(){
 if(!manager())return '';
 const slots=schedule().filter(s=>taskVisible(s.task));
 const data=visiblePeople().map(p=>{const own=slots.filter(s=>s.assignee===p.id);return {p,h:own.reduce((a,x)=>a+x.minutes,0)/60,n:own.reduce((a,x)=>a+x.night,0)/60,count:own.length,extra:state.events.filter(e=>e.status==='confirmed'&&e.people.includes(p.id)).reduce((a,e)=>a+eventHoursForWeek(e,week),0)}});
 const fmt=n=>new Intl.NumberFormat(locale,{maximumFractionDigits:2}).format(n);
 const extraTotal=data.reduce((a,x)=>a+x.extra,0),total=data.reduce((a,x)=>a+x.h+x.extra,0),filled=slots.filter(s=>s.assignee!==null).length,max=Math.max(1,...data.map(x=>x.h+x.extra));
 return header(t('חלוקת עומסים','Workload'),new Intl.DateTimeFormat(locale,{day:'numeric',month:'long',year:'numeric'}).formatRange(week,plus(week,6)),'<button id="prev">'+t('הקודם','Previous')+'</button><button id="today">'+t('השבוע','This week')+'</button><button id="next">'+t('הבא','Next')+'</button>')+
 '<div class="filters">'+[0,1,2].map(n=>'<button data-unit="'+n+'" aria-pressed="'+(filter===n)+'">'+(n?unit(n):t('כל הפלוגה','All platoons'))+'</button>').join('')+'</div>'+
 '<div class="workload-stats">'+[[t('סה״כ שעות מתוכננות','Total planned hours'),fmt(total)],[t('שעות פעילות חד־פעמית','One-off event hours'),fmt(extraTotal)],[t('ממוצע לאדם','Average per person'),fmt(data.length?total/data.length:0)],[t('משמרות משובצות','Assigned slots'),filled+' / '+slots.length]].map(([l,v])=>'<div class="panel"><small>'+l+'</small><strong>'+v+'</strong></div>').join('')+'</div>'+
 [1,2].filter(u=>!filter||filter===u).map(u=>'<section class="panel"><h2>'+unit(u)+'</h2><p>'+t('שעות מתוכננות בדמו: שגרה בטורקיז, לילה בסגול, פעילות חד־פעמית באדום.','Planned demo hours: routine in teal, night in purple, one-off events in red.')+'</p><div class="workload-table" role="table"><div class="workload-row workload-head" role="row"><span role="columnheader">'+t('משתמש','Person')+'</span><span role="columnheader">'+t('חלוקת שעות','Hours breakdown')+'</span><span role="columnheader">'+t('סה״כ','Total')+'</span><span role="columnheader">'+t('לילה','Night')+'</span><span role="columnheader" class="extra-hours">'+t('חריגות','One-off')+'</span><span role="columnheader">'+t('משמרות','Slots')+'</span></div>'+data.filter(x=>x.p.u===u).map(x=>'<div class="workload-row" role="row"><b role="cell">'+escape(name(x.p))+'</b><div class="workload-track" role="cell"><i style="width:'+((x.h-x.n)/max*100)+'%"></i><i class="night" style="width:'+(x.n/max*100)+'%"></i><i class="extra" style="width:'+(x.extra/max*100)+'%"></i></div><span role="cell">'+fmt(x.h+x.extra)+'</span><span role="cell">'+fmt(x.n)+'</span><span role="cell" class="extra-hours">'+fmt(x.extra)+'</span><span role="cell">'+x.count+'</span></div>').join('')+'</div></section>').join('')+'<p class="muted">'+t('שעות פעילות מחושבות לפי משך הפעילות עצמה, ללא זמן הכנה והתאוששות. סכום שעות מתוכננות אינו דיווח ביצוע; חפיפות היסטוריות עשויות להיספר פעמיים.','Event hours use the event duration, excluding preparation and recovery. Planned totals are not actual attendance; historical overlaps may be counted twice.')+'</p>';
}
function renderScheduleSummary(slots){
 if(!manager())return '';
 const visible=slots.filter(s=>taskVisible(s.task)),filled=visible.filter(s=>s.assignee!==null).length;
 return '<div class="panel schedule-summary"><div class="task"><h2>'+t('שיבוץ שבועי אוטומטי · סימולציה','Automatic weekly allocation · simulation')+'</h2><b>'+filled+' / '+visible.length+' '+t('משמרות משובצות','slots assigned')+'</b></div><details><summary>'+t('כללי הסימולציה','Simulation rules')+'</summary><p>'+t('ברירת מחדל להדגמה: עד 4 שעות למשמרת, 8 שעות מנוחה, עד 8 שעות ביום ו־32 שעות בשבוע. איזון שעות ושעות לילה בתוך השבוע בלבד.','Demo defaults: up to 4h per shift, 8h rest, up to 8h per day and 32h per week. Balances hours and night hours within the week only.')+'</p></details>'+(filled<visible.length?'<p role="alert" class="formError">'+(visible.length-filled)+' '+t('משמרות ללא שיבוץ — אין להציג את הלוח כמלא.','unassigned slots — schedule is incomplete.')+'</p>':'')+'<details><summary>'+t('חלוקת עומס לפי חיילי דמו','Workload by fictional employee')+'</summary><div class="people">'+visiblePeople().map(p=>{const own=visible.filter(s=>s.assignee===p.id);return '<div class="person"><b>'+escape(name(p))+'</b><span>'+own.length+' '+t('משמרות','slots')+' · '+(own.reduce((n,s)=>n+s.minutes,0)/60).toFixed(1)+' '+t('שעות','hours')+'</span></div>'}).join('')+'</div></details></div>';
}
function calendarModeControls(){
 return '<div class="filters calendar-modes" aria-label="'+t('טווח תצוגה','Calendar view range')+'">'+[['week',t('שבועי','Week')],['month',t('חודשי','Month')],['range',t('טווח נבחר','Custom range')]].map(([v,l])=>'<button data-calendar-mode="'+v+'" aria-pressed="'+(calendarMode===v)+'">'+l+'</button>').join('')+'</div>';
}
function calendarScopeControls(){
 return '<div class="filters"><button data-view="personal" aria-pressed="'+personal+'">'+t('הלוז שלי','My schedule')+'</button><button data-view="team" aria-pressed="'+!personal+'">'+t('לוז כללי','Team schedule')+'</button>'+(!personal&&manager()?[0,1,2].map(n=>'<button data-unit="'+n+'" aria-pressed="'+(filter===n)+'">'+(n?unit(n):t('כל הפלוגה','All platoons'))+'</button>').join(''):'')+'</div>';
}
const calendarWeekOf=d=>plus(d,-d.getDay());
const calendarMonthOf=d=>new Date(d.getFullYear(),d.getMonth(),1,12);
const calendarMonthEnd=d=>new Date(d.getFullYear(),d.getMonth()+1,0,12);
function calendarRangeDates(a,b){
 if(!validDate(a)||!validDate(b)||a>b)return [];
 const out=[];for(let d=weekDate(a);key(d)<=b&&out.length<367;d=plus(d,1))out.push(d);
 return out.length<=366?out:[];
}
function calendarPeriod(){
 // Finite, explicitly configured dates only. Default recurring definitions are not an end date.
 const dates=state.weekSelections.filter(x=>personal?x.unit===me().u:taskVisible(x)).flatMap(x=>[x.week,key(plus(weekDate(x.week),6))]);
 const extra=state.tasks.filter(x=>x.week&&(personal?x.unit===me().u:taskVisible(x))).flatMap(x=>[x.week,key(plus(weekDate(x.week),6))]);
 const all=[...dates,...extra].filter(validDate).sort();
 return all.length?[all[0],all[all.length-1]]:[key(current),key(plus(current,6))];
}
function longCalendarDay(d){
 const w=calendarWeekOf(d),k=key(w),day=d.getDay(),date=key(d),bounds={from:date+'T00:00',to:key(plus(d,1))+'T00:00'};
 const saved=state.weekPlans[k]?.slots;
 const tasks=personal?(saved||[]).filter(x=>x.day===day&&x.assignee===userId).map(x=>title(x.task)):[...new Set(tasksForWeek(w).filter(x=>taskVisible(x)&&x.days.includes(day)).map(title))];
 const events=state.events.filter(e=>e.status==='confirmed'&&overlaps(e,bounds)&&(personal?eventAttendee(e):manager()?(me().r==='chief'||e.unit===me().u||eventInvitation(e)?.status==='accepted')&&(!filter||filter===e.unit):e.people.includes(userId)));
 const absent=state.requests.filter(r=>canSeeApprovedCalendar(r)&&overlaps(r,bounds));
 const named=state.weekSelections.filter(x=>x.week===k&&(personal?x.unit===me().u:taskVisible(x)));
 return {tasks,events,absent,named,saved:Boolean(saved)};
}
function renderLongMonth(month,from,to){
 const first=calendarMonthOf(month),last=calendarMonthEnd(month),offset=first.getDay(),dayCount=last.getDate();
 const weekdays=Array.from({length:7},(_,i)=>plus(current,i).toLocaleDateString(locale,{weekday:'short'}));
 const selected=Array.from({length:dayCount},(_,i)=>plus(first,i));
 return '<section class="panel long-month"><h2>'+first.toLocaleDateString(locale,{month:'long',year:'numeric'})+'</h2><div class="long-calendar-grid">'+weekdays.map(x=>'<div class="long-calendar-heading">'+escape(x)+'</div>').join('')+
 Array.from({length:offset},()=>'<div class="long-calendar-empty"></div>').join('')+
 selected.map(d=>{const k=key(d);if(k<from||k>to)return '<div class="long-calendar-empty"></div>';const info=longCalendarDay(d);const labels=[...info.events.map(e=>({label:e.name,cls:'oneoff'})),...info.absent.map(r=>({label:who(r.owner)+' · '+t('היעדרות','Absence'),cls:'leave'})),...info.tasks.map(x=>({label:x,cls:'routine'}))];
 const count=labels.length;
 return '<button class="long-calendar-day '+(k===key(new Date())?'long-today':'')+'" data-calendar-day="'+k+'" title="'+escape(d.toLocaleDateString(locale,{dateStyle:'full'}))+'"><div class="long-day-head"><strong>'+d.getDate()+'</strong>'+(count?'<small>'+count+'</small>':'')+'</div>'+(d.getDay()===0&&info.named.length?'<span class="long-chip template">'+escape(info.named.map(x=>x.name).join(' · '))+'</span>':'')+labels.slice(0,3).map(x=>'<span class="long-chip '+x.cls+'">'+escape(x.label)+'</span>').join('')+(count>3?'<small class="long-more">+'+(count-3)+'</small>':'')+(personal&&!info.saved&&!count?'<small class="long-unplanned">'+t('טרם נקבע','Not planned')+'</small>':'')+'</button>'}).join('')+
 Array.from({length:(7-(offset+dayCount)%7)%7},()=>'<div class="long-calendar-empty"></div>').join('')+'</div></section>';
}
function renderLongCalendar(){
 const monthly=calendarMode==='month',from=monthly?key(calendarMonth):rangeFrom,to=monthly?key(calendarMonthEnd(calendarMonth)):rangeTo;
 const days=calendarRangeDates(from,to),months=[];
 if(days.length)for(let m=calendarMonthOf(days[0]);key(m)<=to;m=new Date(m.getFullYear(),m.getMonth()+1,1,12))months.push(m);
 const controls=monthly?'<button id="monthPrev">'+t('הקודם','Previous')+'</button><button id="monthNow">'+t('החודש','This month')+'</button><button id="monthNext">'+t('הבא','Next')+'</button>':'';
 const form=monthly?'':'<form class="panel calendar-range-form" id="calendarRangeForm"><label>'+t('מתאריך','From')+'<input type="date" name="from" required value="'+escape(rangeFrom)+'"></label><label>'+t('עד תאריך','To')+'<input type="date" name="to" required value="'+escape(rangeTo)+'"></label><div class="controls"><button class="primary">'+t('הצגת טווח','Show range')+'</button><button type="button" id="calendarAllPeriod">'+t('כל התקופה שהוגדרה','Entire configured period')+'</button></div>'+(rangeError?'<p role="alert" class="formError">'+escape(rangeError)+'</p>':'')+'</form>';
 return header(monthly?t('לוח חודשי','Monthly calendar'):t('לוח לפי טווח','Date range calendar'),days.length?new Intl.DateTimeFormat(locale,{day:'numeric',month:'long',year:'numeric'}).formatRange(days[0],days[days.length-1]):t('בחרו טווח תאריכים','Select a date range'),controls)+calendarModeControls()+calendarScopeControls()+form+
 '<p class="muted">'+(personal?t('מוצגים שיבוצים אישיים שכבר נשמרו, פעילויות והיעדרויות. ימים שטרם נקבעו אינם תחזית שיבוץ.','Shows saved personal assignments, events and absences. Unplanned days are not assignment predictions.'):t('מוצגות הגדרות המשימות, פעילויות מאושרות והיעדרויות. לחיצה על יום פותחת את השבוע המפורט.','Shows task definitions, confirmed events and absences. Select a day to open the detailed week.'))+'</p>'+
 '<div class="long-legend"><span class="long-chip routine">'+t('שגרה','Routine')+'</span><span class="long-chip oneoff">'+t('פעילות חד־פעמית','One-off event')+'</span><span class="long-chip leave">'+t('היעדרות','Absence')+'</span></div>'+
 months.map(m=>renderLongMonth(m,from,to)).join('');
}
function renderCalendar(){
 if(calendarMode!=='week')return renderLongCalendar();
 const days=Array.from({length:7},(_,i)=>i);
 const range=new Intl.DateTimeFormat(locale,{day:'numeric',month:'long',year:'numeric'}).formatRange(week,plus(week,6));
 const visible=(task,d)=>taskVisible(task)&&(!task.week||task.week===key(week))&&task.days.includes(d);
 const slots=schedule();
 const showTemplates=templates&&!personal;
 const historical=slots.filter(s=>s.locked&&(personal?s.assignee===userId:taskVisible(s.task)));
 const visibleEvents=state.events.filter(e=>e.status==='confirmed'&&overlaps(eventWindow(e),{from:key(week)+'T00:00',to:key(plus(week,7))+'T00:00'})&&(personal?eventAttendee(e):manager()&&(!filter||filter===e.unit)&&(me().r==='chief'||me().u===e.unit||eventInvitation(e)?.status==='accepted')));
 const eventSummary=visibleEvents.length?'<section class="panel weekly-events"><h2>'+t('פעילויות חד־פעמיות בשבוע','One-off events this week')+'</h2>'+visibleEvents.map(e=>{const historicalConflict=historical.some(s=>e.people.includes(s.assignee)&&overlaps(s,eventWindow(e)));return '<div class="task"><div><b>'+escape(e.name)+'</b><p>'+escape(dateTime(e.from))+' – '+escape(dateTime(e.to))+'</p>'+bufferDetails(e)+(historicalConflict?'<p class="formError">'+t('חפיפה עם רשומה שכבר ננעלה — נדרש בירור ידני.','Overlap with a locked record — manual review required.')+'</p>':'')+'</div><button data-go="events">'+t('פרטים','Details')+'</button></div>'}).join('')+'</section>':'';
 const sharedEvents=d=>visibleEvents.flatMap(e=>{
  const from=key(plus(week,d))+'T00:00',to=key(plus(week,d+1))+'T00:00';
  if(!overlaps(e,{from,to}))return [];
  return [{id:'event-'+e.id,unit:e.unit,name:e.name,all:false,start:e.from<=from?'00:00':e.from.slice(11,16),end:e.to>=to?'24:00':e.to.slice(11,16),shared:true,people:e.people}];
 });
 const dayEvents=d=>showTemplates?tasksForWeek(week).filter(task=>visible(task,d)):slots.filter(s=>s.day===d&&(personal?s.assignee===userId:taskVisible(s.task))).map(s=>({...s.task,all:false,start:hhmm(s.a),end:hhmm(s.b),assignee:s.assignee,slot:true,locked:s.locked,estimated:s.estimated})).concat(sharedEvents(d));
 const absences=d=>state.requests.filter(r=>canSeeApprovedCalendar(r)&&r.from<key(plus(week,d+1))+'T00:00'&&r.to>key(plus(week,d))+'T00:00');
 const shown=slots.filter(s=>personal?s.assignee===userId:taskVisible(s.task));
 const agendaView=()=>'<div class="agenda-days">'+days.map(d=>{const items=shown.filter(s=>s.day===d);const shared=sharedEvents(d);return '<section class="panel"><h2>'+dayName(d)+' · '+plus(week,d).getDate()+'</h2>'+items.map(s=>'<div class="agenda-row"><bdi dir="ltr">'+hhmm(s.a)+'–'+hhmm(s.b)+'</bdi><span class="agenda-task '+color(s.task)+'">'+escape(title(s.task))+'</span><b>'+escape(s.assignee===null?t('ללא שיבוץ','Unassigned'):who(s.assignee))+'</b></div>').join('')+shared.map(e=>'<div class="agenda-row shared-event"><bdi dir="ltr">'+e.start+'–'+e.end+'</bdi><b>'+escape(e.name)+'</b><span>'+t('פעילות משותפת','Shared event')+'</span></div>').join('')+absences(d).map(r=>'<div class="agenda-row absence"><span>'+t('היעדרות מאושרת','Approved absence')+'</span><b>'+escape(who(r.owner))+'</b></div>').join('')+(!items.length&&!shared.length&&!absences(d).length?'<p>'+t('אין אירועים','No events')+'</p>':'')+'</section>'}).join('')+'</div>';
 return header(t('לוח שבועי','Weekly calendar'),range,'<button id="prev">'+t('הקודם','Previous')+'</button><button id="today">'+t('השבוע','This week')+'</button><button id="next">'+t('הבא','Next')+'</button>')+
 calendarModeControls()+'<div class="filters"><button data-view="personal" aria-pressed="'+personal+'">'+t('הלוז שלי','My schedule')+'</button><button data-view="team" aria-pressed="'+!personal+'">'+t('לוז כללי','Team schedule')+'</button>'+(!personal&&manager()?[0,1,2].map(n=>'<button data-unit="'+n+'" aria-pressed="'+(filter===n)+'">'+(n?unit(n):t('כל הפלוגה','All platoons'))+'</button>').join(''):'')+(!personal?'<button id="toggleTemplates" aria-pressed="'+showTemplates+'">'+(showTemplates?t('הצג שיבוצים','Show assignments'):t('הצג תבניות','Show templates'))+'</button>':'')+(!showTemplates?'<button id="toggleAgenda" aria-pressed="'+agenda+'">'+(agenda?t('לוח שנה','Calendar grid'):t('רשימה יומית','Daily list'))+'</button>':'')+'</div>'+
 (historical.length?'<p class="muted history-hint">'+t('שיבוצים שהחלו נעולים בתכנית המקומית. רשומות ששוחזרו בביקור ראשון הן הערכה בלבד, לא דיווח ביצוע.','Started slots are locked in the local plan. First-visit historical estimates are not attendance records.')+'</p>':'')+
 (personal?'<p class="muted">'+t('השיבוצים האישיים וההיעדרויות שלך בסימולציה בלבד.','Your personal assignments and approved absences in the simulation.')+'</p>':!showTemplates?renderScheduleSummary(slots):'')+eventSummary+
 (agenda&&!showTemplates?agendaView():'<div class="scroll"><div class="grid '+(!days.some(d=>dayEvents(d).some(task=>task.all)||absences(d).length)?'no-all':'')+'"><div class="head"></div>'+days.map(i=>'<div class="head '+(key(plus(week,i))===key(now)?'today':'')+'"><span>'+dayName(i)+'</span><b>'+plus(week,i).getDate()+'</b></div>').join('')+
 '<div class="all"><small>'+t('כל היום','All day')+'</small></div>'+days.map(d=>'<div class="all">'+dayEvents(d).filter(task=>task.all).map(task=>'<span class="chip '+color(task)+'">'+escape(title(task))+' · '+unit(task.unit)+'</span>').join('')+absences(d).map(r=>'<span class="chip absence">'+escape(who(r.owner))+' · '+t('לא זמין','Unavailable')+'</span>').join('')+'</div>').join('')+
 '<div class="axis">'+Array.from({length:24},(_,h)=>'<span dir="ltr" style="top:'+h*28+'px">'+String(h).padStart(2,'0')+':00</span>').join('')+'</div>'+days.map(d=>{const events=dayEvents(d).filter(task=>!task.all);const lanes=events.map((task,i)=>{const prior=events.slice(0,i);let lane=0;while(prior.some((p,j)=>p._lane===lane&&clock(p.end)>clock(task.start)&&clock(p.start)<clock(task.end)))lane++;task._lane=lane;return lane});const width=100/Math.max(1,...lanes.map(x=>x+1));return '<div class="col">'+events.map((task,i)=>'<div class="event '+(task.shared?'shared-event':color(task))+'" style="top:'+clock(task.start)/1440*100+'%;height:'+(clock(task.end)-clock(task.start))/1440*100+'%;inset-inline-start:calc('+lanes[i]*width+'% + 2px);width:calc('+width+'% - 4px)"><b>'+escape(title(task))+'</b><bdi dir="ltr">'+task.start+'–'+task.end+'</bdi>'+ (task.shared?'<span class="assignee">'+t('פעילות משותפת','Shared event')+'</span>':task.slot?'<span class="assignee">'+(task.assignee===null?t('ללא שיבוץ','Unassigned'):escape(who(task.assignee)))+'</span>':unit(task.unit))+'</div>').join('')+'</div>'}).join('')+'</div></div>');
}
function managerAttention(){
 const mine=e=>e.status!=='cancelled'&&(me().r==='chief'||e.unit===me().u)&&(!filter||e.unit===filter);
 const pendingRequests=state.requests.filter(r=>canReviewRequest(r)||canApproveRequest(r));
 const pendingEvents=state.events.filter(e=>mine(e)&&e.status==='draft');
 const shortages=pendingEvents.filter(e=>eventAvailability(e).missing>0);
 const invitations=state.events.filter(e=>e.status!=='cancelled'&&eventInvitation(e)?.status==='pending'&&eventWindow(e).from>localStamp());
 const rows=[
 [t('בקשות הממתינות להחלטתך','Requests awaiting your decision'),pendingRequests.length,'requests',false],
 [t('פעילויות ממתינות לבחירת משתתפים','Events awaiting participants'),pendingEvents.length,'events',false],
 [t('פעילויות עם מחסור במשתתפים','Events with insufficient participants'),shortages.length,'events',true],
 [t('הזמנות ממתינות לתשובתך','Invitations awaiting your response'),invitations.length,'events',false]];
 return '<section class="panel attention-panel"><div class="task"><h2>'+t('חריגים ודורשים טיפול','Exceptions and action items')+'</h2><small>'+t('קטגוריות עשויות לחפוף','Categories may overlap')+'</small></div><div class="attention-grid">'+rows.map(([label,n,target,urgent])=>'<button class="attention-tile '+(urgent&&n?'urgent':'')+'" data-go="'+target+'"><small>'+label+'</small><strong>'+n+'</strong></button>').join('')+'</div></section>';
}
function renderHome(){
 if(!manager())return renderCalendar();
 const people=visiblePeople();
 const date=new Date(),stamp=key(date)+'T'+String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
 const absent=people.filter(p=>state.requests.some(r=>r.owner===p.id&&r.status==='approved'&&r.from<=stamp&&stamp<r.to)).length;
 const pending=state.requests.filter(r=>canSee(r)&&(me().r==='chief'?r.status==='final':r.status==='review'&&person(r.owner)?.u===me().u)).length;
 const metrics=[[t('חיילים בתצוגה','People in view'),people.length,'neutral'],[t('ללא היעדרות מאושרת','No approved absence'),people.length-absent,'green'],[t('בהיעדרות מאושרת','Approved absence'),absent,'blue'],[t('בקשות לטיפול','Awaiting review'),pending,'amber']];
 return header(t('תמונת מצב','Overview'),escape(who(userId))+' · '+date.toLocaleDateString(locale,{dateStyle:'full'}),'<button class="primary" data-go="calendar">'+t('פתיחת לוח שבועי','Open weekly calendar')+' ←</button>')+
 '<div class="filters">'+[0,1,2].map(n=>'<button data-unit="'+n+'" aria-pressed="'+(filter===n)+'">'+(n?unit(n):t('כל הפלוגה','All platoons'))+'</button>').join('')+'</div>'+
 '<div class="dashboard-metrics">'+metrics.map(([label,value,c])=>'<article class="stat '+c+'"><small>'+label+'</small><strong>'+value+'</strong></article>').join('')+'</div>'+
 managerAttention()+'<section class="panel"><h2>'+t('פילוח היעדרויות בדמו','Demo absence breakdown')+'</h2><p class="muted">'+t('מחושב מבקשות מאושרות בלבד, לא נתוני נוכחות או מיקום בפועל.','Calculated only from approved requests, not actual attendance or location.')+'</p>'+[[t('ללא היעדרות מאושרת','No approved absence'),people.length-absent,'green'],[t('בהיעדרות מאושרת','Approved absence'),absent,'blue']].map(([label,num,c])=>'<div class="barrow"><div><span>'+label+'</span><bdi>'+num+' / '+people.length+'</bdi></div><div class="track"><i class="'+c+'" style="width:'+(people.length?num/people.length*100:0)+'%"></i></div></div>').join('')+'</section>'+
 '<div class="home-columns"><section class="panel"><div class="task"><h2>'+t('מחלקות','Platoons')+'</h2><button data-go="people">'+t('כוח אדם','Personnel')+'</button></div>'+[1,2].filter(u=>!filter||filter===u).map(u=>'<button class="unit-card" data-open-unit="'+u+'"><span><b>'+unit(u)+'</b><small>'+escape(who(u))+'</small></span><strong>12</strong></button>').join('')+'</section><section class="panel"><div class="task"><h2>'+t('משימות דמו','Demo tasks')+'</h2><button data-go="tasks">'+t('כל המשימות','All tasks')+'</button></div>'+tasksForWeek(week).filter(taskVisible).map(task=>'<div class="task-line"><i class="dot '+color(task)+'"></i><b>'+escape(title(task))+'</b><small dir="ltr">'+(task.all?'24/7':task.start+'–'+task.end)+'</small></div>').join('')+'</section></div>'+
 '<section class="panel task"><div><h2>'+t('בקשות ואישורים','Requests and approvals')+'</h2><p>'+pending+' '+t('בקשות ממתינות לטיפול שלך','requests waiting for your review')+'</p></div><button class="primary" data-go="requests">'+t('פתיחת בקשות','Open requests')+'</button></section>';
}
function renderPeople(){
 if(!manager())return '';
 return header(t('כוח אדם','Personnel'),t('כל העובדים בדמו הם פיקטיביים','All demo identities are fictional'))+'<div class="filters">'+[0,1,2].map(n=>'<button data-unit="'+n+'" aria-pressed="'+(filter===n)+'">'+(n?unit(n):t('כל הפלוגה','All platoons'))+'</button>').join('')+'</div>'+
 [1,2].filter(u=>!filter||filter===u).map(u=>'<section class="panel"><h2>'+unit(u)+' <small>12 '+t('חיילים','soldiers')+'</small></h2><p>'+escape(who(u))+'</p><div class="people">'+visiblePeople().filter(p=>p.u===u).map(p=>'<div class="person"><div class="avatar">'+String(p.id%100).padStart(2,'0')+'</div><div><b>'+escape(name(p))+'</b><small>'+t('מזהה דמו','Demo ID')+' '+p.id+'</small></div><button data-person="'+p.id+'">'+t('כניסה לדמו','Demo login')+'</button></div>').join('')+'</div></section>').join('');
}
function weeklyEventTasks(){
 const bounds={from:key(week)+'T00:00',to:key(plus(week,7))+'T00:00'};
 const items=state.events.filter(e=>e.status!=='cancelled'&&(me().r==='chief'||e.unit===me().u)&&(!filter||filter===e.unit)&&overlaps(e,bounds));
 return '<section class="panel"><div class="task"><h2>'+t('פעילויות חד־פעמיות בשבוע','One-off events this week')+'</h2><button data-go="events">'+t('כל הפעילויות','All events')+'</button></div>'+
 (items.length?items.map(e=>'<article class="weekly-event-task"><div class="task"><div><b>'+escape(e.name)+'</b><p>'+unit(e.unit)+' · '+escape(dateTime(e.from))+' – '+escape(dateTime(e.to))+'</p></div><span class="status '+(e.status==='confirmed'?'approved':'review')+'">'+(e.status==='confirmed'?t('אושר','Confirmed'):t('ממתינה לאישור','Pending'))+'</span></div>'+renderEventActions(e)+'</article>').join(''):'<p class="muted">'+t('אין פעילויות חד־פעמיות בשבוע הנבחר.','No one-off events in the selected week.')+'</p>')+'</section>';
}
function renderTasks(){
 if(!manager())return '';
 const assigned=state.weekSelections.filter(a=>a.week===key(week)&&(me().r==='chief'||a.unit===me().u));
 return header(t('משימות שבועיות','Weekly tasks'),new Intl.DateTimeFormat(locale,{day:'numeric',month:'long',year:'numeric'}).formatRange(week,plus(week,6)),'<button id="prev">'+t('הקודם','Previous')+'</button><button id="today">'+t('השבוע','This week')+'</button><button id="next">'+t('הבא','Next')+'</button><button data-go="weekLibrary">'+t('תבניות שבוע','Weekly templates')+'</button><button class="primary" id="new">+ '+t('משימה','Task')+'</button>')+
 assigned.map(a=>'<section class="panel"><small>'+unit(a.unit)+' · '+t('תבנית השבוע','Weekly template')+'</small><h2>'+escape(a.name)+'</h2></section>').join('')+
 weeklyEventTasks()+tasksForWeek(week).filter(taskVisible).map(task=>'<section class="panel task"><div><h2>'+escape(title(task))+'</h2><p>'+unit(task.unit)+' · <bdi dir="ltr">'+(task.all?'24/7':task.start+'–'+task.end)+'</bdi> · '+task.days.length+' '+t('ימים','days')+'</p></div>'+((me().r==='chief'||me().u===task.unit)&&!task.templateId?'<button data-delete-task="'+task.id+'">'+t('הסרה','Remove')+'</button>':'')+'</section>').join('');
}
const templateScope=u=>manager()&&(me().r==='chief'||me().u===u);
const templateVisible=p=>templateScope(p.unit);
const weekDate=v=>new Date(v+'T12:00');
const validDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')&&!Number.isNaN(weekDate(v).getTime())&&key(weekDate(v))===v;
function templateWeeks(from,to){
 if(!validDate(from)||!validDate(to)||from<=key(current)||from>to||weekDate(from).getDay()!==0||weekDate(to).getDay()!==6)return [];
 const result=[];for(let d=weekDate(from);key(d)<=to&&result.length<17;d=plus(d,7))result.push(key(d));
 return result.length<=16?result:[];
}
const templateId=()=>crypto.randomUUID();
function renderWeekLibrary(){
 if(!manager())return '';
 const items=state.weekTemplates.filter(templateVisible);
 return header(t('תבניות שבועיות','Weekly templates'),t('ספריית תבניות לדמו · הגדרות משימה בלבד, ללא שמות משתתפים','Demo template library · task definitions only, no participant names'),'<button class="primary" id="newWeekTemplate">+ '+t('תבנית חדשה','New template')+'</button>')+
 '<p class="muted">'+t('בחרו תבנית וטווח שבועות עתידיים. כל שבוע מקבל עותק עצמאי; עריכת התבנית לא תשנה עותקים קיימים.','Choose a template and a future week range. Each week gets its own copy; edits do not change existing copies.')+'</p>'+
 (items.length?items.map(p=>'<section class="panel week-template"><div class="task"><div><h2>'+escape(p.name)+'</h2><small>'+unit(p.unit)+' · '+p.tasks.length+' '+t('משימות','tasks')+'</small></div><div class="controls"><button data-edit-week-template="'+escape(p.id)+'">'+t('עריכה','Edit')+'</button><button class="primary" data-apply-week-template="'+escape(p.id)+'">'+t('שימוש בתבנית','Use template')+'</button></div></div><details><summary>'+t('תצוגת משימות','Task preview')+'</summary>'+p.tasks.map(x=>'<div class="template-preview-row"><b>'+escape(x.name)+'</b><bdi dir="ltr">'+(x.all?'24h':escape(x.start+'–'+x.end))+'</bdi><small>'+x.days.map(d=>plus(current,d).toLocaleDateString(locale,{weekday:'short'})).join(' · ')+'</small></div>').join('')+'</details></section>').join(''):'<section class="panel empty">'+t('עדיין אין תבניות שבועיות.','No weekly templates yet.')+'</section>')+
 '<section class="panel"><h2>'+t('שבועות שנקבעו','Configured weeks')+'</h2>'+state.weekSelections.filter(a=>templateScope(a.unit)).sort((a,b)=>a.week.localeCompare(b.week)).map(a=>'<div class="template-preview-row"><b>'+escape(a.name)+'</b><bdi>'+escape(a.week)+' – '+key(plus(weekDate(a.week),6))+'</bdi><small>'+unit(a.unit)+'</small><button data-open-template-week="'+escape(a.week)+'">'+t('פתיחה','Open')+'</button></div>').join('')+'</section>';
}
function templateRow(task={}){
 const row=document.createElement('fieldset');row.className='template-task-editor';
 row.innerHTML='<div class="task"><legend>'+t('הגדרת משימה','Task definition')+'</legend><button type="button" class="remove-template-row">'+t('הסרה','Remove')+'</button></div><label>'+t('שם משימה','Task name')+'<input class="template-name" required maxlength="80" value="'+escape(task.name||'')+'"></label><div class="template-days">'+Array.from({length:7},(_,i)=>'<label><input type="checkbox" value="'+i+'" '+((task.days||[0,1,2,3,4,5,6]).includes(i)?'checked':'')+'>'+plus(current,i).toLocaleDateString(locale,{weekday:'short'})+'</label>').join('')+'</div><label><input type="checkbox" class="template-all" '+(task.all?'checked':'')+'> '+t('כל היממה','All day')+'</label><div class="template-time"><label>'+t('התחלה','Start')+'<input type="time" class="template-start" value="'+escape(task.start==='24:00'?'00:00':task.start||'09:00')+'"></label><label>'+t('סיום','End')+'<input type="time" class="template-end" value="'+escape(task.end==='24:00'?'17:00':task.end||'17:00')+'"></label></div>';
 row.querySelector('.remove-template-row').onclick=()=>row.remove();
 const all=row.querySelector('.template-all'),times=row.querySelector('.template-time');
 const toggle=()=>{times.hidden=all.checked;times.querySelectorAll('input').forEach(i=>i.disabled=all.checked)};all.onchange=toggle;toggle();
 return row;
}
function editWeekTemplate(id){
 if(!manager())return;
 const existing=id&&state.weekTemplates.find(p=>p.id===id);if(id&&(!existing||!templateVisible(existing)))return;
 const d=eventDialog('<h2>'+t('תבנית שבועית','Weekly template')+'</h2><label>'+t('שם התבנית','Template name')+'<input name="templateName" maxlength="80" required value="'+escape(existing?.name||'')+'"></label><label>'+t('קבוצה','Group')+'<select name="templateUnit" '+(existing?'disabled':'')+'>'+[1,2].filter(templateScope).map(u=>'<option value="'+u+'" '+(existing?.unit===u?'selected':'')+'>'+unit(u)+'</option>').join('')+'</select></label><div id="templateRows"></div><button type="button" id="addTemplateRow">+ '+t('הוספת משימה','Add task')+'</button>');
 const f=d.querySelector('form'),rows=d.querySelector('#templateRows'),err=d.querySelector('.formError');
 (existing?.tasks||[{}]).forEach(x=>rows.append(templateRow(x)));
 d.querySelector('#addTemplateRow').onclick=()=>{if(rows.children.length<30)rows.append(templateRow())};
 f.onsubmit=ev=>{ev.preventDefault();const n=f.elements.templateName.value.trim(),u=existing?.unit||Number(f.elements.templateUnit.value);
 const tasks=[...rows.children].map(row=>{const all=row.querySelector('.template-all').checked;return {name:row.querySelector('.template-name').value.trim(),days:[...row.querySelectorAll('.template-days input:checked')].map(x=>Number(x.value)),all,start:all?'00:00':row.querySelector('.template-start').value,end:all?'24:00':row.querySelector('.template-end').value}});
 const distinct=new Set(tasks.map(x=>JSON.stringify({...x,name:x.name.toLowerCase()})));
 if(!n||!templateScope(u)||!tasks.length||tasks.length>30||distinct.size!==tasks.length||tasks.some(x=>!x.name||!x.days.length||!x.all&&(!x.start||!x.end||x.start>=x.end))){err.textContent=t('יש להזין שם, לפחות משימה אחת תקינה וללא כפילויות.','Enter a name and at least one valid, nonduplicate task.');return}
 if(state.weekTemplates.some(p=>p.id!==id&&p.unit===u&&p.name.toLowerCase()===n.toLowerCase())){err.textContent=t('כבר קיימת תבנית בשם זה בקבוצה.','A template with this name already exists in the group.');return}
 const record={id:existing?.id||templateId(),name:n,unit:u,tasks,revision:(existing?.revision||0)+1};
 state.weekTemplates=existing?state.weekTemplates.map(p=>p.id===id?record:p):[...state.weekTemplates,record];save();d.close();draw()};
}
function applyWeekTemplate(id){
 const p=state.weekTemplates.find(x=>x.id===id);if(!p||!templateVisible(p))return;
 const start=key(week>current?week:plus(current,7)),end=key(plus(weekDate(start),6));
 const d=eventDialog('<h2>'+t('שימוש בתבנית','Use template')+' · '+escape(p.name)+'</h2><p class="muted">'+t('התחלה ביום ראשון, סיום בשבת. עד 16 שבועות עתידיים. תבנית מחליפה הגדרות ברירת מחדל לקבוצה בשבועות שנבחרו; משימות ידניות נשמרות.','Start Sunday, end Saturday. Up to 16 future weeks. The template replaces default definitions for the group in selected weeks; manual tasks are preserved.')+'</p><label>'+t('מתאריך','From date')+'<input name="weekFrom" type="date" min="'+key(plus(current,7))+'" value="'+start+'" required></label><label>'+t('עד תאריך','To date')+'<input name="weekTo" type="date" min="'+key(plus(current,13))+'" value="'+end+'" required></label><div id="templateApplyPreview" aria-live="polite" class="event-buffer"></div>');
 const f=d.querySelector('form'),err=d.querySelector('.formError'),preview=d.querySelector('#templateApplyPreview');
 function selected(){return templateWeeks(f.elements.weekFrom.value,f.elements.weekTo.value)}
 function conflict(weeks){return weeks.some(k=>state.weekSelections.some(a=>a.unit===p.unit&&a.week===k))}
 function update(){const weeks=selected();preview.textContent=!weeks.length?t('יש לבחור שבועות עתידיים מלאים.','Choose complete future weeks.'):conflict(weeks)?t('כבר קיימת תבנית באחד השבועות שנבחרו.','A template is already assigned in the selected range.'):weeks.length+' '+t('שבועות','weeks')+' · '+(weeks.length*p.tasks.length)+' '+t('הגדרות משימה','task definitions')}
 f.elements.weekFrom.onchange=()=>{if(validDate(f.elements.weekFrom.value))f.elements.weekTo.value=key(plus(weekDate(f.elements.weekFrom.value),6));update()};f.elements.weekTo.onchange=update;update();
 f.onsubmit=ev=>{ev.preventDefault();const weeks=selected();if(!templateVisible(p)||!weeks.length||conflict(weeks)){err.textContent=t('טווח לא תקין או שבוע שכבר הוגדר. לא בוצע שינוי.','Invalid range or an already configured week. Nothing changed.');return}
 let next=Math.max(Date.now(),...state.tasks.map(x=>Number(x.id)||0))+1;
 for(const k of weeks){state.weekSelections.push({week:k,unit:p.unit,name:p.name,templateId:p.id,revision:p.revision});for(const x of p.tasks)state.tasks.push({...x,days:[...x.days],id:next++,unit:p.unit,week:k,templateId:p.id})}
 save();week=weekDate(weeks[0]);page='tasks';d.close();draw()};
}
function previewRequest(r,w=week){
 const before=weekPlan(w);
 const simulated=state.requests.map(x=>x.id===r.id?{...x,status:'approved'}:x.id===r.replaces&&x.status==='approved'?{...x,status:'superseded'}:x);
 const after=weekPlan(w,{requests:simulated});
 const scope=x=>x.task.unit===person(r.owner)?.u;
 const a=before.filter(scope),b=after.filter(scope);
 return {changed:a.filter((x,i)=>x.assignee!==b[i]?.assignee).length,before:a.filter(x=>x.assignee===null).length,after:b.filter(x=>x.assignee===null).length};
}
function requestImpact(r){
 if(!manager()||!canReadRequestDetails(r)||!['review','final'].includes(r.status))return '';
 const d=new Date(r.from.slice(0,10)+'T12:00'),w=plus(d,-d.getDay()),p=previewRequest(r,w);
 return '<details class="request-impact"><summary>'+t('השפעה צפויה · השבוע הראשון של הבקשה','Expected impact · first week of request')+'</summary><p>'+t('שיבוצים שישתנו','Assignments changed')+': <strong>'+p.changed+'</strong></p><p>'+t('ללא שיבוץ לפני ואחרי','Unassigned before and after')+': <strong dir="ltr">'+p.before+' → '+p.after+'</strong></p><p>'+t('זוהי סימולציה בלבד, אינה משנה את הבקשה או את הלוח.','This is a simulation only; no request or schedule is changed.')+'</p></details>';
}
function renderRequests(){
 const rows=state.requests.filter(canSee).filter(r=>requestFilter==='all'||(requestFilter==='pending'?['review','final'].includes(r.status):r.status===requestFilter)).filter(r=>!search||[who(r.owner),canReadRequestDetails(r)?r.reason:'',status(r.status)].some(v=>String(v).toLowerCase().includes(search.toLowerCase()))).slice().reverse();
 return header(t('בקשות ואישורים','Requests and approvals'),t('מעקב אחר כל שלב בהחלטה','Track every decision step'),'<button class="primary" id="request">+ '+t('בקשה חדשה','New request')+'</button>')+'<div class="request-tools"><div class="filters">'+[['all',t('הכל','All')],['pending',t('ממתינות','Pending')],['approved',status('approved')],['rejected',status('rejected')],['cancelled',status('cancelled')]].map(([v,l])=>'<button data-rfilter="'+v+'" aria-pressed="'+(requestFilter===v)+'">'+l+'</button>').join('')+'</div><form id="searchForm"><input id="searchRequests" placeholder="'+t('חיפוש לפי שם או סיבה','Search name or reason')+'" value="'+escape(search)+'"><button>'+t('חיפוש','Search')+'</button></form></div>'+
 (rows.length?rows.map(r=>{const owner=r.owner===userId, reviewer=canReviewRequest(r), final=canApproveRequest(r),details=canReadRequestDetails(r);return '<section class="panel request"><div class="task"><div><h2>'+escape(who(r.owner))+'</h2><p><bdi>'+escape(dateTime(r.from))+' – '+escape(dateTime(r.to))+'</bdi></p></div><span class="status '+r.status+'">'+status(r.status)+'</span></div>'+(details?'<p>'+escape(r.reason)+'</p>':'<p class="muted">'+t('פרטים אישיים מוסתרים','Personal details hidden')+'</p>')+(details&&r.recommendation?'<p>'+t('המלצת מ״מ: ','Manager recommendation: ')+escape(r.recommendation==='essential'?t('מחייבת','Essential'):t('גמישה','Flexible'))+'</p>':'')+
 (details?'<details><summary>'+t('היסטוריית החלטות','Decision history')+'</summary>'+r.history.map(h=>'<p class="muted">'+escape(who(h.by))+' · '+escape(h.text)+' · '+escape(dateTime(h.at))+'</p>').join('')+'</details>':'')+requestImpact(r)+'<div class="controls">'+(reviewer?'<button data-action="essential" data-r="'+r.id+'">'+t('העבר · מחייבת','Forward · essential')+'</button><button data-action="flexible" data-r="'+r.id+'">'+t('העבר · גמישה','Forward · flexible')+'</button>':'')+(final?'<button class="primary" data-action="approved" data-r="'+r.id+'">'+t('אישור סופי','Final approval')+'</button>':'')+((reviewer||final)?'<button data-action="rejected" data-r="'+r.id+'">'+t('דחייה','Reject')+'</button>':'')+(owner&&active(r)?'<button data-action="cancelled" data-r="'+r.id+'">'+t('ביטול בקשה','Cancel request')+'</button>':'')+(owner&&r.status==='approved'?'<button data-action="change" data-r="'+r.id+'">'+t('בקשת שינוי','Request change')+'</button>':'')+'</div></section>'}).join(''):'<section class="panel empty">'+t('אין בקשות עדיין. אפשר להגיש בקשה באמצעות הכפתור למעלה.','No requests yet. Submit a request using the button above.')+'</section>');
}
// Separate civilian event prototype. Does not modify the recurring roster.
const eventInvitation=e=>e.invitations?.find(i=>i.id===userId);
const eventVisible=e=>me().r==='chief'||me().r==='manager'&&e.unit===me().u||Boolean(eventInvitation(e))||['confirmed','cancelled'].includes(e.status)&&e.people.includes(userId);
const eventAttendee=e=>e.people.includes(userId)||e.createdBy===userId||eventInvitation(e)?.status==='accepted';
const canCancelEvent=e=>e.status!=='cancelled'&&!archivedEvent(e)&&(me().r==='chief'||me().r==='manager'&&e.createdBy===userId)&&(e.status==='draft'||eventWindow(e).from>localStamp());
const eventConflicts=(id,e)=>state.requests.some(r=>r.owner===id&&r.status==='approved'&&overlaps(r,eventWindow(e)))||state.events.some(x=>x.id!==e.id&&x.status==='confirmed'&&x.people.includes(id)&&overlaps(eventWindow(x),eventWindow(e)));
const agendaKinds=()=>[['welcome',t('התכנסות','Welcome')],['opening',t('פתיחה','Opening')],['workshop',t('סדנה','Workshop')],['break',t('הפסקה','Break')],['summary',t('סיכום','Summary')],['other',t('אחר','Other')]];
const localStamp=()=>{const d=new Date();return key(d)+'T'+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
const archivedEvent=e=>state.civilianArchive.find(a=>a.eventId===e.id);
const canEditAgenda=e=>(me().r==='chief'||me().r==='manager'&&e.createdBy===userId)&&!archivedEvent(e)&&e.status!=='cancelled';
const eventEditable=e=>e.status!=='cancelled'&&!archivedEvent(e)&&(e.status==='draft'||eventWindow(e).from>localStamp());
const canEditEvent=e=>(me().r==='chief'||me().r==='manager'&&e.createdBy===userId)&&eventEditable(e);
const canEditBuffer=e=>me().r==='manager'&&me().u===e.unit&&eventEditable(e);
const fmtHours=m=>new Intl.NumberFormat(locale,{maximumFractionDigits:2}).format((m||0)/60);
function bufferDetails(e){
 if(!eventHasBuffer(e))return '';
 const w=eventWindow(e);
 return '<div class="event-buffer"><small>'+t('חלון זמינות מורחב','Extended availability window')+'</small><bdi>'+escape(dateTime(w.from))+' – '+escape(dateTime(w.to))+'</bdi><small>'+t('לפני','Before')+': '+fmtHours(e.beforeMinutes)+' '+t('ש׳','h')+' · '+t('אחרי','After')+': '+fmtHours(e.afterMinutes)+' '+t('ש׳','h')+'</small></div>';
}
function eventRevision(e,action,before){
 e.changeHistory ||= [];e.changeHistory.push({action,before,after:{name:e.name,from:e.from,to:e.to,count:e.count,beforeMinutes:e.beforeMinutes||0,afterMinutes:e.afterMinutes||0,people:[...e.people]},at:new Date().toISOString(),actor:userId});
}
function eventSnapshot(e){return {name:e.name,from:e.from,to:e.to,count:e.count,beforeMinutes:e.beforeMinutes||0,afterMinutes:e.afterMinutes||0,people:[...e.people]}}
function renderInvitations(e){
 const i=eventInvitation(e),labels={pending:t('ממתין לתשובה','Pending'),accepted:t('אישר השתתפות','Accepted'),declined:t('דחה השתתפות','Declined')};
 return (manager()&&e.invitations?.length?'<details><summary>'+t('מוזמנים','Invited')+' ('+e.invitations.length+')</summary>'+e.invitations.map(x=>'<p>'+escape(who(x.id))+' · '+labels[x.status]+'</p>').join('')+'</details>':'')+
 (i&&e.status!=='cancelled'&&eventWindow(e).from>localStamp()?'<div class="event-buffer"><b>'+t('ההזמנה שלך','Your invitation')+': '+labels[i.status]+'</b><div class="controls"><button data-rsvp="'+e.id+'" data-answer="accepted">'+t('אישור השתתפות','Accept invitation')+'</button><button data-rsvp="'+e.id+'" data-answer="declined">'+t('דחיית הזמנה','Decline invitation')+'</button></div></div>':'');
}
function answerInvitation(id,answer){
 const e=state.events.find(x=>x.id===id),i=e&&eventInvitation(e);
 if(!e||!i||e.status==='cancelled'||eventWindow(e).from<=localStamp()||!['accepted','declined'].includes(answer)||i.status===answer)return;
 i.status=answer;i.respondedAt=new Date().toISOString();
 notify(e.createdBy,t('התקבלה תשובה להזמנה: ','Invitation response: ')+who(userId));save();draw();
}
function cancelEvent(id){
 const e=state.events.find(x=>x.id===id);if(!e||!canCancelEvent(e)||!confirm(t('לבטל פעילות זו? הרשומה וההיסטוריה יישמרו.','Cancel this event? The record and history will be retained.')))return;
 const before=eventSnapshot(e);e.status='cancelled';e.cancelledAt=new Date().toISOString();e.cancelledBy=userId;
 eventRevision(e,'cancel',before);
 const recipients=new Set([e.createdBy,e.unit,0,...e.people,...e.invitations.map(i=>i.id)]);
 recipients.delete(userId);recipients.forEach(id=>notify(id,t('פעילות בוטלה: ','Event cancelled: ')+e.name));
 save();draw();
}
function renderEventActions(e){
 return '<div class="controls event-actions">'+(canEditEvent(e)?'<button data-edit-event="'+e.id+'">'+t('עריכת פרטי פעילות','Edit event details')+'</button>':'')+(canEditBuffer(e)?'<button data-edit-buffer="'+e.id+'">'+t('הגדרת זמן לפני ואחרי','Set time before and after')+'</button>':'')+(canCancelEvent(e)?'<button class="event-cancel" data-cancel-event="'+e.id+'">'+t('ביטול פעילות','Cancel event')+'</button>':'')+'</div>'+(manager()&&eventVisible(e)&&!canEditEvent(e)&&!canCancelEvent(e)?'<p class="muted">'+(archivedEvent(e)||e.status==='confirmed'&&eventWindow(e).from<=localStamp()?t('הפעילות נעולה לאחר שהחלה או הועברה לארכיון.','The event is locked after starting or archival.'):t('עריכה וביטול זמינים ליוצר הפעילות או למנהל העליון.','Edit and cancellation are available to the creator or senior manager.'))+'</p>':'')+
 (e.changeHistory?.length&&manager()?'<details><summary>'+t('היסטוריית שינויים','Change history')+' ('+e.changeHistory.length+')</summary>'+e.changeHistory.map(h=>'<p class="muted">'+escape(dateTime(h.at))+' · '+escape(who(h.actor))+' · '+(h.action==='cancel'?t('ביטול פעילות','Event cancelled'):h.action==='buffer'?t('עדכון חלון זמינות','Availability window updated'):t('עדכון פרטי פעילות','Event details updated'))+'</p>').join('')+'</details>':'');
}
function editEventBuffer(id){
 const e=state.events.find(x=>x.id===id);if(!e||!canEditBuffer(e))return;
 const d=eventDialog('<h2>'+t('זמן לפני ואחרי פעילות','Time before and after event')+'</h2><p class="muted">'+t('שעות הפעילות המקוריות אינן משתנות. חלון הזמינות כולל את הזמן הנוסף.','Original event times stay unchanged. The availability window includes additional time.')+'</p><label>'+t('שעות לפני','Hours before')+'<input name="before" type="number" min="0" max="48" step="0.25" value="'+(e.beforeMinutes||0)/60+'" required></label><label>'+t('שעות אחרי','Hours after')+'<input name="after" type="number" min="0" max="48" step="0.25" value="'+(e.afterMinutes||0)/60+'" required></label><div class="event-buffer" id="bufferPreview" aria-live="polite"></div>');
 const f=d.querySelector('form'),err=d.querySelector('.formError'),preview=d.querySelector('#bufferPreview');
 const candidate=()=>({...e,beforeMinutes:Math.round(Number(f.elements.before.value)*60),afterMinutes:Math.round(Number(f.elements.after.value)*60)});
 function previewWindow(){const c=candidate(),w=eventWindow(c);preview.textContent=dateTime(w.from)+' – '+dateTime(w.to)}
 f.oninput=previewWindow;previewWindow();
 f.onsubmit=ev=>{ev.preventDefault();const c=candidate();if(!canEditBuffer(e)||!Number.isInteger(c.beforeMinutes)||!Number.isInteger(c.afterMinutes)||[c.beforeMinutes,c.afterMinutes].some(n=>n<0||n>2880||n%15)){err.textContent=t('יש להזין ערכים תקינים בקפיצות של רבע שעה.','Use valid quarter-hour increments.');return}
 if(e.status==='confirmed'&&eventWindow(c).from<=localStamp()){err.textContent=t('לא ניתן להרחיב חלון לזמן שכבר התחיל.','Cannot extend the window into a time already started.');return}
 if(e.people.some(id=>eventConflicts(id,c))){err.textContent=t('חלון הזמן מתנגש בהתחייבות מאושרת. יש לפתור את ההתנגשות לפני השמירה.','The window overlaps a confirmed commitment. Resolve the conflict before saving.');return}
 const before=eventSnapshot(e);e.beforeMinutes=c.beforeMinutes;e.afterMinutes=c.afterMinutes;eventRevision(e,'buffer',before);
 e.people.forEach(id=>notify(id,t('חלון הזמינות לפעילות עודכן','Event availability window updated')));notify(0,t('חלון הזמינות לפעילות עודכן','Event availability window updated'));save();d.close();draw()};
}
function editEventDetails(id){
 const e=state.events.find(x=>x.id===id);if(!e||!canEditEvent(e))return;
 const d=eventDialog('<h2>'+t('עריכת פרטי פעילות','Edit event details')+'</h2><label>'+t('שם הפעילות','Event name')+'<input name="name" maxlength="80" value="'+escape(e.name)+'" required></label><label>'+t('התחלה','Start')+'<input name="from" type="datetime-local" value="'+escape(e.from)+'" required></label><label>'+t('סיום','End')+'<input name="to" type="datetime-local" value="'+escape(e.to)+'" required></label><p class="muted">'+t('הקבוצה ומספר המשתתפים נשמרים בעריכה זו.','This edit preserves the group and participant count.')+'</p>');
 const f=d.querySelector('form'),err=d.querySelector('.formError');
 f.onsubmit=ev=>{ev.preventDefault();const v=Object.fromEntries(new FormData(f)),c={...e,name:v.name.trim(),from:v.from,to:v.to};
 if(!canEditEvent(e)||!c.name||!c.from||!c.to||c.from>=c.to||e.status==='confirmed'&&eventWindow(c).from<=localStamp()){err.textContent=t('בחרו שם וטווח עתידי תקין.','Choose a name and a valid future range.');return}
 if(e.agenda.some(a=>a.at<c.from||a.at>c.to)){err.textContent=t('פריט בסדר היום מחוץ לטווח החדש. יש לעדכן אותו תחילה.','An agenda item falls outside the new range. Edit it first.');return}
 if(e.people.some(id=>eventConflicts(id,c))){err.textContent=t('קיימת התנגשות עם התחייבות מאושרת.','A confirmed commitment conflicts with this change.');return}
 const before=eventSnapshot(e);Object.assign(e,{name:c.name,from:c.from,to:c.to});eventRevision(e,'details',before);
 notify(e.unit,t('פרטי הפעילות עודכנו','Event details updated'));e.people.forEach(id=>notify(id,t('פרטי הפעילות עודכנו','Event details updated')));save();d.close();draw()};
}
function archiveCivilianEvent(id){
 const e=state.events.find(x=>x.id===id);
 if(!e||me().r!=='chief'||e.status!=='confirmed'||e.to>localStamp()||archivedEvent(e))return;
 if(!confirm(t('לתעד את הפעילות כרשומה היסטורית? הרשומה המקורית תישמר.','Archive the event? The original record will be preserved.')))return;
 state.civilianArchive.push({eventId:id,recordedAt:new Date().toISOString(),recordedBy:userId,snapshot:JSON.parse(JSON.stringify(e)),corrections:[]});
 save();draw();
}
function correctCivilianArchive(id){
 const a=state.civilianArchive.find(x=>x.eventId===id);if(!a||me().r!=='chief')return;
 const d=eventDialog('<h2>'+t('הערת תיקון היסטורית','Historical correction note')+'</h2><p>'+t('הרשומה המקורית אינה משתנה. ההערה תתווסף ליומן.','The original record stays unchanged. The note is appended to the journal.')+'</p><label>'+t('הערה','Note')+'<textarea name="correction" required maxlength="500" rows="3"></textarea></label>');
 const f=d.querySelector('form');f.onsubmit=ev=>{ev.preventDefault();const note=f.elements.correction.value.trim();if(!note)return;a.corrections.push({note,at:new Date().toISOString(),actor:userId});save();d.close();draw()};
}
function renderCivilianArchive(){
 if(me().r!=='chief')return '';
 const rows=state.civilianArchive.slice().reverse();
 return header(t('יומן היסטורי אזרחי','Civilian history journal'),t('רשומות ארכיון לדוגמה · לא נתוני ביצוע מאומתים','Example archive records · not verified actual attendance'))+
 (rows.length?rows.map(a=>'<section class="panel"><div class="task"><h2>'+escape(a.snapshot.name)+'</h2><span class="status approved">'+t('בארכיון','Archived')+'</span></div><p>'+escape(dateTime(a.snapshot.from))+' – '+escape(dateTime(a.snapshot.to))+'</p><p>'+t('מועד תיעוד','Recorded at')+': '+escape(dateTime(a.recordedAt))+'</p><div>'+renderAgenda(a.snapshot)+'</div><h3>'+t('הערות תיקון','Correction notes')+'</h3>'+a.corrections.map(c=>'<div class="event-agenda-line"><small>'+escape(dateTime(c.at))+'</small><span>'+escape(c.note)+'</span></div>').join('')+'<button data-correction="'+a.eventId+'">+ '+t('הוסף הערת תיקון','Add correction note')+'</button></section>').join(''):'<section class="panel empty">'+t('אין רשומות בארכיון. אפשר לתעד פעילות אזרחית שהסתיימה ממסך הפעילויות.','No archive records. Archive a completed civilian event from the events page.')+'</section>')+'<p class="muted">'+t('שמירה מקומית בדפדפן בלבד. אין כאן יומן מאובטח או נתוני נוכחות בפועל.','Browser-local storage only. This is not a secured audit log or proof of attendance.')+'</p>';
}
function archiveAction(e){
 if(me().r!=='chief')return '';
 if(archivedEvent(e))return '<p class="muted">'+t('הרשומה הועברה לארכיון. תיקונים מתועדים בנפרד.','Archived record. Corrections are recorded separately.')+'</p><button data-go="archive">'+t('פתח יומן היסטורי','Open history journal')+'</button>';
 return e.status==='confirmed'&&e.to<=localStamp()?'<button data-archive-event="'+e.id+'">'+t('תיעוד בארכיון','Archive record')+'</button>':'';
}
function renderAgenda(e){
 const items=e.agenda.slice().sort((a,b)=>a.at.localeCompare(b.at));
 return '<div class="task"><h3>'+t('סדר יום משותף','Shared agenda')+'</h3>'+(canEditAgenda(e)?'<button data-agenda-add="'+e.id+'">+ '+t('הוספת פריט','Add item')+'</button>':'')+'</div>'+
 (items.length?items.map(a=>'<div class="event-agenda-line"><div><bdi dir="ltr">'+escape(a.at.slice(11,16))+'</bdi><small>'+escape(new Date(a.at).toLocaleDateString(locale))+'</small></div><span>'+escape(a.kind&&a.kind!=='other'?agendaKinds().find(x=>x[0]===a.kind)?.[1]||a.label:a.label)+'</span>'+(canEditAgenda(e)?'<div class="controls"><button data-agenda-edit="'+e.id+'" data-item="'+escape(a.id)+'">'+t('עריכה','Edit')+'</button><button data-agenda-delete="'+e.id+'" data-item="'+escape(a.id)+'">'+t('הסרה','Remove')+'</button></div>':'')+'</div>').join(''):'<p class="muted">'+t('סדר היום עדיין לא הוגדר. אפשר להוסיף אותו בהמשך.','No agenda yet. It can be added later.')+'</p>');
}
function editAgenda(id,itemId){
 const e=state.events.find(x=>x.id===id);if(!e||!canEditAgenda(e))return;
 const item=e.agenda.find(a=>a.id===itemId);
 const options=agendaKinds().map(([v,l])=>'<option value="'+v+'" '+((item?.kind||'welcome')===v?'selected':'')+'>'+l+'</option>').join('');
 const d=eventDialog('<h2>'+t('פריט בסדר היום האזרחי','Civilian agenda item')+'</h2><label>'+t('סוג','Type')+'<select name="kind">'+options+'</select></label><label id="customAgendaLabel">'+t('שם מותאם','Custom name')+'<input name="label" maxlength="80" value="'+escape(item?.label||'')+'"></label><label>'+t('תאריך ושעה','Date and time')+'<input name="at" type="datetime-local" min="'+escape(e.from)+'" max="'+escape(e.to)+'" value="'+escape(item?.at||e.from)+'" required></label>');
 const f=d.querySelector('form'),label=d.querySelector('#customAgendaLabel'),custom=f.elements.label;
 if(item&&!item.kind)f.elements.kind.value='other';
 function toggle(){label.hidden=f.elements.kind.value!=='other';custom.required=!label.hidden}
 f.elements.kind.onchange=toggle;toggle();
 f.onsubmit=ev=>{ev.preventDefault();const v=Object.fromEntries(new FormData(f)),kind=agendaKinds().find(x=>x[0]===v.kind);if(!kind||!v.at||v.at<e.from||v.at>e.to||v.kind==='other'&&!v.label.trim()){d.querySelector('.formError').textContent=t('בחרו שעה בטווח הפעילות ושם תקין.','Choose a time within the event and a valid label.');return}
 const next={id:item?.id||crypto.randomUUID(),kind:v.kind,label:v.kind==='other'?v.label.trim():kind[1],at:v.at,time:v.at.slice(11,16)};
 e.agendaHistory.push({action:item?'edit':'add',before:item?{...item}:null,after:{...next},at:new Date().toISOString(),actor:userId});
 e.agenda=item?e.agenda.map(a=>a.id===item.id?next:a):[...e.agenda,next];save();d.close();draw()};
}
function removeAgenda(id,itemId){
 const e=state.events.find(x=>x.id===id);if(!e||!canEditAgenda(e))return;const a=e.agenda.find(x=>x.id===itemId);if(!a||!confirm(t('להסיר את הפריט?','Remove this item?')))return;
 e.agendaHistory.push({action:'remove',before:{...a},after:null,at:new Date().toISOString(),actor:userId});e.agenda=e.agenda.filter(x=>x.id!==itemId);save();draw();
}
function eventAvailability(e){
 const available=state.people.filter(p=>p.r==='employee'&&p.u===e.unit&&!eventConflicts(p.id,e)).length;
 return {available,missing:Math.max(0,e.count-available)};
}
function eventAvailabilityAlert(e){
 if(e.status!=='draft'||!manager())return '';
 const a=eventAvailability(e);
 return a.missing?'<div class="event-warning" role="alert"><strong>'+t('חריגה: אין מספיק משתתפים זמינים','Alert: insufficient available participants')+'</strong><p>'+t('נדרשים','Required')+': '+e.count+' · '+t('זמינים','Available')+': '+a.available+' · '+t('חסרים','Missing')+': '+a.missing+'</p></div>':'';
}
function renderEvents(){
 const canCreate=manager();
 const events=state.events.filter(e=>eventVisible(e)&&e.status!=='cancelled');
 const cancelled=state.events.filter(e=>eventVisible(e)&&e.status==='cancelled');
 return header(t('פעילויות חד־פעמיות','One-off events'),t('דמו אזרחי · פעילות משותפת נפרדת מהשיבוצים השבועיים','Civilian demo · shared event separate from recurring roster'),canCreate?'<button class="primary" id="newEvent">+ '+t('פעילות חדשה','New event')+'</button>':'')+
 (events.length?events.map(e=>'<section class="panel"><div class="task"><h2>'+escape(e.name)+'</h2><span class="status '+(e.status==='confirmed'?'approved':'review')+'">'+(e.status==='confirmed'?t('אושר','Confirmed'):t('ממתין לבחירת משתתפים','Awaiting participants'))+'</span></div><p>'+unit(e.unit)+' · '+escape(dateTime(e.from))+' – '+escape(dateTime(e.to))+' · '+e.count+' '+t('משתתפים','participants')+'</p>'+eventAvailabilityAlert(e)+bufferDetails(e)+renderEventActions(e)+renderInvitations(e)+renderAgenda(e)+(e.people.length?'<p>'+t('משתתפים: ','Participants: ')+e.people.map(id=>escape(who(id))).join(' · ')+'</p>':'') +archiveAction(e)+(me().r==='manager'&&me().u===e.unit&&e.status==='draft'?'<button class="primary" data-pick-event="'+e.id+'">'+t('בחירת משתתפים','Select participants')+'</button>':'')+'</section>').join(''):'<div class="panel empty">'+t('אין פעילויות להצגה','No events yet')+'</div>')+
 (cancelled.length?'<details class="panel"><summary>'+t('פעילויות שבוטלו','Cancelled events')+' ('+cancelled.length+')</summary>'+cancelled.map(e=>'<div class="event-agenda-line"><b>'+escape(e.name)+'</b><span>'+t('בוטלה','Cancelled')+' · '+escape(dateTime(e.cancelledAt))+'</span></div>').join('')+'</details>':'');
}
function eventDialog(markup){
 const d=document.createElement('dialog');d.innerHTML='<form>'+markup+'<p class="formError" role="alert"></p><footer><button type="button">'+t('ביטול','Cancel')+'</button><button class="primary">'+t('שמירה','Save')+'</button></footer></form>';document.body.append(d);
 d.querySelector('button[type=button]').onclick=()=>d.close();d.onclose=()=>d.remove();d.showModal();return d;
}
function openEvent(){
 if(!manager())return;
 const d=eventDialog('<h2>'+t('פעילות אזרחית לדוגמה','Civilian example event')+'</h2><p class="muted">'+t('נתונים פיקטיביים בלבד, לדוגמה סדנה קהילתית.','Fictional data only, e.g. a community workshop.')+'</p><label>'+t('שם הפעילות','Event name')+'<input name="name" required maxlength="80" value="'+t('סדנה קהילתית','Community workshop')+'"></label><label>'+t('קבוצה','Group')+'<select name="unit">'+[1,2].filter(u=>me().r==='chief'||u===me().u).map(u=>'<option value="'+u+'">'+unit(u)+'</option>').join('')+'</select></label><label>'+t('התחלה','Start')+'<input name="from" type="datetime-local" required></label><label>'+t('סיום','End')+'<input name="to" type="datetime-local" required></label><label>'+t('מספר משתתפים','Participant count')+'<input name="count" type="number" min="1" max="12" value="3" required></label>'+(me().r==='manager'?'<fieldset><legend>'+t('הזמנת מנהלים נוספים','Invite other managers')+'</legend><div class="event-picks">'+state.people.filter(p=>p.r!=='employee'&&p.id!==userId).map(p=>'<label class="pick-option"><input type="checkbox" name="invite" value="'+p.id+'"><span>'+escape(name(p))+'</span></label>').join('')+'</div></fieldset>':''));
 const f=d.querySelector('form'),err=d.querySelector('.formError');
 f.onsubmit=ev=>{ev.preventDefault();const v=Object.fromEntries(new FormData(f));const valid=Boolean(v.from&&v.to&&v.from<v.to&&v.name.trim()&&Number.isInteger(+v.count)&&+v.count>=1&&+v.count<=12&&[1,2].includes(+v.unit)&&(me().r==='chief'||me().u===+v.unit));
 if(!valid){err.textContent=t('יש להזין שם וטווח תאריכים תקין.','Enter a name and a valid date range.');return}
 const invitations=new FormData(f).getAll('invite').map(Number).filter(id=>id!==userId&&person(id)&&person(id).r!=='employee').map(id=>({id,status:'pending'}));state.events.push({id:Date.now(),name:v.name.trim(),unit:+v.unit,from:v.from,to:v.to,count:+v.count,agenda:[],agendaHistory:[],changeHistory:[],beforeMinutes:0,afterMinutes:0,people:[],createdBy:userId,invitations,status:'draft'});invitations.forEach(i=>notify(i.id,t('הזמנה לפעילות: ','Event invitation: ')+v.name.trim()));notify(+v.unit,t('פעילות אזרחית לדוגמה ממתינה לבחירה','Civilian demo event awaits selection'));save();d.close();draw()};
}
function pickEvent(id){
 const e=state.events.find(x=>x.id===id);if(!e||me().r!=='manager'||me().u!==e.unit||e.status!=='draft')return;
 const people=state.people.filter(p=>p.r==='employee'&&p.u===e.unit);
 const d=eventDialog('<h2>'+t('בחירת משתתפים ידנית','Manual participant selection')+'</h2><div class="task"><span>'+t('מספר נדרש','Required count')+'</span><strong id="pickCount" aria-live="polite" dir="ltr">0 / '+e.count+'</strong></div><div class="pick-progress"><i id="pickProgress"></i></div>'+eventAvailabilityAlert(e)+'<div class="event-picks">'+people.map(p=>'<label class="pick-option"><input type="checkbox" name="participant" value="'+p.id+'" '+(eventConflicts(p.id,e)?'disabled data-conflict="true"':'')+'><span>'+escape(name(p))+(eventConflicts(p.id,e)?'<small>'+t('חופף להיעדרות או פעילות אחרת','Absence or event overlap')+'</small>':'')+'</span></label>').join('')+'</div>');
 const f=d.querySelector('form'),boxes=[...f.querySelectorAll('[name="participant"]')],submit=f.querySelector('button.primary');
 function updatePick(){const n=boxes.filter(b=>b.checked).length;d.querySelector('#pickCount').textContent=n+' / '+e.count;d.querySelector('#pickProgress').style.width=(100*n/e.count)+'%';boxes.forEach(b=>{b.disabled=b.dataset.conflict==='true'||(!b.checked&&n>=e.count);b.closest('label').classList.toggle('selected',b.checked);b.closest('label').classList.toggle('unavailable',b.disabled)});submit.disabled=n!==e.count;}
 boxes.forEach(b=>b.addEventListener('change',updatePick));updatePick();
 f.onsubmit=ev=>{ev.preventDefault();const ids=[...new FormData(f).getAll('participant')].map(Number);if(ids.length!==e.count||new Set(ids).size!==ids.length||ids.some(id=>!people.some(p=>p.id===id)||eventConflicts(id,e))){d.querySelector('.formError').textContent=t('יש לבחור בדיוק את מספר המשתתפים הנדרש וללא חפיפות.','Select exactly the required number without conflicts.');return}
 e.people=ids;e.status='confirmed';ids.forEach(id=>notify(id,t('נוספה פעילות אזרחית לדוגמה','Civilian demo event added')));notify(0,t('משתתפי פעילות הדמו אושרו','Demo event participants confirmed'));save();d.close();draw()};
}
function renderInbox(){const items=state.notifications.filter(n=>n.to===userId);return header(t('התראות','Notifications'),t('עדכונים על הבקשות שלך','Updates about your requests'),'<button id="read">'+t('סמן הכל כנקרא','Mark all read')+'</button>')+(items.length?items.map(n=>'<section class="panel '+(!n.read?'unread':'')+'">'+escape(n.message)+'<small class="muted">'+escape(dateTime(n.at))+'</small></section>').join(''):'<section class="panel empty">'+t('אין התראות','No notifications')+'</section>')}
const tabs=()=>[...(manager()?[['home',t('תמונת מצב','Overview'),'◫']]:[]),['calendar',t('לוח זמנים','Calendar'),'▦'],...(manager()?[['people',t('כוח אדם','Personnel'),'♙'],['workload',t('חלוקת עומסים','Workload'),'▥'],['tasks',t('משימות','Tasks'),'☷'],['weekLibrary',t('תבניות שבוע','Weekly templates'),'▤']]:[]),['events',t('פעילויות חד־פעמיות','One-off events'),'◇'],...(me().r==='chief'?[['archive',t('יומן היסטורי אזרחי','Civilian history'),'◷']]:[]),['requests',t('בקשות ואישורים','Requests'),'✓'],['inbox',t('התראות','Notifications'),'◉']];
function switchTo(id){userId=Number(id);filter=me().r==='manager'?me().u:0;page=manager()?'home':'calendar';personal=me().r==='employee';templates=false;calendarMode='week';requestFilter='all';search='';drawer=false;draw()}
function draw(){
 if(page!=='calendar'||calendarMode==='week')refreshKnownPlans();
 applyTheme();
 const old=document.querySelector('.scroll'), y=old?.scrollTop??0,x=old?.scrollLeft??0;
 const pending=state.requests.filter(r=>canReviewRequest(r)||canApproveRequest(r)||(r.owner===userId&&active(r))).length;
 const unread=state.notifications.filter(n=>n.to===userId&&!n.read).length;
 $('planner').innerHTML='<header><button id="menuToggle" class="menu-toggle" aria-label="'+t('תפריט','Menu')+'" aria-expanded="'+drawer+'">☰</button><strong>'+t('מערכת ניהול כוח אדם','Smart Workforce')+'</strong><div class="controls"><label for="role">'+t('התחברות להדגמה','Demo sign-in')+'</label><select id="role">'+state.people.map(p=>'<option value="'+p.id+'" '+(p.id===userId?'selected':'')+'>'+escape(name(p))+'</option>').join('')+'</select><button id="themeToggle" aria-label="'+t('שינוי ערכת נושא','Switch theme')+'" title="'+t('שינוי ערכת נושא','Switch theme')+'">'+(document.documentElement.dataset.theme==='light'?'☾':'☀')+'</button><a href="?lang='+(en?'he':'en')+'">'+t('English','עברית')+'</a></div></header><div class="shell '+(drawer?'drawer-open':'')+'"><button id="drawerBackdrop" class="drawer-backdrop" aria-label="'+t('סגירת תפריט','Close menu')+'"></button><aside><div class="profile"><b>'+escape(who(userId))+'</b><small>'+t('חשבון פיקטיבי','Fictional account')+'</small></div><nav>'+tabs().map(([id,label,icon])=>'<button data-page="'+id+'" aria-current="'+(page===id)+'"><span>'+icon+'</span>'+label+(id==='requests'&&pending?' <em>'+pending+'</em>':id==='inbox'&&unread?' <em>'+unread+'</em>':'')+'</button>').join('')+'</nav><p class="muted">'+t('דמו מקומי · לא לשימוש מבצעי · אין להזין מידע אמיתי','Local demo · not for operational use · no real data')+'</p><small class="version">UI 0.9.2 · demo</small></aside><main><div class="metrics"><div><small>'+t('אנשים בארגון','People in organization')+'</small><b>'+(manager()?(me().r==='chief'?24:12):12)+'</b></div><div><small>'+t('משימות בתצוגה','Visible tasks')+'</small><b>'+tasksForWeek(week).filter(taskVisible).length+'</b></div><div><small>'+t('בקשות פעילות','Active requests')+'</small><b>'+pending+'</b></div></div>'+({home:renderHome,calendar:renderCalendar,people:renderPeople,workload:renderWorkload,tasks:renderTasks,weekLibrary:renderWeekLibrary,events:renderEvents,archive:renderCivilianArchive,requests:renderRequests,inbox:renderInbox}[page]||renderCalendar)()+'</main></div>';
 $('role').onchange=e=>switchTo(e.target.value);
 $('themeToggle').onclick=()=>{state.preferences[userId]=document.documentElement.dataset.theme==='light'?'dark':'light';save();draw()};
 $('menuToggle').onclick=()=>{drawer=!drawer;draw()};
 $('drawerBackdrop').onclick=()=>{drawer=false;draw()};
 document.querySelectorAll('[data-page],[data-go]').forEach(b=>b.onclick=()=>{page=b.dataset.page||b.dataset.go;drawer=false;draw()});
 document.querySelectorAll('[data-open-unit]').forEach(b=>b.onclick=()=>{filter=Number(b.dataset.openUnit);page='people';draw()});
 document.querySelectorAll('[data-rfilter]').forEach(b=>b.onclick=()=>{requestFilter=b.dataset.rfilter;draw()});
 if($('searchForm'))$('searchForm').onsubmit=e=>{e.preventDefault();search=$('searchRequests').value.trim();draw()};
 document.querySelectorAll('[data-unit]').forEach(b=>b.onclick=()=>{filter=Number(b.dataset.unit);draw()});
 document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{personal=b.dataset.view==='personal';draw()});
 document.querySelectorAll('[data-person]').forEach(b=>b.onclick=()=>switchTo(b.dataset.person));
 if($('prev')){$('prev').onclick=()=>{week=plus(week,-7);draw()};$('next').onclick=()=>{week=plus(week,7);draw()};$('today').onclick=()=>{week=current;draw()}}
 document.querySelectorAll('[data-calendar-mode]').forEach(b=>b.onclick=()=>{const v=b.dataset.calendarMode;if(v==='month'&&calendarMode!=='month')calendarMonth=calendarMonthOf(week);calendarMode=v;rangeError='';draw()});
 document.querySelectorAll('[data-calendar-day]').forEach(b=>b.onclick=()=>{week=calendarWeekOf(weekDate(b.dataset.calendarDay));calendarMode='week';draw()});
 if($('monthPrev')){$('monthPrev').onclick=()=>{calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()-1,1,12);draw()};$('monthNext').onclick=()=>{calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+1,1,12);draw()};$('monthNow').onclick=()=>{calendarMonth=calendarMonthOf(new Date());draw()}}
 if($('calendarRangeForm'))$('calendarRangeForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget,a=f.elements.from.value,b=f.elements.to.value;if(!calendarRangeDates(a,b).length){rangeError=t('יש לבחור טווח תקין של עד 366 ימים.','Choose a valid range of up to 366 days.');draw();return}rangeFrom=a;rangeTo=b;rangeError='';draw()};
 if($('calendarAllPeriod'))$('calendarAllPeriod').onclick=()=>{const [a,b]=calendarPeriod();if(!calendarRangeDates(a,b).length){rangeError=t('התקופה ארוכה מ־366 ימים. בחרו חלק ממנה.','The configured period exceeds 366 days. Select a portion.');draw();return}rangeFrom=a;rangeTo=b;rangeError='';draw()};
 if($('toggleTemplates'))$('toggleTemplates').onclick=()=>{templates=!templates;draw()};
 if($('toggleAgenda'))$('toggleAgenda').onclick=()=>{agenda=!agenda;draw()};
 if($('new'))$('new').onclick=openEditor;
 if($('newWeekTemplate'))$('newWeekTemplate').onclick=()=>editWeekTemplate();
 document.querySelectorAll('[data-edit-week-template]').forEach(b=>b.onclick=()=>editWeekTemplate(b.dataset.editWeekTemplate));
 document.querySelectorAll('[data-apply-week-template]').forEach(b=>b.onclick=()=>applyWeekTemplate(b.dataset.applyWeekTemplate));
 document.querySelectorAll('[data-open-template-week]').forEach(b=>b.onclick=()=>{if(!manager())return;week=weekDate(b.dataset.openTemplateWeek);page='tasks';draw()});
 if($('newEvent'))$('newEvent').onclick=openEvent;
 document.querySelectorAll('[data-rsvp]').forEach(b=>b.onclick=()=>answerInvitation(Number(b.dataset.rsvp),b.dataset.answer));
 document.querySelectorAll('[data-cancel-event]').forEach(b=>b.onclick=()=>cancelEvent(Number(b.dataset.cancelEvent)));
 document.querySelectorAll('[data-edit-event]').forEach(b=>b.onclick=()=>editEventDetails(Number(b.dataset.editEvent)));
 document.querySelectorAll('[data-edit-buffer]').forEach(b=>b.onclick=()=>editEventBuffer(Number(b.dataset.editBuffer)));
 document.querySelectorAll('[data-archive-event]').forEach(b=>b.onclick=()=>archiveCivilianEvent(Number(b.dataset.archiveEvent)));
 document.querySelectorAll('[data-correction]').forEach(b=>b.onclick=()=>correctCivilianArchive(Number(b.dataset.correction)));
 document.querySelectorAll('[data-agenda-add]').forEach(b=>b.onclick=()=>editAgenda(Number(b.dataset.agendaAdd)));
 document.querySelectorAll('[data-agenda-edit]').forEach(b=>b.onclick=()=>editAgenda(Number(b.dataset.agendaEdit),b.dataset.item));
 document.querySelectorAll('[data-agenda-delete]').forEach(b=>b.onclick=()=>removeAgenda(Number(b.dataset.agendaDelete),b.dataset.item));
 document.querySelectorAll('[data-pick-event]').forEach(b=>b.onclick=()=>pickEvent(Number(b.dataset.pickEvent)));
 if($('request'))$('request').onclick=()=>openRequest();
 if($('read'))$('read').onclick=()=>{state.notifications.filter(n=>n.to===userId).forEach(n=>n.read=true);save();draw()};
 document.querySelectorAll('[data-delete-task]').forEach(b=>b.onclick=()=>{const task=state.tasks.find(x=>x.id===Number(b.dataset.deleteTask));if(task&&manager()&&(me().r==='chief'||me().u===task.unit)&&confirm(t('להסיר משימה?','Remove task?'))){state.tasks=state.tasks.filter(x=>x!==task);save();draw()}});
 document.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>act(Number(b.dataset.r),b.dataset.action));
 const sc=document.querySelector('.scroll');if(sc){sc.scrollTop=y;sc.scrollLeft=x}
}
function openRequest(original){
 const dialog=document.createElement('dialog');
 dialog.innerHTML='<form><h2>'+t('בקשת היעדרות','Time-off request')+'</h2><label>'+t('יציאה','Departure')+'<input name="from" type="datetime-local" required></label><label>'+t('חזרה','Return')+'<input name="to" type="datetime-local" required></label><label>'+t('סיבה פיקטיבית בלבד','Fictional reason only')+'<textarea name="reason" required maxlength="300" rows="3"></textarea></label><p class="formError" role="alert"></p><footer><button type="button">'+t('סגור','Close')+'</button><button class="primary">'+t('שלח בקשה','Submit request')+'</button></footer></form>';
 document.body.append(dialog);const form=dialog.querySelector('form');
 if(original){form.elements.from.value=original.from;form.elements.to.value=original.to;form.elements.reason.value=original.reason}
 dialog.querySelector('button[type=button]').onclick=()=>dialog.close();
 dialog.onclose=()=>dialog.remove();
 form.onsubmit=e=>{e.preventDefault();const from=form.elements.from.value,to=form.elements.to.value,reason=form.elements.reason.value.trim(),err=dialog.querySelector('.formError');if(!reason||from>=to){err.textContent=t('יש להזין טווח תקין וסיבה','Enter a valid range and reason');return}
 if(state.requests.some(r=>r.owner===userId&&active(r)&&r.id!==original?.id&&overlaps(r,{from,to}))){err.textContent=t('קיימת בקשה חופפת','An active request overlaps');return}
 if(me().r==='chief'){err.textContent=t('מסלול אישור למפקד העליון טרם הוגדר','Root-manager approval route is not configured');return}
 const r={id:Date.now(),owner:userId,from,to,reason,status:me().r==='employee'?'review':'final',replaces:original?.id||null,history:[]};note(r,t('הוגשה בקשה','Request submitted'));state.requests.push(r);notify(me().r==='employee'?me().u:0,t('בקשה חדשה מאת ','New request from ')+who(userId));save();dialog.close();page='requests';draw()};
 dialog.showModal();
}
function act(id,action){
 const r=state.requests.find(x=>x.id===id);if(!r||!canSee(r))return;
 const owner=r.owner===userId,reviewer=canReviewRequest(r),final=canApproveRequest(r);
 if(action==='change'&&owner&&r.status==='approved'){openRequest(r);return}
 if(['essential','flexible'].includes(action)&&reviewer){const why=prompt(t('נימוק ההמלצה','Recommendation rationale'));if(!why?.trim())return;r.recommendation=action;r.status='final';note(r,status('final')+' · '+why);notify(0,t('בקשה ממתינה לאישור סופי','Request awaiting final approval'))}
 else if(action==='approved'&&final){if(state.events.some(e=>e.status==='confirmed'&&e.people.includes(r.owner)&&overlaps(eventWindow(e),r))){alert(t('הבקשה חופפת לפעילות דמו מאושרת. יש לטפל בהתנגשות לפני אישור.','Request overlaps a confirmed demo event. Resolve the conflict before approval.'));return}const old=state.requests.find(x=>x.id===r.replaces);if(state.requests.some(x=>x.owner===r.owner&&x.id!==r.id&&x.id!==old?.id&&x.status==='approved'&&overlaps(r,x))){alert(t('קיימת היעדרות מאושרת חופפת','Approved absence overlaps'));return}r.status='approved';note(r,status('approved'));if(old?.status==='approved'){old.status='superseded';note(old,status('superseded'))}}
 else if(action==='rejected'&&(reviewer||final)){const why=prompt(t('נימוק דחייה','Rejection reason'));if(!why?.trim())return;r.status='rejected';note(r,status('rejected')+' · '+why)}
 else if(action==='cancelled'&&owner&&active(r)){if(!confirm(t('לבטל את הבקשה?','Cancel the request?')))return;r.status='cancelled';note(r,status('cancelled'));notify(person(r.owner)?.u,t('בקשה בוטלה','Request cancelled'));notify(0,t('בקשה בוטלה','Request cancelled'))}
 else return;
 notify(r.owner,status(r.status));save();draw();
}
function openEditor(){
 $('taskForm').reset();$('editor').querySelector('h2').textContent=t('משימה שבועית','Weekly task');
 $('nameLabel').htmlFor='taskName';$('nameLabel').textContent=t('שם משימת דמו','Demo task name');
 const old=$('taskUnit');if(old)old.parentElement.remove();
 const label=document.createElement('label');label.textContent=t('מחלקה','Platoon');label.innerHTML+='<select id="taskUnit">'+[1,2].filter(u=>me().r==='chief'||me().u===u).map(u=>'<option value="'+u+'">'+unit(u)+'</option>').join('')+'</select>';$('taskName').after(label);
 $('editor').querySelector('legend').textContent=t('ימים','Days');$('days').innerHTML=Array.from({length:7},(_,i)=>'<label><input type="checkbox" value="'+i+'" checked>'+dayName(i)+'</label>').join('');
 $('fullLabel').textContent=t('כל היממה','All day');$('hours').hidden=false;$('fullDay').onchange=()=>$('hours').hidden=$('fullDay').checked;$('fromLabel').textContent=t('התחלה','Start');$('untilLabel').textContent=t('סיום','End');$('error').textContent='';$('cancel').textContent=t('ביטול','Cancel');$('save').textContent=t('הוספה','Add');$('editor').showModal();
}
$('cancel').onclick=()=>$('editor').close();
$('taskForm').onsubmit=e=>{e.preventDefault();const days=Array.from(document.querySelectorAll('#days input:checked'),x=>Number(x.value)),n=$('taskName').value.trim(),all=$('fullDay').checked,start=$('start').value,end=$('end').value,u=Number($('taskUnit').value);if(!manager()||(me().r!=='chief'&&me().u!==u)||!n||!days.length||(!all&&start>=end)){$('error').textContent=t('יש למלא פרטים תקינים','Enter valid details');return}state.tasks.push({id:Date.now(),unit:u,days,name:n,all,start,end,week:key(week)});save();$('editor').close();draw()};
save();draw();
