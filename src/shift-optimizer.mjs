import { Diary, defaultCeilingMinutes, planCivilianShifts, rotationLinks } from './workspace-calendar.mjs'

const hour=3600000
// How much fairer a trade must make a known plan for every shift it changes, in squared hours.
const calmGain=40
const keyOf=(task,start,stop)=>`${task}:${start}:${stop}`
export const missingHours=shifts=>shifts.reduce((sum,shift)=>sum+shift.missing*(shift.stop-shift.start),0)/hour

// Improves a finished plan without breaking a rule: first fewer open places, then a more even load.
// All limits are counted in steps, not in time, so the same input always gives the same plan.
function improve({shifts,candidates,normalPool,reservations,conflicts,clashes,isAbsent,leads},{calm,steps,known}) {
  const team=[...candidates.values()].flat().filter(({person})=>normalPool.has(person.id))
  const booked=new Map(team.map(({person})=>[person.id,new Diary()]))
  const byId=new Map(team.map(candidate=>[candidate.person.id,candidate]))
  const movable=shift=>!shift.pinned&&!shift.task.all_present
  // Activities, started shifts and manual choices stay where they are.
  for(const [id,items] of reservations)for(const item of items)if(!item.people)booked.get(id)?.add(item)
  for(const shift of shifts)for(const {id} of shift.people)booked.get(id)?.add(shift)
  let left=steps

  const fits=(id,run)=>run.every(shift=>{left--;return !isAbsent(byId.get(id).person,shift.date)&&!clashes(booked.get(id).near(shift),shift)})
  const add=(id,run)=>{
    const candidate=byId.get(id)
    for(const shift of run){
      booked.get(id).add(shift)
      shift.people.push(candidate.person)
      candidate.minutes+=(shift.stop-shift.start)/60000
      candidate.night+=shift.night/60000
      if(leads(shift.task.id))candidate.lead+=(shift.stop-shift.start)/60000
    }
  }
  const remove=(id,run)=>{
    const candidate=byId.get(id),items=booked.get(id)
    for(const shift of run){
      items.delete(shift)
      shift.people.splice(shift.people.findIndex(person=>person.id===id),1)
      candidate.minutes-=(shift.stop-shift.start)/60000
      candidate.night-=shift.night/60000
      if(leads(shift.task.id))candidate.lead-=(shift.stop-shift.start)/60000
    }
  }
  // The shifts a person works one after another without a break around this one. They move together.
  const runOf=(id,shift)=>{
    const run=[shift]
    for(let grown=true;grown;){
      grown=false
      for(const other of booked.get(id).near({start:run[0].start,stop:run.at(-1).stop},0)){
        if(run.includes(other)||!run.some(item=>item.start===other.stop||other.start===item.stop))continue
        run.push(other)
        run.sort((a,b)=>a.start-b.start)
        grown=true
        break
      }
    }
    return run
  }
  const length=run=>run.reduce((sum,shift)=>sum+shift.stop-shift.start,0)
  const byLoad=()=>[...team].sort((a,b)=>a.minutes-b.minutes||a.person.id.localeCompare(b.person.id)).map(({person})=>person.id)

  // Finds someone for these shifts. When nobody is free, a person may hand their own shifts to others first.
  // An exchange may leave a shorter place open than the one it fills, up to the given allowance.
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
      for(const other of blocking)if(!runs.some(items=>items.includes(other)))runs.push(runOf(id,other))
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
    return length(run)<allowance?length(run):null
  }

  const openPlaces=shift=>shift.required-shift.people.length
  for(let changed=true;changed&&left>0;){
    changed=false
    for(const shift of shifts){
      if(!movable(shift))continue
      while(openPlaces(shift)>0&&left>0){
        const undo=[],before=length([shift])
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

  const weight=({minutes,night,lead})=>(minutes/60)**2+(night/60)**2+(lead/60)**2
  // Two people who trade everything between two moments leave the same places filled.
  // "worthwhile" sees each possible trade after it is made and decides if it stays.
  function tradeBetween(a,b,worthwhile) {
    const items=[...[...booked.get(a)].map(item=>({item,own:a,other:b})),...[...booked.get(b)].map(item=>({item,own:b,other:a}))]
      .sort((x,y)=>x.item.start-y.item.start)
    left-=items.length
    const last={[a]:null,[b]:null},next={[a]:[],[b]:[]}
    for(const {item,own} of items)next[own].push(item)
    let part=[],changed=false
    const trade=()=>{
      if(part.every(({item,other})=>item.people&&movable(item)&&!isAbsent(byId.get(other).person,item.date))){
        const mine=part.filter(({own})=>own===a).map(({item})=>item),theirs=part.filter(({own})=>own===b).map(({item})=>item)
        const before=weight(byId.get(a))+weight(byId.get(b))
        remove(a,mine);remove(b,theirs);add(a,theirs);add(b,mine)
        const gain=before-weight(byId.get(a))-weight(byId.get(b))
        if(worthwhile(part,gain))changed=true
        else{remove(a,theirs);remove(b,mine);add(a,mine);add(b,theirs)}
      }
      part=[]
    }
    for(const entry of items){
      // The two can switch here when each has enough rest before what the other does next.
      const free=(from,to)=>!last[from]||!next[to][0]||!conflicts(last[from],next[to][0])
      if(part.length&&free(a,b)&&free(b,a))trade()
      part.push(entry)
      next[entry.own].shift()
      if(!last[entry.own]||entry.item.stop>last[entry.own].stop)last[entry.own]=entry.item
    }
    trade()
    return changed
  }
  function tradeAll(worthwhile) {
    left=Math.max(left,steps/2)
    for(let changed=true;changed&&left>0;){
      changed=false
      for(let i=0;i<team.length;i++)for(let j=i+1;j<team.length&&left>0;j++)
        if(tradeBetween(team[i].person.id,team[j].person.id,worthwhile))changed=true
    }
  }
  // Return people to the shifts they had, so the new plan is as close as possible to the one everybody knows.
  const had=(id,shift)=>known.get(keyOf(shift.task.id,shift.start,shift.stop))?.includes(id)?1:0
  if(known.size)tradeAll(part=>part.reduce((sum,{item,own,other})=>sum+had(other,item)-had(own,item),0)>0)

  // Moves work from the busiest people to the least busy. A plan people already know changes only for a real difference.
  const gainOf=(a,b,change)=>{
    const before=weight(byId.get(a))+weight(byId.get(b))
    change()
    return before-weight(byId.get(a))-weight(byId.get(b))
  }
  left=Math.min(steps,Math.max(left,0)+steps/2)
  for(let changed=true;changed&&left>0;){
    changed=false
    const order=byLoad()
    search:for(const high of order.toReversed())for(const low of order){
      if(byId.get(high).minutes<=byId.get(low).minutes)break
      const seen=new Set()
      for(const shift of [...booked.get(high)].sort((a,b)=>a.start-b.start)){
        if(seen.has(shift)||left<0)continue
        const run=runOf(high,shift)
        for(const item of run)seen.add(item)
        if(!run.every(item=>item.people&&movable(item))||!fits(low,run))continue
        const size=(length(run)/hour)**2
        const gain=gainOf(high,low,()=>{remove(high,run);add(low,run)})
        if(gain>=(calm?Math.max(2*size,128):size/2)){changed=true;break search}
        remove(low,run)
        add(high,run)
      }
    }
  }
  tradeAll((part,gain)=>gain>=(calm?calmGain*part.length:16))
  for(const shift of shifts)shift.missing=shift.required-shift.people.length
}

const lengthsUnder=ceiling=>Array.from({length:Math.floor(ceiling/30)-3},(_,i)=>Math.floor(ceiling/30)*30-i*30)

const rowsOf=shifts=>new Map(shifts.map(shift=>[keyOf(shift.task.id,shift.start,shift.stop),shift.people.map(person=>person.id)]))
const steps=400000

function planTeam(tasks,people,absences,end,overrides,events,locked,previous,quick) {
  const known=new Map(previous.map(row=>[keyOf(row.task_id,row.starts,row.stops),row.people]))
  const changes=shifts=>{
    const now=rowsOf(shifts)
    return previous.reduce((sum,row)=>sum+row.people.filter(id=>!now.get(keyOf(row.task_id,row.starts,row.stops))?.includes(id)).length,0)
  }
  const run=({lengths=new Map(),previous=null,hold,budget=steps})=>{
    const items=lengths.size?tasks.map(task=>lengths.has(task.id)?{...task,max_shift_minutes:lengths.get(task.id)}:task):tasks
    const shifts=planCivilianShifts(items,people,absences,end,overrides,events,locked,
      {previous,hold,improve:context=>improve(context,{calm:Boolean(previous),steps:budget,known})})
    return {shifts,lengths,missing:missingHours(shifts)}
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
  if(!steady.missing)return steady.shifts
  const {lengths}=steady
  const free=[run({lengths,previous:known}),run({lengths})].reduce((a,b)=>fewer(b,a)||!fewer(a,b)&&changes(b.shifts)<changes(a.shifts)?b:a)
  const settled=fewer(free,steady)?free:steady
  return search(settled)

  // Tries other shift lengths under the ceiling, one task at a time, while places are open.
  function search(best) {
    let attempts=attemptsFor(best)
    for(const task of automatic)for(const minutes of lengthsUnder(task.ceiling_minutes||defaultCeilingMinutes)){
      if(!best.missing||attempts--<=0)return best.shifts
      const plan=run({lengths:new Map(best.lengths).set(task.id,minutes),budget:steps/4})
      if(fewer(plan,best))best=plan
    }
    return best.shifts
  }
}

// Plans every team on its own. The plan leaves as few places open as it can find, then divides the work evenly,
// and keeps the assignments in "previous" unless changing them fills a place or corrects a real difference in load.
// A quick plan starts from nothing and does not try other shift lengths. It is enough to compare staffing options.
export function planShifts(tasks,people,absences,end,overrides=[],events=[],locked=[],previous=[],{quick=false}={}) {
  const teams=[...new Set(tasks.map(task=>task.team_id))]
  return teams.flatMap(team=>{
    const own=tasks.filter(task=>task.team_id===team),ids=new Set(own.map(task=>task.id))
    return planTeam(own,people.filter(person=>person.team_id===team),absences,end,overrides,events,locked,
      previous.filter(row=>ids.has(row.task_id)),quick)
  }).sort((a,b)=>a.start-b.start||a.task.id-b.task.id)
}
