import { lastResortHours, usualOffHours, usualStretchHours } from './duty-settings.mjs'
import { escapeHtml as escape } from './workspace-layout.mjs'
import { parseDateInput } from './date-time-input.mjs'
import { pageSize, searchFrom } from './people-lists.mjs'
import { workspacePicker } from './workspace-inputs.mjs'
import { clockStamp, dateSpan, teamTone, timeSpan } from './workspace-ui.mjs'

const millisPerDay=86400000
const dateKey=day=>day.toISOString().slice(0,10)
const plus=(day,offset)=>new Date(+day+offset*millisPerDay)
const sunday=day=>plus(day,-day.getUTCDay())
const asDate=value=>{const iso=parseDateInput(value);return iso?new Date(iso+'T12:00:00Z'):null}
const localDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'})
const today=()=>asDate(localDate.format(new Date()))
const labels=new Intl.DateTimeFormat('he-IL',{dateStyle:'medium',timeZone:'UTC'})
const changeTime=new Intl.DateTimeFormat('he-IL',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jerusalem'})
const changeLabels={task:'שינוי במשימה',staffing:'שיבוץ ידני',correction:'תיקון ידני',leave:'שינוי בהיעדרות',
  ceiling:'תקרת שעות בשיבוץ אוטומטי',roster:'שינוי בצוות',team:'ארכיון צוות',rules:'התאמה לכללי השיבוץ',replan:'תכנון מחדש',refusal:'חריגה שלא אושרה',event:'שינוי בפעילות',
  removal:'הסרה מהארגון',owner:'שינוי במנהלים הראשיים'}
const weekday=new Intl.DateTimeFormat('he-IL',{weekday:'long',timeZone:'UTC'})
const weekdayLetter=new Intl.DateTimeFormat('he-IL',{weekday:'narrow',timeZone:'UTC'})
const monthShort=new Intl.DateTimeFormat('he-IL',{month:'short',timeZone:'UTC'})
const monthTitle=new Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric',timeZone:'UTC'})
const awayDay=new Intl.DateTimeFormat('he-IL',{weekday:'short',day:'numeric',month:'numeric',timeZone:'UTC'})
const dayTitle=new Intl.DateTimeFormat('he-IL',{dateStyle:'full',timeZone:'UTC'})
const monthCellLimit=5
// When night starts and ends. Planning, the workload report and the text beside its night hours all use this.
const nightStart=23,nightEnd=6
export const nightStartClock=String(nightStart).padStart(2,'0')+':00',nightEndClock=String(nightEnd).padStart(2,'0')+':00'
export const nightHours=nightStartClock+'–'+nightEndClock

export function calendarPeriod(params) {
  const mode=['day','month','range'].includes(params?.get('mode'))?params.get('mode'):'week'
  const current=today(),monthValue=params?.get('month')
  const monthAnchor=mode==='month'&&/^\d{4}-\d{2}$/.test(monthValue||'')?asDate(monthValue+'-01'):null
  const anchor=monthAnchor||asDate(params?.get('date')||params?.get('week'))||current
  const first=sunday(anchor)
  if(mode==='day')return {mode,start:anchor,end:anchor,previous:plus(anchor,-1),next:plus(anchor,1),current}
  if(mode==='month'){
    const start=new Date(anchor),end=new Date(anchor),previous=new Date(anchor),next=new Date(anchor)
    start.setUTCDate(1);end.setUTCMonth(anchor.getUTCMonth()+1,0)
    previous.setUTCMonth(anchor.getUTCMonth()-1,1);next.setUTCMonth(anchor.getUTCMonth()+1,1)
    return {mode,start,end,previous,next,current}
  }
  if(mode==='range'){
    const from=asDate(params?.get('from')),to=asDate(params?.get('to'))
    if(from&&to&&to>=from&&to<=plus(from,365))return {mode,start:from,end:to,current}
    return {mode,start:first,end:plus(first,6),current,invalid:Boolean(params?.has('from')||params?.has('to'))}
  }
  return {mode,start:first,end:plus(first,6),previous:plus(first,-7),next:plus(first,7),current}
}

export function taskWindowOnDay(task,date) {
  if(date<task.start_date||date>task.end_date)return null
  if(!task.start_at)return [task.start_time,task.end_time]
  const start=task.start_at.slice(0,10)===date?task.start_at.slice(11):'00:00'
  const end=task.end_at.slice(0,10)===date?task.end_at.slice(11):'24:00'
  return start<end?[start,end]:null
}

export function taskMinutesInPeriod(task,start,end) {
  const from=task.start_date>start?task.start_date:start,to=task.end_date<end?task.end_date:end
  if(from>to)return 0
  if(task.start_at){
    const begins=Math.max(Date.parse(task.start_at+'Z'),Date.parse(start+'T00:00Z'))
    const finishes=Math.min(Date.parse(task.end_at+'Z'),Date.parse(end+'T24:00Z'))
    return Math.max(0,finishes-begins)/60000
  }
  const minute=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
  return (minute(task.end_time)-minute(task.start_time))*((Date.parse(to)-Date.parse(from))/millisPerDay+1)
}

const shiftKey=(task,start,stop)=>`${task}:${start}:${stop}`
export const shiftClock=(value,date)=>new Date(value).toISOString().slice(0,10)===date?new Date(value).toISOString().slice(11,16):'24:00'

// Opens the shift window on top of the calendar view described by params.
export const shiftLink=(shift,params)=>escape('/calendar?'+new URLSearchParams({...params,staff:shift.task.id,starts:shift.start,stops:shift.stop}))+'#shift-editor'

export function staffingPool(people){
  const employeeTeams=new Set(people.filter(person=>person.role==='employee').map(person=>person.team_id))
  return people.filter(person=>person.role==='employee'||person.role==='manager'&&!employeeTeams.has(person.team_id))
}

export function nightMs(from,until){
  let total=0
  for(let cursor=from;cursor<until;){
    const dayStart=Math.floor(cursor/millisPerDay)*millisPerDay,dayEnd=dayStart+millisPerDay
    total+=Math.max(0,Math.min(until,dayStart+nightEnd*3600000)-cursor)+Math.max(0,Math.min(until,dayEnd)-Math.max(cursor,dayStart+nightStart*3600000))
    cursor=Math.min(until,dayEnd)
  }
  return total
}

// What a person has done so far, in minutes. "hard" and "night" leave out standby that allows sleep,
// "tasks" counts each task on its own, and "turns" only the tasks of a rotation.
const noLoad=()=>({minutes:0,hard:0,night:0,sleepNight:0,turns:new Map(),tasks:new Map()})
export function addLoad(load,{minutes,hard,night,sleepNight,turn,task},sign=1){
  load.minutes+=sign*minutes
  load.hard+=sign*hard
  load.night+=sign*night
  load.sleepNight+=sign*sleepNight
  if(turn!==undefined)load.turns.set(turn,(load.turns.get(turn)||0)+sign*minutes)
  if(task!==undefined)load.tasks.set(task,(load.tasks.get(task)||0)+sign*minutes)
}

// Someone who joined later starts from the average load the team had at that moment, not from zero.
// Work done before joining is replaced by that average, so it is not counted twice.
function startingLoads(candidates,normalPool,worked){
  const sum=(candidate,until)=>{
    const load={...candidate.load,turns:new Map(candidate.load.turns),tasks:new Map(candidate.load.tasks)}
    for(const item of worked.get(candidate.person.id)||[])if(item.start>=candidate.joined&&item.start<until)addLoad(load,item)
    return load
  }
  for(const team of candidates.values())for(const candidate of [...team].sort((a,b)=>a.joined<b.joined?-1:a.joined>b.joined?1:0)){
    const peers=team.filter(peer=>normalPool.has(peer.person.id)&&peer.joined<candidate.joined).map(peer=>sum(peer,candidate.joined))
    if(!peers.length)continue
    const averages=key=>new Map([...new Set(peers.flatMap(load=>[...load[key].keys()]))].map(id=>[id,average(load=>load[key].get(id)||0)]))
    const average=read=>peers.reduce((total,load)=>total+read(load),0)/peers.length
    candidate.load={minutes:average(load=>load.minutes),hard:average(load=>load.hard),night:average(load=>load.night),sleepNight:average(load=>load.sleepNight),
      turns:averages('turns'),tasks:averages('tasks')}
  }
}

// The longest automatic shift of a task that has no ceiling of its own.
export const defaultCeilingMinutes=240

// Standby tasks that take their people straight from another task: task id to the id of the task before it.
export function rotationLinks(tasks){
  const byId=new Map(tasks.filter(task=>task.headcount&&!task.all_present).map(task=>[task.id,task]))
  return new Map([...byId.values()].filter(task=>byId.get(task.follows_task_id)?.team_id===task.team_id)
    .map(task=>[task.id,task.follows_task_id]))
}

// What one person is booked for, in order of time, so that long schedules stay quick to search.
export class Diary {
  #items=[]
  #longest=0
  // The place of the first item that starts at this moment or later.
  #from(start){
    let low=0,high=this.#items.length
    while(low<high){
      const middle=(low+high)>>1
      if(this.#items[middle].start<start)low=middle+1
      else high=middle
    }
    return low
  }
  add(item){
    let place=this.#from(item.start)
    for(;this.#items[place]?.start===item.start;place++)if(this.#items[place]===item)return
    this.#items.splice(place,0,item)
    this.#longest=Math.max(this.#longest,item.stop-item.start)
  }
  delete(item){
    for(let place=this.#from(item.start);this.#items[place]?.start===item.start;place++)
      if(this.#items[place]===item)return void this.#items.splice(place,1)
  }
  // Whether something else is booked at the same time.
  busy(shift){
    let place=this.#from(shift.start)
    if(this.#items[place]?.start<shift.stop)return true
    while(--place>=0&&this.#items[place].start>shift.start-this.#longest)if(this.#items[place].stop>shift.start)return true
    return false
  }
  // Everything close enough to matter for the rest before and after this shift.
  near(shift,margin=8*3600000){
    const found=[]
    for(let place=this.#from(shift.start-margin-this.#longest);this.#items[place]?.start<=shift.stop+margin;place++)
      if(this.#items[place].stop>=shift.start-margin)found.push(this.#items[place])
    return found
  }
  // What comes before and after this shift without a break of at least "off".
  joined(shift,off){
    const before=[],after=[],place=this.#from(shift.start)
    let {start,stop}=shift
    for(let i=place;i<this.#items.length;i++){
      const item=this.#items[i]
      if(item===shift||item.start<shift.stop)continue
      if(item.start-stop>=off)break
      stop=Math.max(stop,item.stop)
      after.push(item)
    }
    for(let i=place-1;i>=0;i--){
      const item=this.#items[i]
      if(item===shift||item.stop>shift.start)continue
      if(start-item.stop>=off)break
      start=Math.min(start,item.start)
      before.push(item)
    }
    return {length:stop-start,before,after}
  }
  [Symbol.iterator](){return this.#items.values()}
}

const restMs=8*3600000
// The longest stretch of active work without rest, in one task or across tasks that follow each other.
const activeMinutes=480
// A night's sleep. Standby that allows sleep is planned in stretches of at least this length when the ceiling allows it.
const sleepMinutes=360
// A rotation with standby that allows sleep: at most this long on duty in one stretch, standby included, and then
// at least this long fully off. The planner aims for more time off when there are enough people.
export const defaultStretchMinutes=usualStretchHours*60,defaultOffMinutes=usualOffHours*60,longestStretchMinutes=lastResortHours*60
const standbyLabel=task=>task.standby?`<small class="standby-label">${task.sleep?'כוננות עם שינה':'כוננות'}</small>`:''
export const allowsSleep=task=>Boolean(task?.standby&&task.sleep)

// The rest rules for a set of tasks. A person is in one place at a time and gets 8 hours of rest between active shifts.
// Standby that allows sleep is not active work. Standby that does not is active work, but it may start straight after
// the task it follows, up to 8 active hours in a row. Where a rotation has standby that allows sleep, the whole
// stretch on duty is limited too. A break shorter than the time off does not end a stretch.
export function restRules(tasks){
  const links=rotationLinks(tasks),byId=new Map(tasks.map(task=>[task.id,task]))
  const sleeping=new Set(tasks.filter(allowsSleep).map(task=>task.id))
  const resting=item=>item.task!==undefined&&sleeping.has(item.task.id)
  const follows=(a,b)=>a.stop===b.start&&b.task!==undefined&&links.has(b.task.id)&&links.get(b.task.id)===a.task?.id
  const overlaps=(a,b)=>a.start<b.stop&&b.start<a.stop
  const conflicts=(a,b)=>overlaps(a,b)||!resting(a)&&!resting(b)&&a.start<b.stop+restMs&&b.start<a.stop+restMs&&!follows(a,b)&&!follows(b,a)
  // Whether a shift can join what a person already has. Only the nearest active items count,
  // so someone who works through a rotation is not blocked by its first shift.
  const limits=stretchLimits(tasks)
  // The unbroken stretch on duty that this shift would be part of.
  const stretch=(diary,shift,off=limits.off)=>diary.joined(shift,off)
  // "longest" is the limit for one stretch. The last resort before an open place allows more.
  const clashes=(diary,shift,longest=limits?.longest,off=limits?.off)=>restClash(diary,shift)||Boolean(limits)&&stretch(diary,shift,off).length>longest
  function restClash(diary,shift) {
    if(diary.busy(shift))return true
    if(resting(shift))return false
    const active=[]
    for(const item of diary.near(shift,restMs)){
      if(!resting(item))active.push(item)
    }
    if(!active.length)return false
    let length=shift.stop-shift.start
    for(const forward of [false,true]){
      let edge=shift
      const side=active.filter(item=>forward?item.start>=shift.stop:item.stop<=shift.start)
        .sort((a,b)=>forward?a.start-b.start:b.stop-a.stop)
      for(const [i,item] of side.entries()){
        if(forward?follows(edge,item):follows(item,edge)){length+=item.stop-item.start;edge=item}
        else{
          if(!i&&conflicts(edge,item))return true
          break
        }
      }
    }
    return length>activeMinutes*60000
  }
  // What a person would have to give up to take this shift: one or more choices, each a list of shifts.
  function inTheWay(diary,shift,longest=limits?.longest) {
    const found=[...diary.near(shift)].filter(other=>conflicts(shift,other))
    if(!limits)return found.length?[found]:[]
    for(const item of found)diary.delete(item)
    const {length,before,after}=stretch(diary,shift)
    // Any single shift that leaves enough time off in its place ends the stretch.
    const choices=length<=longest?[found]:[...before,...after].filter(item=>{
      diary.delete(item)
      const fits=stretch(diary,shift).length<=longest
      diary.add(item)
      return fits
    }).map(item=>[...found,item])
    for(const item of found)diary.add(item)
    return choices.filter(choice=>choice.length)
  }
  return {links,resting,follows,conflicts,clashes,inTheWay,limits}
}

// The strictest limits among the rotations of these tasks, in milliseconds, or null when nobody may sleep on standby.
export function stretchLimits(tasks){
  const links=rotationLinks(tasks),byId=new Map(tasks.map(task=>[task.id,task])),firsts=new Set()
  for(const id of links.keys()){
    if(!allowsSleep(byId.get(id)))continue
    let first=id
    for(let steps=0;links.has(first)&&steps<links.size;steps++)first=links.get(first)
    firsts.add(byId.get(first))
  }
  if(!firsts.size)return null
  const least=Math.max(...[...firsts].map(task=>task.off_minutes||defaultOffMinutes))*60000
  return {least,longest:Math.min(...[...firsts].map(task=>task.stretch_minutes||defaultStretchMinutes))*60000,
    off:Math.max(least,...[...firsts].map(task=>task.off_minutes?0:(task.aim_minutes||0)*60000))}
}

// All tasks of a rotation change shifts at the same moments, set by the first task.
function rotationGrid(first,rotation,date){
  const minutes=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
  const [from,to]=first.start_at?['00:00','24:00']:[first.start_time,first.end_time]
  const length=minutes(to)-minutes(from),ceiling=first.ceiling_minutes||defaultCeilingMinutes
  const active=rotation.filter(task=>!allowsSleep(task)).length
  const longest=Math.min(ceiling,active>1?activeMinutes/active:rotation.some(allowsSleep)?sleepMinutes:ceiling)
  return {anchor:Date.parse(date+'T'+from+'Z'),duration:(first.day_minutes?.get(date)||first.max_shift_minutes||Math.ceil(length/Math.ceil(length/longest)))*60000}
}

// When someone is away, in the same local time as shifts. Without exact times it is whole days.
export const absenceSpan=({starts,stops,start_date,end_date})=>
  ({starts:starts??Date.parse(start_date+'T00:00Z'),stops:stops??Date.parse(end_date+'T00:00Z')+millisPerDay})

export function planCivilianShifts(tasks,people,absences,end,overrides=[],events=[],locked=[],{previous=null,hold=()=>false,activeFirst=false,relax=false,improve=null,fixed=new Map()}={}) {
  const shifts=[]
  const hour=3600000
  const candidates=new Map()
  const normalPool=new Set(staffingPool(people).map(person=>person.id))
  for(const person of people.filter(person=>['employee','manager'].includes(person.role))){
    if(!candidates.has(person.team_id))candidates.set(person.team_id,[])
    candidates.get(person.team_id).push({person,joined:person.joined??-Infinity,load:noLoad()})
  }
  const rules=restRules(tasks),{links,resting}=rules,taskById=new Map(tasks.map(task=>[task.id,task]))
  const clashes=(diary,shift)=>rules.clashes(diary,shift,relax&&rules.limits?Math.max(relax,rules.limits.longest):undefined)
  const rotating=new Set([...links.keys(),...links.values()])
  // The path from a task back to the first task of its rotation.
  const pathToFirst=id=>{
    const path=[id]
    while(links.has(path.at(-1))&&!path.includes(links.get(path.at(-1))))path.push(links.get(path.at(-1)))
    return path
  }
  const lockedUntil=new Map()
  for(const row of locked)lockedUntil.set(row.task_id,Math.max(row.stops,lockedUntil.get(row.task_id)??-Infinity))
  const unavailable=new Map()
  for(const absence of absences){
    if(!unavailable.has(absence.account_id))unavailable.set(absence.account_id,[])
    unavailable.get(absence.account_id).push(absence)
  }
  const isAbsent=(person,shift)=>(unavailable.get(person.id)||[]).some(absence=>{
    const {starts,stops}=absenceSpan(absence)
    return shift.start<stops&&shift.stop>starts
  })
  // Someone who leaves for part of the day still works the rest of it. Being taken off one shift is not leave.
  const isAwayAll=(person,start,stop)=>(unavailable.get(person.id)||[]).some(absence=>{
    if(absence.refused)return false
    const {starts,stops}=absenceSpan(absence)
    return starts<=start&&stop<=stops
  })
  for(const task of tasks){
    if(!task.headcount)continue
    const last=asDate(task.end_date<end?task.end_date:end)
    for(let day=asDate(task.start_date);day<=last;day=plus(day,1)){
      const date=dateKey(day),window=taskWindowOnDay(task,date)
      if(!window)continue
      const begin=Date.parse(date+'T'+window[0]+'Z')
      const finish=Date.parse(date+'T'+window[1]+'Z')
      const concurrent=tasks.filter(other=>other.headcount&&other.team_id===task.team_id).reduce((needed,other)=>{
        const overlap=taskWindowOnDay(other,date)
        return overlap&&overlap[0]<window[1]&&overlap[1]>window[0]?needed+other.headcount:needed
      },0)
      const teamMembers=candidates.get(task.team_id)||[]
      const present=teamMembers.filter(({person})=>!(task.all_present?isAbsent(person,{start:begin,stop:finish}):isAwayAll(person,begin,finish)))
      const available=present.filter(({person})=>normalPool.has(person.id)).length
      // The rest rule keeps one person off consecutive shifts, so limiting the shift limits the person.
      const longest=(task.ceiling_minutes||defaultCeilingMinutes)*60000
      const minimumSegments=Math.ceil((finish-begin)/longest)
      const rotations=available>=2*concurrent&&finish-begin>=4*hour?2:1
      const automaticMinutes=Math.ceil((finish-begin)/60000/Math.max(minimumSegments,rotations))
      const first=pathToFirst(task.id).at(-1)
      const grid=rotating.has(task.id)?rotationGrid(taskById.get(first),tasks.filter(other=>pathToFirst(other.id).at(-1)===first),date):null
      const shiftDuration=task.all_present?finish-begin:grid?grid.duration:(task.day_minutes?.get(date)||task.max_shift_minutes||automaticMinutes)*60000
      const opens=Math.max(begin,lockedUntil.get(task.id)??begin),known=fixed.get(task.id+':'+date)
      if(known&&!task.all_present&&known[0][0]===opens&&known.at(-1)[1]===finish&&known.every(([start],i)=>!i||start===known[i-1][1])){
        for(const [start,stop] of known)shifts.push({task,date,start,stop,night:nightMs(start,stop),excused:0,required:task.headcount})
        continue
      }
      const beforeBegin=grid?((begin-grid.anchor)%shiftDuration+shiftDuration)%shiftDuration:0
      for(let segment=begin-beforeBegin;segment<finish;segment+=shiftDuration){
        const stop=Math.min(segment+shiftDuration,finish)
        // Time already covered by a locked shift of this task is not planned again.
        const start=Math.max(segment,begin,lockedUntil.get(task.id)??segment)
        if(start>=stop)continue
        const night=nightMs(start,stop)
        shifts.push({task,date,start,stop,night,
          excused:task.all_present?teamMembers.length-present.length:0,
          required:task.all_present?present.length:task.headcount})
      }
    }
  }
  // The first task of a rotation picks before the tasks after it, because its people stay on for the whole rotation.
  const position=new Map(tasks.map(task=>[task.id,pathToFirst(task.id).length]))
  // With "activeFirst", standby gets only the people that active tasks leave free in the whole period.
  shifts.sort((a,b)=>(activeFirst?Boolean(a.task.standby)-Boolean(b.task.standby):0)||a.start-b.start||Boolean(b.task.all_present)-Boolean(a.task.all_present)||
    position.get(a.task.id)-position.get(b.task.id)||a.task.id-b.task.id)
  const overridesByKey=new Map(overrides.map(row=>[shiftKey(row.task_id,row.starts,row.stops),row.people]))
  const reservations=new Map()
  const diaryOf=id=>{
    if(!reservations.has(id))reservations.set(id,new Diary())
    return reservations.get(id)
  }
  for(const event of events){
    diaryOf(event.id).add({start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')})
  }
  const everyone=new Map([...candidates.values()].flat().map(candidate=>[candidate.person.id,candidate]))
  const worked=new Map()
  const loadOf=({start,stop,task,night=nightMs(start,stop)})=>{
    const minutes=(stop-start)/60000,asleep=resting({task})
    return {minutes,hard:asleep?0:minutes,night:asleep?0:night/60000,sleepNight:asleep?night/60000:0,turn:rotating.has(task?.id)?task.id:undefined,task:task?.id}
  }
  const remember=(id,item)=>{
    if(!worked.has(id))worked.set(id,[])
    worked.get(id).push({start:item.start,...loadOf(item)})
  }
  const lockedItem=row=>({start:row.starts,stop:row.stops,task:{id:row.task_id}})
  for(const row of locked)for(const id of row.people){
    diaryOf(id).add({start:row.starts,stop:row.stops,task:{id:row.task_id}})
    remember(id,lockedItem(row))
  }
  const activities=events.map(event=>({id:event.id,start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')}))
    .sort((a,b)=>a.start-b.start)
  for(const activity of activities)remember(activity.id,activity)
  startingLoads(candidates,normalPool,worked)
  const add=(id,item)=>{
    const candidate=everyone.get(id)
    if(candidate&&item.start>=candidate.joined)addLoad(candidate.load,loadOf(item))
  }
  for(const row of locked)for(const id of row.people)add(id,lockedItem(row))
  // An activity counts from a week ahead, so a distant one does not change the shifts planned now.
  let counted=0
  const countActivities=moment=>{
    for(;counted<activities.length&&activities[counted].start<=moment+7*millisPerDay;counted++){
      add(activities[counted].id,activities[counted])
    }
  }
  for(const shift of shifts){
    const selected=overridesByKey.get(shiftKey(shift.task.id,shift.start,shift.stop))
    if(!selected||shift.task.all_present)continue
    shift.pinned=[]
    shift.pinnedCount=Math.min(selected.length,shift.task.headcount)
    // Places that the manual choice leaves empty wait for a person, not for another plan.
    shift.empty=shift.task.headcount-shift.pinnedCount
    for(const candidate of candidates.get(shift.task.team_id)||[]){
      if(shift.pinned.length>=shift.task.headcount)break
      const person=candidate.person
      if(!selected.includes(person.id)||isAbsent(person,shift))continue
      const diary=diaryOf(person.id)
      if(rules.clashes(diary,shift,undefined,rules.limits?.least))continue
      diary.add(shift)
      shift.pinned.push(candidate)
    }
  }
  // People stay in the shifts to hold as long as the rules allow it. In the others they only come first.
  if(previous)for(const shift of shifts){
    if(shift.pinned||!hold(shift))continue
    const before=previous.get(shiftKey(shift.task.id,shift.start,shift.stop))
    shift.kept=[]
    if(before||shift.task.all_present)for(const candidate of candidates.get(shift.task.team_id)||[]){
      const person=candidate.person
      if(shift.kept.length>=shift.required)break
      if(!shift.task.all_present&&!(before.includes(person.id)&&normalPool.has(person.id))||isAbsent(person,shift))continue
      const diary=diaryOf(person.id)
      if(clashes(diary,shift))continue
      diary.add(shift)
      shift.kept.push(candidate)
    }
  }
  const before=new Map()
  if(previous)for(const shift of shifts)if(!shift.kept)for(const id of previous.get(shiftKey(shift.task.id,shift.start,shift.stop))||[]){
    if(!before.has(id))before.set(id,[])
    before.get(id).push(shift)
  }
  // Best is someone who already has this shift, then someone who gives up nothing for it.
  const disturbance=(id,shift)=>{
    const own=before.get(id)||[]
    return own.includes(shift)?0:own.some(other=>other.start>=shift.start&&rules.conflicts(shift,other))?2:1
  }
  // Turns at this task come first, then nights for a night shift, then all the hours.
  const byLoad=shift=>{
    const {turn,night,hard}=loadOf(shift)
    return (a,b)=>(turn===undefined?0:(a.turns.get(turn)||0)-(b.turns.get(turn)||0))||(night?a.night-b.night:0)||
      (hard?a.hard-b.hard:0)||a.minutes-b.minutes
  }
  // Who finished each shift, by task and end time, for the standby task that follows it.
  const finished=new Map(locked.map(row=>[row.task_id+':'+row.stops,row.people]))
  for(const shift of shifts){
    countActivities(shift.start)
    const arriving=new Set(links.has(shift.task.id)?finished.get(links.get(shift.task.id)+':'+shift.start):[])
    const available=(candidates.get(shift.task.team_id)||[]).filter(candidate=>
      (shift.task.all_present||normalPool.has(candidate.person.id))&&!isAbsent(candidate.person,shift)&&
      !clashes(diaryOf(candidate.person.id),shift))
    // Someone who has just finished another shift goes home first when others are free.
    const justFinished=new Set(available.filter(({person})=>!arriving.has(person.id)&&
      [...diaryOf(person.id).near(shift,0)].some(item=>item.stop===shift.start)).map(({person})=>person.id))
    const cost=new Map(before.size?available.map(({person})=>[person.id,disturbance(person.id,shift)]):[])
    available.sort((a,b)=>arriving.has(b.person.id)-arriving.has(a.person.id)||
      (cost.size?cost.get(a.person.id)-cost.get(b.person.id):0)||justFinished.has(a.person.id)-justFinished.has(b.person.id)||
      byLoad(shift)(a.load,b.load)||a.person.id.localeCompare(b.person.id))
    const assigned=shift.pinned?
      [...shift.pinned,...available.slice(0,shift.pinnedCount-shift.pinned.length)]:
      [...shift.kept||[],...available.slice(0,shift.required-(shift.kept?.length||0))]
    for(const candidate of assigned){
      diaryOf(candidate.person.id).add(shift)
      addLoad(candidate.load,loadOf(shift))
    }
    shift.people=assigned.map(candidate=>candidate.person)
    finished.set(shift.task.id+':'+shift.stop,shift.people.map(person=>person.id))
    shift.missing=shift.required-assigned.length
  }
  improve?.({shifts,candidates,normalPool,reservations,rules,isAbsent,loadOf})
  return shifts
}

const minuteOfDay=time=>Number(time.slice(0,2))*60+Number(time.slice(3))
const onLine=window=>`--from:${+(minuteOfDay(window[0])/14.4).toFixed(3)}%;--span:${+((minuteOfDay(window[1])-minuteOfDay(window[0]))/14.4).toFixed(3)}%`
const localClock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const missingLabel=count=>count===1?'חסר מקום אחד':`חסרים ${count} מקומות`
const fullName=person=>person.first_name+' '+person.last_name
// Some teams register the team as everyone's last name. Repeating it in every shift only hides the other names.
export const nameInTeam=(person,team=person.team_name)=>person.last_name===team&&person.first_name?person.first_name:fullName(person)
// How many lines the names of a row need in a lane of this width, so that nobody is cut off.
function nameLines(items,laneWidth){
  let most=2
  for(const {task,window,shift} of items)if(shift){
    const room=(minuteOfDay(window[1])-minuteOfDay(window[0]))/1440*laneWidth-16
    // The narrowest boxes show how many people there are, and not their names.
    if(room<40)continue
    let lines=1,used=0
    for(const person of shift.people){
      const name=nameInTeam(person,task.team_name)
      // A name moves to the next line in one piece, or word by word where the box is short.
      for(const part of room<165?name.split(/[ -]/):[name]){
        const width=(part.length+1.5)*6.5
        if(used&&used+width>room){lines++;used=0}
        used+=width
      }
    }
    most=Math.max(most,lines)
  }
  return Math.min(most,8)
}

// Tasks in a fixed order, so a task keeps its row in the week overview and in every day.
function taskRows(days,itemsFor){
  const rows=new Map()
  for(const date of days)for(const item of itemsFor(date)){
    if(!rows.has(item.task.id))rows.set(item.task.id,{task:item.task,days:new Map()})
    const row=rows.get(item.task.id)
    if(!row.days.has(date))row.days.set(date,[])
    row.days.get(date).push(item)
  }
  return [...rows.values()].sort((a,b)=>a.task.team_id-b.task.team_id||a.task.id-b.task.id)
}

// The whole week at a glance: when each task runs and where people are missing. Names are in the day below.
function renderWeekOverview({days,rows,eventsOn,absencesOn,away,dayHref,todayKey,shownDay}){
  const cells=render=>days.map(date=>`<td data-day="${date}"${date===shownDay?' class="is-shown"':''}>${render(date)}</td>`).join('')
  const bars=items=>items?`<div class="week-bars">${items.map(({window,shift})=>{
    const missing=shift?.missing||0,note=shift&&away.during(shift)
    return `<i style="${onLine(window)}"${note?` data-away="${note}"`:` title="${window.join('–')}${missing?` · חסרים ${missing}`:''}"`}${missing?' class="has-gap"':shift?'':' class="is-open"'}>${missing?`<b>${missing}</b>`:''}</i>`
  }).join('')}</div>`:''
  const counted=(label,on)=>days.some(date=>on(date).length)?`<tr class="week-count"><th scope="row">${label}</th>${cells(date=>on(date).length||'')}</tr>`:''
  return `<div class="week-overview${rows.length>10?' is-dense':''}"><table><thead><tr><td></td>${days.map(date=>{
    const day=asDate(date)
    return `<th scope="col" data-day="${date}"${date===shownDay?' class="is-shown"':''}><a href="${dayHref(date)}"${date===shownDay?' aria-current="true"':''}${date===todayKey?' class="is-today"':''} aria-label="${dayTitle.format(day)}"><span>${weekday.format(day).replace('יום ','')}</span> <b>${day.getUTCDate()}</b></a></th>`
  }).join('')}</tr></thead><tbody>${rows.map(({task,days:byDay})=>
    `<tr class="${teamTone(task.team_id)}"><th scope="row" title="${escape(task.title)}"><span>${escape(task.title)}</span></th>${cells(date=>bars(byDay.get(date)))}</tr>`).join('')}
    ${counted('פעילויות',eventsOn)}${counted('היעדרויות',absencesOn)}</tbody></table></div>`
}

// One day along a 24 hour axis. Tasks that run at the same time are one above the other, with the people inside.
function renderDayLine({date,rows,eventsOn,absencesOn,away,shiftHref,todayKey,selected,showTeam,hidden,viewer}){
  const present=rows.filter(row=>row.days.has(date)),events=eventsOn(date),absences=absencesOn(date)
  const missing=present.flatMap(row=>row.days.get(date)).reduce((sum,{shift})=>sum+(shift?.missing||0),0)
  const block=(task,{window,shift})=>{
    const time=`<bdi class="line-time" dir="ltr">${window[0]}<span>–${window[1]}</span></bdi>`
    if(!shift)return `<li class="is-open" style="${onLine(window)}"><div>${time}<small>שיבוץ טרם הופעל</small></div></li>`
    const names=shift.people.slice(0,pageSize).map(p=>`<span${p.id===viewer?' class="is-me"':''}>${escape(nameInTeam(p,task.team_name))}</span>`)
    const others=shift.people.length-names.length
    const mark=away.mark(shift)
    if(others>0)names.push(`<span>ועוד ${others}</span>`)
    const title=[window.join('–'),escape(task.title),[...shift.people.slice(0,pageSize).map(p=>escape(fullName(p))),...others>0?['ועוד '+others]:[]].join(', ')||'ללא משובצים',...shift.missing?['חסרים לשיבוץ: '+shift.missing]:[]].join(' · ')
    return `<li class="workspace-shift-card${shift.missing?' has-gap':''}${mark?' has-away':''}" style="${onLine(window)}"><a class="workspace-shift-link" href="${shiftHref(shift)}" title="${title}"${shift===selected?' aria-current="true"':''}>`+
      `<span class="line-head">${time}${shift.missing?`<strong class="line-gap">${shift.missing===1?'חסר 1':`חסרים ${shift.missing}`}</strong>`:''}</span><span class="line-names">${names.join(', ')}</span><span class="line-few" aria-hidden="true">${shift.people.length}</span></a>${mark}</li>`
  }
  // Whoever is away while their team has no shift has no box for a dot, so the day itself says it.
  const shifts=present.flatMap(({days})=>days.get(date)).flatMap(({shift})=>shift||[])
  const apart=absences.filter(item=>!shifts.some(shift=>shift.task.team_id===item.team_id&&item.starts<shift.stop&&item.stops>shift.start))
  const now=date===todayKey?`<span class="line-now" style="--from:${+(minuteOfDay(localClock.format(new Date()))/14.4).toFixed(2)}%" title="עכשיו"></span>`:''
  const extra=(label,items)=>items.length?`<div class="line-row line-extra"><div class="line-task"><strong>${label}</strong></div><ul>${items.join('')}</ul></div>`:''
  return `<section class="day-line" id="day-${date}" data-day-line="${date}" aria-label="${dayTitle.format(asDate(date))}"${hidden?' hidden':''}>
    <div class="line-title"><h3>${dayTitle.format(asDate(date))}</h3>${missing?`<strong class="line-gap">${missingLabel(missing)}</strong>`:''}${apart.length?away.label(apart):''}</div>
    ${present.length||events.length?`<div class="line-board">${present.length?`<div class="line-axis" aria-hidden="true"><div>${[0,4,8,12,16,20].map(hour=>`<span style="--from:${hour/.24}%">${String(hour).padStart(2,'0')}:00</span>`).join('')}</div></div>`:''}
    ${present.map(({task,days})=>`<div class="line-row ${teamTone(task.team_id)}"><div class="line-task"><strong>${escape(task.title)}</strong>${standbyLabel(task)}${showTeam?`<small>${escape(task.team_name)}</small>`:''}</div><ul class="line-lane" style="--lines:${nameLines(days.get(date),820)};--lines-narrow:${nameLines(days.get(date),560)}">${days.get(date).map(item=>block(task,item)).join('')}${now?`<li class="line-now-mark" aria-hidden="true">${now}</li>`:''}</ul></div>`).join('')}
    ${extra('פעילויות',events.map(event=>{
      const waiting=event.my_reply==='pending',sameDay=event.start_at.slice(0,10)===event.end_at.slice(0,10)
      return `<li class="line-chip workspace-one-off ${teamTone(event.team_id)}">${sameDay?`<bdi dir="ltr">${event.start_at.slice(11)}–${event.end_at.slice(11)}</bdi>`:timeSpan(event.start_at,event.end_at)} <strong>${escape(event.title)}</strong>${waiting?' <a href="/notifications">מענה לזימון</a>':''}</li>`
    }))}</div>`:'<p class="line-empty">אין שיבוצים ביום הזה.</p>'}</section>`
}

// A small dot in a shift says that someone of the team is on approved leave at that time. The note behind it says who, when and why.
// Shifts with the same people away share one note.
function awayNotes(absences,reasons){
  const notes=new Map()
  const noteFor=people=>{
    const key='away-'+people.map(item=>item.id).join('-')
    if(!notes.has(key)){
      const point=(label,stamp)=>{
        const [day,time]=clockStamp(stamp).split('T')
        return `<span>${label}: ${awayDay.format(asDate(day))}, <bdi>${time}</bdi></span>`
      }
      notes.set(key,`<div class="away-note" id="${key}" popover role="note"><h4>${people.length===1?'נעדר בזמן הזה':`${people.length} נעדרים בזמן הזה`}</h4><ul>${people.slice(0,8).map(item=>{
        const name=escape(fullName(item)),reason=reasons.get(item.id)
        return `<li class="${teamTone(item.team_id)}"><strong>${reasons.has(item.id)?`<a href="/requests?open=${item.id}#request-${item.id}">${name}</a>`:name}</strong>${point('יציאה',item.leaves_at)}${point('חזרה',item.returns_at)}${String(item.id).startsWith('urgent-')?'<span>סומן כלא זמין, בלי בקשת יציאה</span>':''}${reason?`<span class="away-reason">סיבה: ${escape(reason)}</span>`:''}</li>`
      }).join('')}</ul>${people.length>8?`<p>ועוד ${people.length-8}</p>`:''}</div>`)
    }
    return key
  }
  const label=people=>people.length===1?`${escape(fullName(people[0]))} נעדר בזמן הזה`:`${people.length} מהצוות נעדרים בזמן הזה`
  const inShift=shift=>absences.filter(item=>item.team_id===shift.task.team_id&&item.starts<shift.stop&&item.stops>shift.start)
  return {
    // The note for a small block in the week table, which has no room for a button.
    during(shift){
      const people=inShift(shift)
      return people.length?noteFor(people):''
    },
    mark(shift){
      const people=inShift(shift)
      return people.length?`<button type="button" class="away-dot" popovertarget="${noteFor(people)}" aria-label="${label(people)}"></button>`:''
    },
    chip(item,date){
      const from=Date.parse(date),until=from+86400000,clock=value=>new Date(value).toISOString().slice(11,16)
      const starts=item.starts>from,stops=item.stops<until
      const when=starts&&stops?`<bdi dir="ltr">${clock(item.starts)}–${clock(item.stops)}</bdi>`:starts?`מ־<bdi>${clock(item.starts)}</bdi>`:stops?`עד <bdi>${clock(item.stops)}</bdi>`:'כל היום'
      return `<li><button type="button" class="line-chip away-chip" popovertarget="${noteFor([item])}">${escape(fullName(item))} · ${when}</button></li>`
    },
    label:people=>`<button type="button" class="line-chip away-chip" popovertarget="${noteFor(people)}">${people.length===1?escape(fullName(people[0]))+' בהיעדרות':`${people.length} בהיעדרות`}</button>`,
    count:people=>`<li><button type="button" class="line-chip away-chip" popovertarget="${noteFor(people)}">${people.length===1?escape(fullName(people[0])):`${people.length} נעדרים`}</button></li>`,
    all:()=>[...notes.values()].join('')
  }
}

export function renderWorkspaceCalendar(workspace,account,context,params) {
  const {mode,start,end,previous,next,current,invalid}=calendarPeriod(params)
  const owner=context.role==='owner',requestedScope=params?.get('scope')
  const canEditTask=owner||context.rights?.includes('staff')
  const teams=owner?workspace.teams():[]
  const team=teams.find(item=>requestedScope===`team-${item.id}`)
  const personal=requestedScope==='personal'
  const scope=personal?'personal':owner?(team?`team-${team.id}`:'all'):'team'
  const choices=owner?[['all','כל הצוותים'],['personal','לוח אישי'],...teams.map(item=>[`team-${item.id}`,item.name])]:[['team','לוח צוות'],['personal','לוח אישי']]
  const belongs=item=>!team||item.team_id===team.id
  const teamLabel=item=>owner&&!team?`<small class="event-team">${escape(item.team_name)}</small>`:''
  const startKey=dateKey(start),endKey=dateKey(end)
  const anchorKey=dateKey(asDate(params?.get('date')||params?.get('week'))||current)
  const tasks=workspace.tasks(context).filter(belongs)
  const shiftsByDay=new Map()
  const shifts=workspace.savedShifts(context,{team:team?.id,from:startKey,end:endKey,person:personal?account.id:null})
  for(const shift of shifts){
    if(!shiftsByDay.has(shift.date))shiftsByDay.set(shift.date,[])
    shiftsByDay.get(shift.date).push(shift)
  }
  const viewParams=new URLSearchParams({mode,scope,date:anchorKey})
  if(mode==='range'){viewParams.set('from',startKey);viewParams.set('to',endKey)}
  const calendarLink=escape('/calendar?'+viewParams)
  const workloadLink=escape('/workload?'+viewParams)
  const selected=shifts.find(shift=>String(shift.task.id)===params?.get('staff')&&String(shift.start)===params?.get('starts')&&String(shift.stop)===params?.get('stops'))
  const attendance=selected?.task.all_present&&canEditTask&&!personal
    ?`<p>השתתפות חובה · בהיעדרות מאושרת: <bdi>${selected.excused}</bdi></p>`:''
  const canCorrect=selected&&canEditTask&&!personal&&!selected.task.all_present
  const choicesFor=shift=>{
    const team=staffingPool(workspace.roster(context)).filter(p=>p.team_id===shift.task.team_id)
    return shift.locked?[...team,...shift.people.filter(p=>!team.some(member=>member.id===p.id))]:team
  }
  // A choice that makes an exception is shown first, and is saved only when it is confirmed.
  const warning=canCorrect&&account.staffing
  // The people already in the shift come first.
  const inShift=p=>warning&&!warning.reset?warning.people.includes(p.id):selected.people.some(member=>member.id===p.id)
  const staffChoices=canCorrect?choicesFor(selected).sort((a,b)=>inShift(b)-inShift(a)):[]
  const lockNote=selected?.locked&&canEditTask&&!personal?`<p class="muted">המשבצת כבר התחילה ולכן השיבוץ נעול.${canCorrect?' אפשר לתקן ידנית מי עבד בפועל.':''}</p>`:''
  const changes=selected&&canEditTask&&!personal?workspace.shiftChanges(selected):[]
  const nameList=names=>names.length?names.map(escape).join(', '):'ללא שיבוץ'
  const changeLog=changes.length?`<details class="shift-changes"><summary>היסטוריית שינויים</summary><ol>${changes.map(change=>
    `<li><bdi>${changeTime.format(change.at)}</bdi> · ${changeLabels[change.action]||''}${change.actor?' · '+escape(change.actor):''}<br>${nameList(change.before)} ← ${nameList(change.after)}</li>`).join('')}</ol></details>`:''
  const editor=selected?`<dialog open class="panel shift-dialog" id="shift-editor" aria-labelledby="shift-title">
    <div class="shift-dialog-heading"><h2 id="shift-title">${escape(selected.task.title)}</h2><a class="dialog-close" href="${calendarLink}" data-shift-close aria-label="סגירה"></a></div>
    <p><span class="team-chip ${teamTone(selected.task.team_id)}">${escape(selected.task.team_name)}</span>${standbyLabel(selected.task)} ${dateSpan(selected.date)} · <bdi dir="ltr">${shiftClock(selected.start,selected.date)}–${shiftClock(selected.stop,selected.date)}</bdi></p>
    ${attendance}${lockNote}
    ${personal?'':`<p>שובצו ${selected.people.length} מתוך ${selected.required}${selected.missing?` · <strong class="workspace-staffing-gap">חסרים: ${selected.missing}</strong>`:''}</p>
    ${selected.people.length?`<ul class="shift-people">${selected.people.map(p=>`<li>${escape(p.first_name)} ${escape(p.last_name)}</li>`).join('')}</ul>`:selected.task.all_present?'<p>אין משתתפים משובצים.</p>':'<p>המשבצת פנויה.</p>'}`}
    ${canCorrect?`<details class="shift-edit-options"${params?.has('staffError')||warning?' open':''}><summary>${selected.locked?'תיקון השיבוץ':selected.missing?'השלמת כוח אדם':'עריכת כוח אדם'}</summary>
    <form method="post" action="/calendar/staffing"><input type="hidden" name="staff" value="${selected.task.id}">
    <input type="hidden" name="starts" value="${selected.start}"><input type="hidden" name="stops" value="${selected.stop}">
    <input type="hidden" name="shiftDate" value="${selected.date}">
    ${[...viewParams].map(([name,value])=>`<input type="hidden" name="${name}" value="${escape(value)}">`).join('')}
    ${warning?`<div class="notice warn" role="alert"><p><strong>השינוי עוד לא נשמר.</strong> ${escape(warning.text)}</p><button class="primary" name="${warning.reset?'reset':'confirmed'}" value="${warning.token}">לשמור בכל זאת</button></div>`:''}
    <fieldset${staffChoices.length>searchFrom?` data-filter-list="${pageSize}"`:''}><legend>בחירת עובדים למשבצת</legend>${staffChoices.length>searchFrom?'<label class="filter-search" hidden>חיפוש לפי שם<input type="search" maxlength="100" autocomplete="off"></label><p class="list-count" role="status"></p>':''}${staffChoices.map(p=>
      `<label><input type="checkbox" name="person" value="${escape(p.id)}"${inShift(p)?' checked':''}> ${escape(p.first_name)} ${escape(p.last_name)}</label>`).join('')||'<p>אין עובדים משויכים לצוות הזה.</p>'}</fieldset>
    <button${warning?'':' class="primary"'}>שמירת כוח אדם</button>${selected.manual&&!selected.locked?'<button name="reset" value="1">חזרה לשיבוץ אוטומטי</button>':''}
    </form></details>`:''}${changeLog}</dialog>`:''
  const events=personal?workspace.personalEvents(context,startKey,endKey):workspace.events(context,startKey,endKey).filter(belongs)
  const absences=workspace.approvedAbsences(account.id,personal?{role:'employee'}:context,startKey,endKey).filter(belongs)
  // The reason is shown only to whoever sees it in the requests page.
  const marks=awayNotes(absences,new Map(absences.length?workspace.requests(account.id,context).map(r=>[r.id,r.reason]):[]))
  const href=day=>`/calendar?mode=${mode}&amp;scope=${scope}&amp;date=${dateKey(day)}`
  const periods={day:'יומי',week:'שבועי',month:'חודשי',range:'טווח תאריכים'}
  const stepLabels={day:['היום הקודם','היום הבא'],week:['השבוע הקודם','השבוע הבא'],month:['החודש הקודם','החודש הבא']}[mode]
  // A personal week holds few items, so it keeps the detailed cards.
  const compact=!personal&&mode!=='month'
  const title=mode==='day'?dayTitle.format(start):mode==='month'?monthTitle.format(start):labels.formatRange(start,end)
  const showsToday=start<=current&&current<=end
  const toolbar=`<div class="view-toolbar">
    <nav class="view-period" aria-label="דפדוף בלוח">
      ${stepLabels?`<a class="view-step prev" href="${href(previous)}" aria-label="${stepLabels[0]}" title="${stepLabels[0]}"></a>`:''}<h2>${title}</h2>${stepLabels?`<a class="view-step next" href="${href(next)}" aria-label="${stepLabels[1]}" title="${stepLabels[1]}"></a>`:''}
      ${stepLabels&&!showsToday?`<a class="view-current" href="${href(current)}">היום</a>`:''}
    </nav>
    <nav class="view-modes" aria-label="טווח התצוגה">${Object.entries(periods).map(([id,text])=>
      `<a href="/calendar?mode=${id}&amp;scope=${scope}&amp;date=${mode==='range'?startKey:anchorKey}"${mode===id?' aria-current="page"':''}>${text}</a>`).join('')}</nav></div>`
  const controls=`<form class="view-form" method="get" action="/calendar" data-auto-submit><input type="hidden" name="mode" value="${mode}">
    <label>לוח<select name="scope">${choices.map(([id,text])=>`<option value="${id}"${id===scope?' selected':''}>${escape(text)}</option>`).join('')}</select></label>${mode==='day'?workspacePicker({name:'date',label:'תאריך',kind:'date',value:startKey}):`<input type="hidden" name="date" value="${anchorKey}">`}
    ${mode==='range'?workspacePicker({name:'from',label:'מתאריך',kind:'date',value:params?.get('from')||startKey,next:'to'})+workspacePicker({name:'to',label:'עד תאריך',kind:'date',value:params?.get('to')||endKey}):''}<button>הצגה</button><a class="view-link" href="${workloadLink}">עומסים בטווח הזה</a></form>`
  const legend=owner&&!team&&teams.length>1&&!compact&&!personal?`<nav class="team-legend" aria-label="סינון הלוח לפי צוות">${teams.map(item=>
    `<a class="team-chip ${teamTone(item.id)}" href="/calendar?mode=${mode}&amp;scope=team-${item.id}&amp;date=${anchorKey}${mode==='range'?`&amp;from=${startKey}&amp;to=${endKey}`:''}">${escape(item.name)}</a>`).join('')}</nav>`:''
  const itemsFor=date=>[
    ...personal?[]:tasks.flatMap(task=>{const window=task.headcount?null:taskWindowOnDay(task,date);return window?[{task,window}]:[]}),
    ...(shiftsByDay.get(date)||[]).map(shift=>({task:shift.task,window:[shiftClock(shift.start,date),shiftClock(shift.stop,date)],shift}))
  ].sort((a,b)=>a.window[0].localeCompare(b.window[0]))
  const days=[],strip=[]
  for(let day=start;day<=end;day=plus(day,1)){
    const date=dateKey(day),after=dateKey(plus(day,1))+'T00:00'
    const awayThen=absences.filter(r=>r.starts<Date.parse(date)+86400000&&r.stops>Date.parse(date))
    const planned=itemsFor(date).map(({task,window,shift})=>{
      const names=shift&&!personal&&shift.people.length?`<small class="event-people">${shift.people.map(p=>escape(p.first_name)+' '+escape(p.last_name)).join(', ')}</small>`:''
      const gap=shift&&!personal&&shift.missing?`<strong class="workspace-staffing-gap">חסרים לשיבוץ: ${shift.missing}</strong>`:
        !shift?'<small>שיבוץ טרם הופעל</small>':''
      const content=`<bdi dir="ltr">${escape(window[0])}–${escape(window[1])}</bdi><strong>${escape(task.title)}</strong>${standbyLabel(task)}${teamLabel(task)}${names}${gap}`
      const link=shift?`${calendarLink}&amp;staff=${task.id}&amp;starts=${shift.start}&amp;stops=${shift.stop}#shift-editor`:''
      return `<li class="workspace-event ${teamTone(task.team_id)}${link?' workspace-shift-card':''}">${link?`<a class="workspace-shift-link" href="${link}">${content}</a>`:content}</li>`
    }).concat(
      events.filter(event=>event.start_at<after&&event.end_at>date+'T00:00').map(event=>`<li class="workspace-event workspace-one-off ${teamTone(event.team_id)}"><small>${event.my_reply==='pending'?'זימון · ממתין לתשובתך':event.my_reply==='accepted'?'השתתפות אושרה':context.role==='employee'?'זימון':'פעילות חד־פעמית'}</small><span class="event-when">${event.start_at.slice(0,10)===event.end_at.slice(0,10)?`<bdi dir="ltr">${escape(event.start_at.slice(11))}–${escape(event.end_at.slice(11))}</bdi>`:timeSpan(event.start_at,event.end_at)}</span><strong>${escape(event.title)}</strong>${teamLabel(event)}${event.my_reply==='pending'?'<a href="/notifications">מענה לזימון</a>':''}</li>`))
    // A month cell shows only its first items. Who is away takes one line, with the names in its note.
    const items=mode==='month'?[...awayThen.length?[marks.count(awayThen)]:[],...planned]:[...planned,...awayThen.map(item=>marks.chip(item,date))]
    const hidden=mode==='month'?items.splice(monthCellLimit):[]
    const hiddenGaps=hidden.filter(item=>item.includes('workspace-staffing-gap')).length
    const dayUrl=`/calendar?mode=day&amp;scope=${scope}&amp;date=${date}`
    if(hidden.length)items.push(`<li class="day-more"><a href="${dayUrl}">ועוד ${hidden.length}${hiddenGaps?` · <span class="workspace-staffing-gap">${hiddenGaps} בחוסר</span>`:''}</a></li>`)
    strip.push(`<a href="#day-${date}" aria-label="${dayTitle.format(day)}"${date===dateKey(current)?' aria-current="date"':''}${items.some(item=>item.includes('workspace-staffing-gap'))?' class="has-gap"':''}><small>${weekdayLetter.format(day)}</small><b>${day.getUTCDate()}</b></a>`)
    const heading=`<span>${weekday.format(day)}</span> <b>${day.getUTCDate()}</b> <small>${monthShort.format(day)}</small>`
    days.push(`<section id="day-${date}" class="workspace-day${items.length?'':' is-empty'}"${date===dateKey(current)?' aria-current="date"':''}>${mode==='day'?'':`<h3><a href="${dayUrl}" aria-label="${dayTitle.format(day)}">${heading}</a></h3>`}${items.length?`<ul>${items.join('')}</ul>`:''}</section>`)
  }
  const board=()=>{
    const dates=[],todayKey=dateKey(current)
    for(let day=start;day<=end;day=plus(day,1))dates.push(dateKey(day))
    const eventsOn=date=>events.filter(event=>event.start_at<dateKey(plus(asDate(date),1))+'T00:00'&&event.end_at>date+'T00:00')
    const absencesOn=date=>absences.filter(item=>item.starts<Date.parse(date)+86400000&&item.stops>Date.parse(date))
    const shared={eventsOn,absencesOn,todayKey,away:marks}
    const dayLine=(date,rows,hidden)=>renderDayLine({...shared,date,rows,hidden,selected,viewer:account.id,showTeam:owner&&!team,
      shiftHref:shift=>shiftLink(shift,{...Object.fromEntries(viewParams),date:shift.date})})
    if(mode==='day')return `<div class="schedule-board">${dayLine(startKey,taskRows(dates,itemsFor),false)}</div>`
    const weeks=Array.from({length:Math.ceil(dates.length/7)},(_,week)=>dates.slice(week*7,week*7+7))
    return weeks.map(days=>{
      const rows=taskRows(days,itemsFor),shownDay=mode==='week'?anchorKey:null
      const dayHref=date=>mode==='week'?href(asDate(date)):`/calendar?mode=day&amp;scope=${scope}&amp;date=${date}`
      return `<div class="schedule-board"${mode==='week'?' data-week-board':''}>${renderWeekOverview({...shared,days,rows,dayHref,shownDay})}${mode==='week'?days.map(date=>dayLine(date,rows,date!==shownDay)).join(''):''}</div>`
    }).join('')
  }
  const blank=mode==='month'?'<div class="workspace-day workspace-day-pad" aria-hidden="true"></div>'.repeat(start.getUTCDay()):''
  const isEmpty=!(shiftsByDay.size||!personal&&tasks.some(task=>!task.headcount&&task.end_date>=startKey)||events.length||absences.length)
  return `<section class="panel view-filters calendar-filters">${toolbar}${controls}</section>${legend}${editor}
    ${invalid?'<p class="formError" role="alert">בחרו טווח תאריכים תקין של עד 366 ימים.</p>':''}
    ${isEmpty?'<p class="panel empty">אין פריטים בלוח בטווח הזה.</p>':''}${mode==='week'&&!compact&&!isEmpty?`<nav class="day-strip" aria-label="מעבר ליום בשבוע">${strip.join('')}</nav>`:''}${compact||personal&&mode!=='month'&&isEmpty?isEmpty?'':board():`<div class="workspace-week-scroll" tabindex="0" role="region" aria-label="לוח זמנים"><div class="workspace-week workspace-calendar-${mode}">${blank}${days.join('')}</div></div>`}${marks.all()}`
}

export function workloadTotals(workspace,account,context,first,last,team){
  const roster=staffingPool(workspace.roster(context))
  const totals=new Map()
  function forPerson(person){
    const key=person.team_id+':'+person.id
    if(!totals.has(key))totals.set(key,{person,hours:0,night:0,eventHours:0,eventNight:0,standby:0,items:new Map()})
    return totals.get(key)
  }
  // Every hour added to a person's total is also added to one item, so the items always sum to the total.
  function addItem(total,key,title,hours,night,event=false,standby=0){
    const item=total.items.get(key)||{title,event,hours:0,night:0,standby:0}
    item.standby+=standby
    item.hours+=hours
    item.night+=night
    total.items.set(key,item)
  }
  for(const person of roster){
    if((!team||person.team_id===team.id)&&(context.role!=='employee'||person.id===account.id))forPerson(person).assignable=true
  }
  const staffedTeams=new Set(roster.map(person=>person.team_id))
  const teamsWithoutStaff=new Set()
  let covered=0,needed=0,standbyHours=0
  const open=new Map()
  // The largest share one shift can add to each measure, by team. People cannot always be closer than that.
  const oneShift=new Map()
  function measure(shift){
    const key=shift.task.team_id
    if(!oneShift.has(key))oneShift.set(key,{active:0,night:0,all:0,tasks:new Map()})
    const most=oneShift.get(key),hours=(shift.stop-shift.start)/3600000
    most.all=Math.max(most.all,hours)
    if(!shift.task.sleep){
      most.active=Math.max(most.active,hours)
      most.night=Math.max(most.night,shift.night/3600000)
    }
    if(!shift.task.all_present)most.tasks.set(shift.task.id,{title:shift.task.title,hours:Math.max(most.tasks.get(shift.task.id)?.hours||0,hours)})
  }
  const person=context.role==='employee'?account.id:null
  for(const shift of workspace.savedShifts(context,{team:team?.id,from:first,end:last,person})){
    measure(shift)
    covered+=shift.people.length
    needed+=shift.required
    const missing=shift.required-shift.people.length
    if(missing>0)open.set(shift.task.team_name,(open.get(shift.task.team_name)||0)+missing)
    if(!staffedTeams.has(shift.task.team_id))teamsWithoutStaff.add(shift.task.team_name)
    for(const person of shift.people){
      if(context.role==='employee'&&person.id!==account.id)continue
      const total=forPerson(person)
      total.hours+=(shift.stop-shift.start)/3600000
      // Standby that allows sleep is part of the total, but it is shown apart from active day and night hours.
      if(shift.task.sleep){
        const standby=(shift.stop-shift.start)/3600000
        total.standby+=standby
        standbyHours+=standby
        addItem(total,'task-'+shift.task.id,shift.task.title,standby,0,false,standby)
        continue
      }
      total.night+=shift.night/3600000
      addItem(total,'task-'+shift.task.id,shift.task.title,(shift.stop-shift.start)/3600000,shift.night/3600000)
    }
  }
  for(const assignment of workspace.eventAssignments(context,first,last,person)){
    if(team&&team.id!==assignment.team_id)continue
    const from=Math.max(Date.parse(assignment.start_at+'Z'),Date.parse(first+'T00:00Z'))
    const until=Math.min(Date.parse(assignment.end_at+'Z'),Date.parse(last+'T24:00Z'))
    if(until<=from)continue
    const person={id:assignment.id,first_name:assignment.first_name,last_name:assignment.last_name,team_id:assignment.team_id,team_name:assignment.team_name,role:assignment.role}
    const total=forPerson(person)
    total.eventHours+=(until-from)/3600000
    total.hours+=(until-from)/3600000
    const night=nightMs(from,until)/3600000
    total.night+=night
    total.eventNight+=night
    addItem(total,'event-'+assignment.event_id,assignment.title,(until-from)/3600000,night,true)
  }
  const entries=[...totals.values()]
  const maximum=entries.reduce((max,total)=>Math.max(max,total.hours),1)
  const totalHours=entries.reduce((sum,total)=>sum+total.hours,0)
  return {entries,maximum,totalHours,standbyHours,teamsWithoutStaff,covered,needed,open,oneShift}
}

// What one person in a team carries. People who can be assigned but have no shifts count too.
export function teamLoad(members){
  const pool=members.filter(total=>total.assignable)
  const people=pool.length?pool:members
  const average=read=>people.reduce((sum,total)=>sum+read(total),0)/people.length
  const all=people.map(total=>total.hours)
  return {people:people.length,average:average(total=>total.hours),tasks:average(total=>total.hours-total.standby-total.eventHours),
    standby:average(total=>total.standby),events:average(total=>total.eventHours),low:Math.min(...all),high:Math.max(...all)}
}

// The lowest and highest share in a team for each measure that planning keeps even, and whether one shift explains the gap.
export function balanceSummary(members,most){
  if(!most||members.length<2)return []
  const row=(kind,label,read,shift)=>{
    const values=members.map(read),low=Math.min(...values),high=Math.max(...values)
    return {kind,label,low,high,even:high-low<=shift+0.01}
  }
  const standby=members.some(total=>total.standby)
  return [
    row('active',standby?'שעות פעילות':'סה״כ שעות',total=>total.hours-total.standby,most.active),
    row('night','שעות לילה',total=>total.night,most.night),
    ...[...most.tasks].map(([id,{title,hours}])=>row('task',title,total=>total.items.get('task-'+id)?.hours||0,hours)),
    ...(standby?[row('all','סה״כ שעות כולל כוננות',total=>total.hours,most.all)]:[])
  ]
}
