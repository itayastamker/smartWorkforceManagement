import { Diary, addLoad, defaultCeilingMinutes, planCivilianShifts, rotationLinks } from './workspace-calendar.mjs'
import { balance, smallestGain } from './schedule-balance.mjs'

const hour=3600000
// How much fairer a trade must make a known plan for every shift it changes, in squared hours.
const calmGain=100
// The same for shifts of later weeks, where an even plan matters more than an unchanged one.
const laterGain=5
const keyOf=(task,start,stop)=>`${task}:${start}:${stop}`
export const missingHours=shifts=>shifts.reduce((sum,shift)=>sum+shift.missing*(shift.stop-shift.start),0)/hour
// An open place in an active task is always worse than any number of open places on standby.
const costOf=shift=>(shift.stop-shift.start)/hour*(shift.task.standby?1:10000)
export const openCost=shifts=>shifts.reduce((sum,shift)=>sum+shift.missing*costOf(shift),0)

// Improves a finished plan without breaking a rule: first fewer open places, then a more even load.
// All limits are counted in steps, not in time, so the same input always gives the same plan.
function improve({shifts,candidates,normalPool,reservations,rules,isAbsent,loadOf},{steps,known,settled}) {
  const {conflicts,clashes,resting,follows}=rules
  const team=[...candidates.values()].flat().filter(({person})=>normalPool.has(person.id))
  const booked=new Map(team.map(({person})=>[person.id,new Diary()]))
  const byId=new Map(team.map(candidate=>[candidate.person.id,candidate]))
  const movable=shift=>!shift.pinned&&!shift.task.all_present
  // Activities, started shifts and manual choices stay where they are.
  for(const [id,items] of reservations)for(const item of items)if(!item.people)booked.get(id)?.add(item)
  for(const shift of shifts)for(const {id} of shift.people)booked.get(id)?.add(shift)
  let left=steps

  const fits=(id,run)=>run.every(shift=>{left--;return !isAbsent(byId.get(id).person,shift.date)&&!clashes(booked.get(id),shift)})
  const add=(id,run)=>{
    const candidate=byId.get(id)
    for(const shift of run){
      booked.get(id).add(shift)
      shift.people.push(candidate.person)
      addLoad(candidate.load,loadOf(shift))
    }
  }
  const remove=(id,run)=>{
    const candidate=byId.get(id),items=booked.get(id)
    for(const shift of run){
      items.delete(shift)
      shift.people.splice(shift.people.findIndex(person=>person.id===id),1)
      addLoad(candidate.load,loadOf(shift),-1)
    }
  }
  // The shifts of one round through a rotation. They move together.
  const runOf=(id,shift)=>{
    const run=[shift]
    for(let grown=true;grown;){
      grown=false
      for(const other of booked.get(id).near({start:run[0].start,stop:run.at(-1).stop},0)){
        if(run.includes(other)||!run.some(item=>follows(item,other)||follows(other,item)))continue
        run.push(other)
        run.sort((a,b)=>a.start-b.start)
        grown=true
        break
      }
    }
    return run
  }
  const length=run=>run.reduce((sum,shift)=>sum+shift.stop-shift.start,0)
  const cost=run=>run.reduce((sum,shift)=>sum+costOf(shift),0)
  const byLoad=()=>[...team].sort((a,b)=>a.load.minutes-b.load.minutes||a.person.id.localeCompare(b.person.id)).map(({person})=>person.id)

  // Finds someone for these shifts. When nobody is free, a person may hand their own shifts to others first.
  // An exchange may leave a less important place open than the one it fills, up to the given allowance.
  function place(run,depth,visited,allowance,undo) {
    if(left<0)return null
    const order=byLoad().filter(id=>!visited.has(id))
    const free=order.find(id=>fits(id,run))
    if(free!==undefined){
      add(free,run)
      undo.push(()=>remove(free,run))
      return 0
    }
    if(depth)for(const id of order){
      if(left<0)break
      if(run.some(shift=>isAbsent(byId.get(id).person,shift.date)))continue
      const blocking=[...booked.get(id).near({start:run[0].start,stop:run.at(-1).stop})].filter(other=>run.some(shift=>conflicts(shift,other)))
      if(!blocking.length||!blocking.every(other=>other.people&&movable(other)))continue
      const runs=[]
      // Whole rounds first, because a round may already hold the standby that is also in the way.
      for(const other of blocking.sort((a,b)=>resting(a)-resting(b)))if(!runs.some(items=>items.includes(other)))runs.push(resting(other)?[other]:runOf(id,other))
      if(runs.length>2||!runs.flat().every(other=>other.people&&movable(other)))continue
      const mark=undo.length
      for(const items of runs){remove(id,items);undo.push(()=>add(id,items))}
      let open=0
      if(fits(id,run)){
        add(id,run)
        undo.push(()=>remove(id,run))
        const seen=new Set([...visited,id])
        for(const items of runs){
          const rest=place(items,depth-1,seen,allowance-open,undo)
          open=rest===null?Infinity:open+rest
          if(open>=allowance)break
        }
        if(open<allowance)return open
      }
      while(undo.length>mark)undo.pop()()
    }
    if(run.length>1){
      const mark=undo.length
      let open=0
      for(const shift of run){
        const rest=place([shift],0,visited,allowance-open,undo)
        open=rest===null?Infinity:open+rest
        if(open>=allowance)break
      }
      if(open<allowance)return open
      while(undo.length>mark)undo.pop()()
    }
    return cost(run)<allowance?cost(run):null
  }

  const openPlaces=shift=>shift.required-shift.people.length
  const byImportance=[...shifts].sort((a,b)=>Boolean(a.task.standby)-Boolean(b.task.standby)||a.start-b.start)
  for(let changed=true;changed&&left>0;){
    changed=false
    for(const shift of byImportance){
      if(!movable(shift))continue
      while(openPlaces(shift)>0&&left>0){
        const undo=[],before=cost([shift])
        let filled=false
        for(const depth of [0,1,2]){
          const open=place([shift],depth,new Set(),before,undo)
          if(open!==null&&open<before){filled=true;break}
          while(undo.length)undo.pop()()
        }
        if(!filled)break
        changed=true
      }
    }
  }

  const {gainOf,sizeOf,totals,trades}=balance({items:shifts.filter(movable),loadOf,rules})
  function tradeBetween(a,b,price,even) {
    const found=trades([...booked.get(a)],[...booked.get(b)],totals(byId.get(a).load),totals(byId.get(b).load),{
      allowed:(item,fromFirst)=>Boolean(item.people)&&movable(item)&&!isAbsent(byId.get(fromFirst?b:a).person,item.date),
      price:(item,fromFirst)=>fromFirst?price(item,a,b):price(item,b,a),
      even,
      spend:amount=>(left-=amount)>0
    })
    for(const {mine,theirs} of found){remove(a,mine);remove(b,theirs);add(a,theirs);add(b,mine)}
    return found.length>0
  }
  function tradeAll(price,even=true) {
    let any=false
    for(let changed=true;changed&&left>0;){
      changed=false
      for(let i=0;i<team.length;i++)for(let j=i+1;j<team.length&&left>0;j++)
        if(tradeBetween(team[i].person.id,team[j].person.id,price,even))any=changed=true
    }
    return any
  }
  const before=new Map(shifts.map(shift=>[shift,known.get(keyOf(shift.task.id,shift.start,shift.stop))||[]]))
  const had=(id,shift)=>before.get(shift)?.includes(id)?1:0
  left=Math.max(left,steps/2)
  // Return people to the shifts they had, so the new plan is as close as possible to the one everybody knows.
  if(known.size)tradeAll((item,own,other)=>had(own,item)-had(other,item),false)

  // People already count on the shifts of the week under way, so those change only for a real difference.
  const price=(item,own)=>had(own,item)*(item.start<settled?calmGain:laterGain)
  // Moves work from the busiest people to the least busy.
  function moveAll() {
    let any=false
    for(let changed=true;changed&&left>0;){
      changed=false
      const order=byLoad()
      search:for(const high of order.toReversed())for(const low of order){
        if(byId.get(high).load.minutes<=byId.get(low).load.minutes)break
        const seen=new Set()
        for(const shift of [...booked.get(high)].sort((a,b)=>a.start-b.start)){
          if(seen.has(shift)||left<0)continue
          const run=runOf(high,shift)
          for(const item of run)seen.add(item)
          if(!run.every(item=>item.people&&movable(item))||!fits(low,run))continue
          if(gainOf(totals(byId.get(low).load),totals(byId.get(high).load),sizeOf(run))<smallestGain+run.reduce((sum,item)=>sum+price(item,high),0))continue
          remove(high,run)
          add(low,run)
          any=changed=true
          break search
        }
      }
    }
    return any
  }
  left=Math.max(left,0)+steps/2
  moveAll()
  while(tradeAll(price)&&moveAll()&&left>0);
  for(const shift of shifts){
    shift.missing=shift.required-shift.people.length
    // A fixed order, so that the same people are always the same plan.
    shift.people.sort((a,b)=>a.id.localeCompare(b.id))
  }
}

// The shift lengths to try for an automatic task. A rotation uses lengths that divide the day evenly, so rounds stay regular.
function lengthsFor(task,first) {
  const ceiling=task.ceiling_minutes||defaultCeilingMinutes
  if(first)return [480,360,240,180,160,120].filter(minutes=>minutes<=ceiling)
  return Array.from({length:Math.floor(ceiling/30)-3},(_,i)=>Math.floor(ceiling/30)*30-i*30)
}

const rowsOf=shifts=>new Map(shifts.map(shift=>[keyOf(shift.task.id,shift.start,shift.stop),shift.people.map(person=>person.id)]))
const steps=150000

function planTeam(tasks,people,absences,end,overrides,events,locked,previous,{quick,settled}) {
  const known=new Map(previous.map(row=>[keyOf(row.task_id,row.starts,row.stops),row.people]))
  const changes=shifts=>{
    const now=rowsOf(shifts)
    return previous.reduce((sum,row)=>sum+row.people.filter(id=>!now.get(keyOf(row.task_id,row.starts,row.stops))?.includes(id)).length,0)
  }
  const run=({lengths=new Map(),previous=null,hold,budget=steps,activeFirst=false})=>{
    const items=lengths.size?tasks.map(task=>lengths.has(task.id)?{...task,max_shift_minutes:lengths.get(task.id)}:task):tasks
    const shifts=planCivilianShifts(items,people,absences,end,overrides,events,locked,
      {previous,hold,activeFirst,improve:context=>improve(context,{steps:budget,known,settled})})
    return {shifts,lengths,missing:openCost(shifts)}
  }
  const fewer=(plan,than)=>plan.missing<than.missing-1e-6
  const links=rotationLinks(tasks)
  const automatic=tasks.filter(task=>task.headcount&&!task.all_present&&!task.max_shift_minutes&&!links.has(task.id))
  // Very long schedules try fewer alternatives.
  const attemptsFor=plan=>Math.min(40,Math.floor(20000/Math.max(1,plan.shifts.length)))
  if(quick)return run({budget:steps/8}).shifts
  if(!known.size)return search(run({}))

  // Shift lengths chosen earlier are kept, so the shifts people already know stay in place.
  const used=new Map()
  for(const task of automatic){
    const longest=Math.max(0,...previous.filter(row=>row.task_id===task.id).map(row=>(row.stops-row.starts)/60000))
    if(longest>=60&&longest<=(task.ceiling_minutes||defaultCeilingMinutes))used.set(task.id,longest)
  }
  const all=()=>true
  const matching=plan=>plan.shifts.reduce((sum,shift)=>sum+known.has(keyOf(shift.task.id,shift.start,shift.stop)),0)
  let steady=run({previous:known,hold:all})
  if(used.size&&matching(steady)<known.size){
    const kept=run({lengths:used,previous:known,hold:all})
    if(matching(kept)>matching(steady))steady=kept
  }
  const {lengths}=steady
  if(!steady.missing){
    // A new or changed order can leave old assignments in the way of going straight on to the next task.
    if(brokenRounds(steady.shifts)<=0.05)return steady.shifts
    const fresh=run({lengths})
    return fewer(steady,fresh)||brokenRounds(fresh.shifts)>=brokenRounds(steady.shifts)?steady.shifts:fresh.shifts
  }
  // Release only the shifts around the open places first, then everything.
  let best=steady
  for(const days of [1,2]){
    const open=steady.shifts.filter(shift=>shift.missing).map(shift=>shift.start)
    const plan=run({lengths,previous:known,hold:shift=>!open.some(start=>Math.abs(start-shift.start)<days*24*hour)})
    if(!plan.missing)return plan.shifts
    if(fewer(plan,best))best=plan
  }
  const free=[run({lengths,previous:known}),run({lengths})].reduce((a,b)=>fewer(b,a)||!fewer(a,b)&&changes(b.shifts)<changes(a.shifts)?b:a)
  return search(fewer(free,best)?free:best)

  // The share of people who finish a task and do not go on to the one after it, although it needs them.
  function brokenRounds(shifts) {
    const starting=new Map(shifts.map(shift=>[shift.task.id+':'+shift.start,shift]))
    let due=0,broken=0
    for(const [next,before] of links)for(const shift of shifts){
      const after=shift.task.id===before&&starting.get(next+':'+shift.stop)
      if(!after)continue
      const expected=Math.min(shift.people.length,after.required)
      due+=expected
      broken+=expected-Math.min(expected,shift.people.filter(person=>after.people.includes(person)).length)
    }
    return due?broken/due:0
  }

  // Tries other shift lengths under the ceiling, one task at a time, while places are open.
  function search(best) {
    if(best.shifts.some(shift=>shift.missing&&!shift.task.standby)&&tasks.some(task=>task.standby)){
      const plan=run({lengths:best.lengths,activeFirst:true})
      if(fewer(plan,best))best=plan
    }
    let attempts=attemptsFor(best)
    for(const task of automatic)for(const minutes of lengthsFor(task,[...links.values()].includes(task.id))){
      if(!best.missing||attempts--<=0)return best.shifts
      const plan=run({lengths:new Map(best.lengths).set(task.id,minutes),budget:steps/4})
      if(fewer(plan,best))best=plan
    }
    return best.shifts
  }
}

// Plans every team on its own. The plan leaves as few places open as it can find, then divides the work evenly,
// and keeps the assignments in "previous" unless changing them fills a place or corrects a real difference in load.
// Shifts that start before "settled" change least, because their week is already under way.
// A quick plan starts from nothing and does not try other shift lengths. It is enough to compare staffing options.
export function planShifts(tasks,people,absences,end,overrides=[],events=[],locked=[],previous=[],{quick=false,settled=Infinity}={}) {
  const teams=[...new Set(tasks.map(task=>task.team_id))]
  return teams.flatMap(team=>{
    const own=tasks.filter(task=>task.team_id===team),ids=new Set(own.map(task=>task.id))
    return planTeam(own,people.filter(person=>person.team_id===team),absences,end,overrides,events,locked,
      previous.filter(row=>ids.has(row.task_id)),{quick,settled})
  }).sort((a,b)=>a.start-b.start||a.task.id-b.task.id)
}
