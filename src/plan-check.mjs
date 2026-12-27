// Checks a finished plan before it is saved. It is written apart from the planner on purpose and shares no code with it,
// so that a mistake in the planner's own rules cannot also hide here. It reads only the finished assignments.
import { lastResortHours, usualOffHours, usualStretchHours } from './duty-settings.mjs'

const hour=3600000,day=24*hour
const longestActive=8*hour,restBetween=8*hour

// The unbroken stretches on duty of one person. A break shorter than "off" does not end a stretch.
function stretchesOf(items,off) {
  const found=[]
  for(const item of [...items].sort((a,b)=>a.start-b.start)){
    const last=found.at(-1)
    if(last&&item.start-last.stop<off){last.stop=Math.max(last.stop,item.stop);last.items.push(item)}
    else found.push({start:item.start,stop:item.stop,items:[item]})
  }
  return found
}

// The stretch and time off limits of each team that has standby with sleep in a rotation, from what the manager entered.
function dutyLimits(tasks) {
  const byId=new Map(tasks.map(task=>[task.id,task])),limits=new Map()
  for(const task of tasks){
    if(!task.standby||!task.sleep||!task.follows_task_id||!byId.has(task.follows_task_id))continue
    let first=task
    for(let steps=0;steps<tasks.length&&byId.has(first.follows_task_id);steps++)first=byId.get(first.follows_task_id)
    const known=limits.get(task.team_id)
    limits.set(task.team_id,{longest:Math.min(known?.longest??Infinity,(first.stretch_minutes||usualStretchHours*60)*60000),
      off:Math.max(known?.off??0,(first.off_minutes||usualOffHours*60)*60000)})
  }
  return limits
}

// "planned" are the shifts about to be saved and "started" the rows that stay as recorded.
// Returns every broken rule, or an empty list.
export function checkPlan({planned,started,tasks,people,absences,activities}) {
  const problems=[],add=(kind,shift,person)=>problems.push({kind,team:shift.task.team_id,task:shift.task.title,start:shift.start,person})
  const byTask=new Map(tasks.map(task=>[task.id,task])),teamOf=new Map(people.map(person=>[person.id,person.team_id]))
  const items=new Map()
  const book=(id,item)=>{if(!items.has(id))items.set(id,[]);items.get(id).push(item)}
  for(const row of started){
    const task=byTask.get(row.task_id)
    for(const id of row.people)book(id,{start:row.starts,stop:row.stops,task:task||{id:row.task_id},past:true})
  }
  for(const event of activities)book(event.id,{start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z'),activity:true})
  const startedByTask=Map.groupBy(started,row=>row.task_id),plannedByTask=Map.groupBy(planned,shift=>shift.task.id)
  for(const [id,shifts] of plannedByTask){
    const sorted=[...shifts].sort((a,b)=>a.start-b.start)
    const lastStarted=(startedByTask.get(id)||[]).reduce((stop,row)=>Math.max(stop,row.stops),-Infinity)
    sorted.forEach((shift,i)=>{
      // What has started is history. Nothing may be planned over it.
      if(shift.start<lastStarted)add('past',shift)
      if(i&&shift.start<sorted[i-1].stop)add('twice',shift)
    })
  }
  for(const shift of planned){
    const ids=shift.people.map(person=>person.id)
    if(new Set(ids).size!==ids.length||ids.length>shift.required||ids.length+shift.missing!==shift.required)add('count',shift)
    for(const id of ids){
      if(teamOf.get(id)!==shift.task.team_id)add('team',shift,id)
      // Leave without exact times is whole days, from midnight to midnight.
      if(absences.some(row=>row.account_id===id&&shift.start<(row.stops??Date.parse(row.end_date+'T00:00Z')+day)&&shift.stop>(row.starts??Date.parse(row.start_date+'T00:00Z'))))add('absent',shift,id)
      book(id,{start:shift.start,stop:shift.stop,task:byTask.get(shift.task.id)||shift.task,shift})
    }
  }
  const limits=dutyLimits(tasks)
  for(const [id,own] of items){
    if(!own.some(item=>item.shift))continue
    own.sort((a,b)=>a.start-b.start||a.stop-b.stop)
    let until=null
    for(const item of own){
      if(until&&item.start<until.stop&&(item.shift||until.shift))add('overlap',(item.shift||until.shift),id)
      if(!until||item.stop>until.stop)until=item
    }
    const active=own.filter(item=>!(item.task?.standby&&item.task.sleep))
    let length=0
    active.forEach((item,i)=>{
      const last=active[i-1],shift=item.shift||last?.shift
      const joined=last&&item.start===last.stop&&item.task?.standby&&item.task.follows_task_id===last.task?.id
      if(last&&shift&&!joined&&item.start-last.stop<restBetween)add('rest',shift,id)
      length=joined?length+item.stop-item.start:item.stop-item.start
      if(item.shift&&!item.shift.task.all_present&&length>longestActive)add('long',item.shift,id)
    })
    const limit=limits.get(teamOf.get(id))
    if(limit)for(const {start,stop,items} of stretchesOf(own,limit.off)){
      const shift=items.findLast(item=>item.shift)?.shift
      if(shift&&stop-start>Math.max(limit.longest,lastResortHours*hour))add('stretch',shift,id)
    }
  }
  return problems
}

const reasons={past:'שינוי במשמרת שכבר התחילה',twice:'משמרות חופפות באותה משימה',count:'מספר עובדים שגוי במשמרת',team:'עובד מצוות אחר',
  absent:'שיבוץ בזמן היעדרות מאושרת',overlap:'שיבוץ כפול של אותו אדם',rest:'פחות מ־8 שעות מנוחה בין משמרות פעילות',
  long:'יותר מ־8 שעות פעילות ברצף',stretch:`יותר מ־${lastResortHours} שעות ברצף`}

// The change needs a plan that was not made in advance. Nothing of it is saved.
export class PlanMissing extends Error {
  constructor(teams=[]) {
    super('A plan is missing')
    this.teams=teams
  }
}
export class PlanRefused extends Error {
  constructor(problems) {
    const kinds=[...new Set(problems.map(problem=>reasons[problem.kind]))]
    super(`השינוי לא נשמר והלוח נשאר כמו שהיה. הבדיקה שלפני השמירה מצאה: ${kinds.join(', ')}.`)
    this.problems=problems
  }
}
