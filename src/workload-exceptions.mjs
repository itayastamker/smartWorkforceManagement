// What a commander should notice in the workload without reading every table: limits that are passed, and people who
// carry far more than their own team. Teams do different tasks, so nobody is compared with another team.
import { allowsSleep } from './schedule.mjs'
import { workloadTotals } from './workload.mjs'

const hour=3600000,day=24*hour
const restBetween=8*hour
const dateOf=value=>new Date(value).toISOString().slice(0,10)
// Loads are compared over one week back and two ahead. In a single week an ordinary turn already looks uneven.
const daysBack=7,daysAhead=13
// Far more than the team: at least this many times its middle, more than one whole shift above it, because people cannot
// always be closer than that, and at least this many hours above it for every week that the team has shifts in.
export const timesUsual=1.5,extraPerWeek=4
// The middle of one or two people says nothing.
const fewestPeople=3

// Where one person has less than 8 hours between active items. "until" is the end of the later one.
export function shortRests(active,follows) {
  const found=[]
  let last=null
  for(const item of [...active].sort((a,b)=>a.start-b.start)){
    // Standby may start straight after the task it follows. Two activities on one day are not a lack of rest.
    const joined=last?.task&&item.task?.standby&&item.start===last.stop&&follows.get(item.task.id)===last.task.id
    if(last&&!joined&&(last.task||item.task)&&item.start-last.stop<restBetween)found.push({start:last.stop,stop:item.start,until:item.stop})
    if(!last||item.stop>last.stop)last=item
  }
  return found
}

// Limits that are passed from now on, soonest first: time on duty in one stretch, and rest between active shifts.
export function limitBreaks(workspace,context,team=null) {
  const now=Date.parse(workspace.moment()+'Z'),today=dateOf(now),found=[]
  for(const {limit,passed} of workspace.stretches(context,{team,from:today,after:now}).values())
    for(const {person,start,stop} of passed)found.push({kind:'stretch',person,start,stop,length:stop-start,limit})
  const people=new Map(workspace.roster(context).map(person=>[person.id,person]))
  const follows=new Map(workspace.tasks(context).map(task=>[task.id,task.follows_task_id])),active=new Map()
  const book=(id,item)=>{
    if(!people.has(id)||team!==null&&people.get(id).team_id!==team)return
    if(!active.has(id))active.set(id,[])
    active.get(id).push(item)
  }
  for(const {task,start,stop,people:assigned} of workspace.savedShifts(context,{team,from:dateOf(now-2*day)}))
    if(!allowsSleep(task))for(const {id} of assigned)book(id,{start,stop,task})
  for(const event of workspace.eventAssignments(context,dateOf(now-2*day),'9999-12-31'))
    book(event.id,{start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')})
  for(const [id,items] of active)for(const gap of shortRests(items,follows))
    if(gap.until>now)found.push({kind:'rest',person:people.get(id),start:gap.start,stop:gap.stop,length:Math.max(0,gap.stop-gap.start),limit:restBetween})
  return found.sort((a,b)=>a.start-b.start||b.length-a.length)
}

// Breaks that were not there before a change, or that became worse by it.
export function newBreaks(before,after) {
  const known=sameBreaks(after,before)
  return after.filter(item=>!known.has(item))
}
// Which earlier break each of these is. One that got worse, or that is mostly at another time, is a new one, and an
// earlier break stands for one break only.
export function sameBreaks(items,earlier) {
  const pairs=items.flatMap(item=>earlier.filter(old=>old.kind===item.kind&&old.person.id===item.person.id&&
    old.start<=item.stop&&old.stop>=item.start&&(item.kind==='rest'?item.length>=old.length:item.length<=old.length))
    .map(old=>({item,old,shared:Math.min(item.stop,old.stop)-Math.max(item.start,old.start)}))
    .filter(({shared})=>shared>=(item.stop-item.start)/2)).sort((a,b)=>b.shared-a.shared)
  const result=new Map(),used=new Set()
  for(const {item,old} of pairs)if(!result.has(item)&&!used.has(old)){result.set(item,old);used.add(old)}
  return result
}

export const middleOf=values=>{
  const sorted=[...values].sort((a,b)=>a-b),half=sorted.length>>1
  return sorted.length%2?sorted[half]:(sorted[half-1]+sorted[half])/2
}
export const farAbove=(hours,usual,extra)=>hours-usual>=extra&&hours>=usual*timesUsual

// What everyone in reach carries in the period, and what is usual in each team. A team of one or two has no usual load.
// Standby that allows sleep is not active work.
export function teamLoads(workspace,account,context,team=null) {
  const today=Date.parse(workspace.moment().slice(0,10)+'T00:00Z'),from=dateOf(today-daysBack*day),to=dateOf(today+daysAhead*day)
  const {entries,oneShift}=workloadTotals(workspace,account,context,from,to,team)
  const dates=Map.groupBy(workspace.savedShifts(context,{team:team?.id??null,from,end:to}),shift=>shift.task.team_id)
  // The smallest difference that counts, for each measure.
  function extraFor(id) {
    const days=(dates.get(id)||[]).map(shift=>Date.parse(shift.date)),most=oneShift.get(id)
    const weeks=days.length?Math.ceil((days.reduce((a,b)=>Math.max(a,b))-days.reduce((a,b)=>Math.min(a,b))+day)/(7*day)):3
    return Object.fromEntries(['active','night'].map(key=>[key,Math.max(extraPerWeek*weeks,(most?.[key]||0)+0.01)]))
  }
  const people=entries.filter(total=>total.assignable)
    .map(total=>({person:total.person,total:total.hours,active:total.hours-total.standby,night:total.night}))
  const teams=new Map()
  for(const [id,members] of Map.groupBy(people,({person})=>person.team_id))teams.set(id,{members,extra:extraFor(id),
    usual:members.length<fewestPeople?null:Object.fromEntries(['total','active','night'].map(key=>[key,middleOf(members.map(member=>member[key]))]))})
  return {from,to,people,teams}
}

// People whose active hours or active night hours are far above the middle of their team, the furthest first.
export function loadOutliers(workspace,account,context,team=null) {
  const {from,to,people,teams}=teamLoads(workspace,account,context,team),found=[]
  for(const {members,usual,extra} of teams.values())if(usual)for(const member of members){
    const measures=['night','active'].filter(key=>farAbove(member[key],usual[key],extra[key])).map(key=>({key,hours:member[key],usual:usual[key]}))
    if(measures.length)found.push({person:member.person,measures,hidden:member.total<=usual.total*1.1,
      extra:Math.max(...measures.map(({hours,usual})=>hours-usual))})
  }
  return {from,to,checked:people.filter(({person})=>person.role==='employee').length,found:found.sort((a,b)=>b.extra-a.extra)}
}
