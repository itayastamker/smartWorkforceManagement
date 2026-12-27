// What a commander should notice in the workload without reading every table: limits that are passed, and people who
// carry far more than their own team. Teams do different tasks, so nobody is compared with another team.
import { allowsSleep, workloadTotals } from './workspace-calendar.mjs'

const hour=3600000,day=24*hour
const restBetween=8*hour
const dateOf=value=>new Date(value).toISOString().slice(0,10)
// Loads are compared over one week back and two ahead. In a single week an ordinary turn already looks uneven.
const daysBack=7,daysAhead=13
// Far more than the team: at least this many hours above its middle, and at least this many times the middle.
const extraHours=12,timesUsual=1.5
// The middle of one or two people says nothing.
const fewestPeople=3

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
  for(const [id,items] of active){
    items.sort((a,b)=>a.start-b.start)
    let last=null
    for(const item of items){
      // Standby may start straight after the task it follows. Two activities on one day are not a lack of rest.
      const joined=last?.task&&item.task?.standby&&item.start===last.stop&&follows.get(item.task.id)===last.task.id
      if(last&&!joined&&(last.task||item.task)&&item.stop>now&&item.start-last.stop<restBetween)
        found.push({kind:'rest',person:people.get(id),start:last.stop,stop:item.start,length:Math.max(0,item.start-last.stop),limit:restBetween})
      if(!last||item.stop>last.stop)last=item
    }
  }
  return found.sort((a,b)=>a.start-b.start||b.length-a.length)
}

// Breaks that were not there before a change, or that became worse by it.
export function newBreaks(before,after) {
  const worse=(a,b)=>a.kind==='rest'?a.length<b.length:a.length>b.length
  return after.filter(item=>!before.some(old=>old.kind===item.kind&&old.person.id===item.person.id&&
    old.start<=item.stop&&old.stop>=item.start&&!worse(item,old)))
}

// People whose active hours or active night hours are far above the middle of their team, the furthest first.
// Standby that allows sleep is not active work.
export function loadOutliers(workspace,account,context,team=null) {
  const today=Date.parse(workspace.moment().slice(0,10)+'T00:00Z'),from=dateOf(today-daysBack*day),to=dateOf(today+daysAhead*day)
  const {entries}=workloadTotals(workspace,account,context,from,to,team),found=[]
  const people=entries.filter(total=>total.assignable).map(total=>({person:total.person,total:total.hours,active:total.hours-total.standby,night:total.night}))
  for(const members of Map.groupBy(people,({person})=>person.team_id).values()){
    if(members.length<fewestPeople)continue
    const middle=key=>{
      const sorted=members.map(member=>member[key]).sort((a,b)=>a-b),half=sorted.length>>1
      return sorted.length%2?sorted[half]:(sorted[half-1]+sorted[half])/2
    }
    const usual={total:middle('total'),active:middle('active'),night:middle('night')}
    for(const member of members){
      const measures=['night','active'].filter(key=>member[key]-usual[key]>=extraHours&&member[key]>=usual[key]*timesUsual)
        .map(key=>({key,hours:member[key],usual:usual[key]}))
      if(measures.length)found.push({person:member.person,measures,hidden:member.total<=usual.total*1.1,
        extra:Math.max(...measures.map(({hours,usual})=>hours-usual))})
    }
  }
  return {from,to,checked:people.filter(({person})=>person.role==='employee').length,found:found.sort((a,b)=>b.extra-a.extra)}
}
