// What a schedule is made of: the hours of tasks, rest, night, turns and loads. Calculations only, for the planner, the rules
// and the pages.
import { lastResortHours, usualOffHours, usualStretchHours } from './duty-settings.mjs'
import { parseDateInput } from './date-time-input.mjs'

const millisPerDay=86400000
export const dateKey=day=>day.toISOString().slice(0,10)
export const asDate=value=>{const iso=parseDateInput(value);return iso?new Date(iso+'T12:00:00Z'):null}
export const plus=(day,offset)=>new Date(+day+offset*millisPerDay)
// When night starts and ends. Planning, the workload report and the text beside its night hours all use this.
const nightStart=23,nightEnd=6
export const nightStartClock=String(nightStart).padStart(2,'0')+':00',nightEndClock=String(nightEnd).padStart(2,'0')+':00'
export const nightHours=nightStartClock+'–'+nightEndClock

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

