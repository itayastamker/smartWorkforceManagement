import { Diary, absenceSpan, addLoad, allowsSleep, defaultCeilingMinutes, longestStretchMinutes, nightMs, planCivilianShifts, rotationLinks, staffingPool, stretchLimits } from './schedule.mjs'
import { stretchesOf } from './duty-stretch.mjs'
import { balance, smallestGain } from './schedule-balance.mjs'
import { evenOut, roughly } from './even-plan.mjs'

const hour=3600000
// How much fairer a trade must make a known plan for every shift it changes, in squared hours.
const calmGain=600
// The same for shifts that start within a day.
const soonGain=3000
// The same for shifts of later weeks, where an even plan matters more than an unchanged one.
const laterGain=20
const weekOf=value=>{
  const midnight=Math.floor(value/(24*hour))*24*hour
  return midnight-new Date(midnight).getUTCDay()*24*hour
}
const keyOf=(task,start,stop)=>`${task}:${start}:${stop}`
export const missingHours=shifts=>shifts.reduce((sum,shift)=>sum+shift.missing*(shift.stop-shift.start),0)/hour
// An open place in an active task is always worse than any number of open places on standby.
const costOf=shift=>(shift.stop-shift.start)/hour*(shift.task.standby?1:10000)
// Places that a manual choice left empty are not the planner's to fill.
const openIn=shift=>shift.missing-(shift.empty||0)
export const openCost=shifts=>shifts.reduce((sum,shift)=>sum+shift.missing*costOf(shift),0)

// Improves a finished plan without breaking a rule: first fewer open places, then a more even load.
// All limits are counted in steps, not in time, so the same input always gives the same plan.
function improve({shifts,candidates,normalPool,reservations,rules,isAbsent,loadOf},{steps,known,settled,soon,relax,deep=false,effort,mix=1}) {
  const {clashes,inTheWay,limits,resting,follows,conflicts}=rules
  const team=[...candidates.values()].flat().filter(({person})=>normalPool.has(person.id))
  const booked=new Map(team.map(({person})=>[person.id,new Diary()]))
  const byId=new Map(team.map(candidate=>[candidate.person.id,candidate]))
  const movable=shift=>!shift.pinned&&!shift.task.all_present
  // Activities, started shifts and manual choices stay where they are.
  for(const [id,items] of reservations)for(const item of items)if(!item.people)booked.get(id)?.add(item)
  for(const shift of shifts)for(const {id} of shift.people)booked.get(id)?.add(shift)
  const before=new Map(shifts.map(shift=>[shift,known.get(keyOf(shift.task.id,shift.start,shift.stop))||[]]))
  const had=(id,shift)=>before.get(shift)?.includes(id)?1:0
  let left=steps

  let longest=limits?.longest
  function fits(id,run) {
    const {person}=byId.get(id),items=booked.get(id),added=[]
    // Shifts that are taken together are checked together, because they can form one long stretch.
    const possible=run.every(shift=>{
      left--
      effort.work++
      if(isAbsent(person,shift)||clashes(items,shift,longest))return false
      if(run.length>1){items.add(shift);added.push(shift)}
      return true
    })
    for(const shift of added)items.delete(shift)
    return possible
  }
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

  // The shifts this person could hand to others to make room for these, as whole rounds and one by one.
  function handovers(id,run) {
    effort.work+=3
    const choices=run.length===1?inTheWay(booked.get(id),run[0],longest):[[...new Set(run.flatMap(shift=>inTheWay(booked.get(id),shift,longest)[0]||[]))]]
    const found=[]
    for(const choice of choices){
      const blocking=choice.filter(other=>!run.includes(other))
      if(!blocking.length||!blocking.every(other=>other.people&&movable(other)))continue
      const runs=[]
      // Whole rounds first, because a round may already hold the standby that is also in the way.
      for(const other of blocking.sort((a,b)=>resting(a)-resting(b)))if(!runs.some(items=>items.includes(other)))runs.push(resting(other)?[other]:runOf(id,other))
      if(runs.length<=2&&runs.flat().every(other=>other.people&&movable(other)))found.push(runs)
      if(limits&&runs.some(items=>items.length>1)&&blocking.length<=2)found.push(blocking.map(other=>[other]))
    }
    return found
  }

  // Finds someone for these shifts. When nobody is free, a person may hand their own shifts to others first.
  // An exchange may leave a less important place open than the one it fills, up to the given allowance.
  function place(run,depth,visited,allowance,undo) {
    if(left<0)return null
    effort.work+=team.length/8
    const order=byLoad().filter(id=>!visited.has(id))
    const free=order.find(id=>fits(id,run))
    if(free!==undefined){
      add(free,run)
      undo.push(()=>remove(free,run))
      return 0
    }
    if(depth)for(const id of order){
      if(left<0)break
      if(run.some(shift=>isAbsent(byId.get(id).person,shift)))continue
      for(const runs of handovers(id,run)){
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

  // Passes open shifts on: someone takes one and leaves another open, and so on around the same days, until shifts come up
  // that somebody can simply take. The choices are mixed, but always in the same way. Returns what was done.
  let seed=mix
  function pick(list) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return list[Math.floor(seed/2**32*list.length)]
  }
  const ids=team.map(({person})=>person.id)
  // The people who are not away during a shift. Leave does not change while a plan is made.
  const presentAt=new Map()
  function present(shift) {
    if(!presentAt.has(shift))presentAt.set(shift,ids.filter(id=>!isAbsent(byId.get(id).person,shift)))
    return presentAt.get(shift)
  }
  const takes=(id,shift)=>{
    effort.work++
    return !clashes(booked.get(id),shift,longest)
  }
  function passOn(open,length,around,done,first) {
    const near=other=>Math.abs(other.start-around)<=passOnDays*24*hour
    const change=(act,id,items)=>{
      act(id,items)
      done.push([act,id,items])
    }
    for(let step=0;step<length&&open.length;step++){
      effort.left--
      const [next]=open,free=step||!first?present(next).find(id=>takes(id,next)):takes(first,next)?first:undefined
      if(free!==undefined){
        change(add,free,[next])
        open=open.slice(1)
        continue
      }
      const id=!step&&first||pick(present(next))
      // Everyone is away during this shift, so nobody can pass anything on for it.
      if(id===undefined)break
      const runs=pick(handovers(id,[next]).filter(runs=>runs.flat().length+open.length<=4&&runs.flat().every(near)))
      if(!runs)continue
      const given=runs.flat()
      remove(id,given)
      const possible=takes(id,next)
      add(id,given)
      if(!possible)continue
      change(remove,id,given)
      change(add,id,[next])
      open=[...open.slice(1),...given].sort((a,b)=>costOf(b)-costOf(a)||a.start-b.start)
    }
    return open
  }
  const takeBack=done=>{for(const [act,id,items] of done.toReversed())(act===add?remove:add)(id,items)}
  const passed=id=>limits?stretchesOf([...booked.get(id)],limits.least).filter(({start,stop})=>stop-start>limits.longest).length:0
  // Known shifts that people lost, and how many more stretches pass the usual limit. "was" holds the stretches from before.
  const priceOf=(done,was)=>done.reduce((sum,[act,id,items])=>sum+items.reduce((lost,item)=>lost+had(id,item),0)*(act===remove?1:-1),0)+
    longerStretch*[...new Set(done.map(([,id])=>id))].reduce((sum,id)=>sum+passed(id)-was.get(id),0)

  // The last way to fill a place. Short chains first, because they change the fewest people, and of those the cheapest.
  function fillByChain(shift,allowance) {
    const budget=left,was=new Map(ids.map(id=>[id,passed(id)]))
    left=Infinity
    let best=null
    for(const length of chainLengths){
      for(let round=0;round<chainSteps/length&&effort.left>0;round++){
        const done=[],open=cost(passOn([shift],length,shift.start,done))
        if(open<allowance&&(!best||open<=best.open)){
          const price=priceOf(done,was)
          if(!best||open<best.open||price<best.price)best={open,price,done}
        }
        takeBack(done)
      }
      if(best)break
    }
    left=budget
    if(!best)return null
    for(const [act,id,items] of best.done)act(id,items)
    return best.open
  }
  // Gives people their known shifts back where a chain can close without a new open place, and shortens long stretches.
  function undoByChain() {
    // Who had this shift, could still do it and lost it.
    const gone=shift=>before.get(shift).filter(id=>present(shift).includes(id)&&!shift.people.some(person=>person.id===id))
    let lost=null
    const budget=left,was=new Map(ids.map(id=>[id,passed(id)]))
    left=Infinity
    for(let round=0;round<undoRounds&&effort.left>0;round++){
      lost??=shifts.filter(shift=>movable(shift)&&shift.people.some(({id})=>!had(id,shift))&&gone(shift).length)
      if(!lost.length)break
      const shift=pick(lost),out=pick(shift.people.filter(({id})=>!had(id,shift))).id,back=pick(gone(shift))
      const done=[[remove,out,[shift]]]
      remove(out,[shift])
      const open=passOn([shift],undoLength,shift.start,done,back)
      if(!open.length&&priceOf(done,was)<0){
        for(const [,id] of done)was.set(id,passed(id))
        lost=null
      }
      else takeBack(done)
    }
    left=budget
  }

  // Takes a shift out of a stretch that passes the usual limit and passes it on, while that leaves fewer such stretches and
  // no open place. A plan that nobody knows yet may also move sideways, which often opens the way.
  function shortenByChain() {
    const budget=left,saved=effort.left,was=new Map(ids.map(id=>[id,passed(id)]))
    left=Infinity
    effort.left=shortenEffort
    while(effort.left>0){
      const over=ids.filter(id=>was.get(id))
      if(!over.length)break
      effort.left--
      const id=pick(over),long=pick(stretchesOf([...booked.get(id)],limits.least).filter(({start,stop})=>stop-start>limits.longest))
      const own=[...booked.get(id)].filter(item=>item.people&&movable(item)&&item.start>=long.start&&item.stop<=long.stop)
      if(!own.length)continue
      const shift=pick(own),done=[[remove,id,[shift]]]
      remove(id,[shift])
      const open=passOn([shift],undoLength,shift.start,done),price=open.length?Infinity:priceOf(done,was)
      if(price<0||!price&&!known.size)for(const [,one] of done)was.set(one,passed(one))
      else takeBack(done)
    }
    left=budget
    effort.left=saved
  }

  // Places that nobody in the team could take, whatever the others hand over: everyone is away, or has something close by
  // that stays where it is, like an activity for the whole team. Searching for someone there would only take time.
  const fixedItems=new Map(ids.map(id=>[id,[...booked.get(id)].filter(item=>!item.people||!movable(item))])),hopelessPlaces=new Map()
  function hopeless(shift) {
    if(!hopelessPlaces.has(shift))hopelessPlaces.set(shift,ids.every(id=>isAbsent(byId.get(id).person,shift)||fixedItems.get(id).some(item=>conflicts(shift,item))))
    return hopelessPlaces.get(shift)
  }
  let chainsLeft=chainTurns
  const openPlaces=shift=>shift.required-shift.people.length
  const byImportance=[...shifts].sort((a,b)=>Boolean(a.task.standby)-Boolean(b.task.standby)||a.start-b.start)
  function fillPlaces() {
    for(let changed=true;changed&&left>0;){
      changed=false
      for(const shift of byImportance){
        if(!movable(shift)||openPlaces(shift)>0&&hopeless(shift))continue
        while(openPlaces(shift)>0&&left>0){
          const undo=[],before=cost([shift])
          let filled=false
          for(const depth of deep?[0,1,2,3]:[0,1,2]){
            const open=place([shift],depth,new Set(),before,undo)
            if(open!==null&&open<before){filled=true;break}
            while(undo.length)undo.pop()()
          }
          if(!filled&&relax&&deep&&chainsLeft>0){
            const open=fillByChain(shift,before)
            filled=open!==null&&open<before
            // Where there are far too few people, more searching does not help.
            chainsLeft-=filled?1:chainMisses
          }
          if(!filled)break
          changed=true
        }
      }
    }
  }
  fillPlaces()
  // Now chains of people are searched too. "relax" is the longest stretch on duty that this plan may use.
  if(relax&&limits){
    longest=Math.max(longest,relax)
    deep=true
    left=Math.max(left,0)+steps
    fillPlaces()
    undoByChain()
    if(relax>limits.longest)shortenByChain()
    longest=limits.longest
  }

  const {gainOf,sizeOf,totals,trades}=balance({items:shifts.filter(movable),loadOf,rules})
  function tradeBetween(a,b,price,even) {
    const found=trades([...booked.get(a)],[...booked.get(b)],totals(byId.get(a).load),totals(byId.get(b).load),{
      allowed:(item,fromFirst)=>Boolean(item.people)&&movable(item)&&!isAbsent(byId.get(fromFirst?b:a).person,item),
      price:(item,fromFirst)=>fromFirst?price(item,a,b):price(item,b,a),
      even,
      spend:amount=>{
        effort.work+=amount
        return (left-=amount)>0
      }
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
  left=Math.max(left,steps/2)
  // Return people to the shifts they had, so the new plan is as close as possible to the one everybody knows.
  if(known.size)tradeAll((item,own,other)=>had(own,item)-had(other,item),false)

  // People already count on the shifts of the week under way, so those change only for a real difference.
  const price=(item,own)=>had(own,item)*(item.start<soon?soonGain:item.start<settled?calmGain:laterGain)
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
  // A plan that was only completed is even already, so its people stay where they are.
  if(!relax){
    left=Math.max(left,0)+steps/2
    moveAll()
    while(tradeAll(price)&&moveAll()&&left>0);
  }
  for(const shift of shifts){
    shift.missing=shift.required-shift.people.length
    // A fixed order, so that the same people are always the same plan.
    shift.people.sort((a,b)=>a.id.localeCompare(b.id))
  }
}

// The shift lengths to try for an automatic task. A rotation uses lengths that divide the day evenly, so rounds stay regular.
function lengthsFor(task,first) {
  const ceiling=task.ceiling_minutes||defaultCeilingMinutes
  if(first)return [480,360,300,240,180,160,120].filter(minutes=>minutes<=ceiling)
  return Array.from({length:Math.floor(ceiling/30)-3},(_,i)=>Math.floor(ceiling/30)*30-i*30)
}

const rowsOf=shifts=>new Map(shifts.map(shift=>[keyOf(shift.task.id,shift.start,shift.stop),shift.people.map(person=>person.id)]))
const steps=150000
// For rotations with sleep, in minutes: shift lengths to choose from, and time off to aim for.
const rotationLengths=[360,300,240],timesOff=[480,420,360,300,240]
// One person's active night hours may differ from another's by about one night.
const evenNights=6
// And their active hours by about two shifts.
const evenActive=8
// And all their hours, standby included, by about four.
const evenHours=16
// Planning again on request aims for less than that.
const goodActive=4,goodNights=3,goodHours=14
// How many hours closer a plan with more changes must bring them.
export const clearGain=3
// How many changed assignments one stretch over the limit is worth.
const longerStretch=8
// How much work one plan may take before the best one so far is used. It is about five seconds on an ordinary computer.
const mostWork=5000000
// How far and how often an open place is passed on between people.
const passOnDays=1.5,chainEffort=60000,oneEffort=12000,lastEffort=70000,aroundDays=[1.5,2.5],fewPlaces=6,chainTurns=20,chainMisses=7,chainSteps=2500,chainLengths=[12,60,300,1500],undoRounds=1200,undoLength=15,shortenEffort=20000

// The search for an even new plan: how many weeks ahead it goes, how many exchanges it tries for every choice of shift hours
// and then for the best ones, and what a day with other hours than the rest of the week must be worth.
const evenWeeks=8,shortWeek=36*hour,weeksWithHours=2,searches=[[25000,5,300],[80000,2,600],[200000,1,1500]],firstTries=2,moreTries=7,oddHour=60,mended=.03,fragileDay=200
// In a week that people know: how many exchanges are tried, and what one changed place must be worth. It counts more for shifts
// that start within a day and less for weeks that are still far.
const settleSteps=200000,moreSettling=5,settleHeat=20,changePrice=200,soonTimes=4,laterTimes=.4
const sameIds=(a,b)=>a.length===b?.length&&a.every(id=>b.includes(id))

// The difference in active hours, in active night hours and in all hours between the people who are here all the time.
// With "everyone", people with leave count too when they are more than half of the team.
function spreadOf(shifts,{tasks,people,absences,locked},everyone=false) {
  const sleeping=new Set(tasks.filter(allowsSleep).map(task=>task.id)),away=new Set(absences.filter(row=>!row.refused).map(row=>row.account_id))
  const pool=staffingPool(people),here=pool.filter(person=>!away.has(person.id))
  const sums=new Map((everyone&&here.length<pool.length/2?pool:here).map(person=>[person.id,[0,0,0]]))
  const count=(id,ids,start,stop)=>{
    for(const one of ids.filter(one=>sums.has(one))){
      const sum=sums.get(one)
      sum[2]+=(stop-start)/hour
      if(sleeping.has(id))continue
      sum[0]+=(stop-start)/hour
      sum[1]+=nightMs(start,stop)/hour
    }
  }
  for(const shift of shifts)count(shift.task.id,shift.people.map(person=>person.id),shift.start,shift.stop)
  for(const row of locked)count(row.task_id,row.people,row.starts,row.stops)
  const between=index=>{const all=[...sums.values()].map(sum=>sum[index]);return all.length?Math.max(...all)-Math.min(...all):0}
  return {active:between(0),night:between(1),all:between(2)}
}
// Whether another plan for a team is worth moving people: it leaves fewer places open, then passes the usual limit less
// often, then divides the work clearly better.
export function worthMoving(plan,than,gain=clearGain) {
  if(Math.abs(plan.open-than.open)>1e-6)return plan.open<than.open
  return plan.passed!==than.passed?plan.passed<than.passed:than.uneven-plan.uneven>=gain
}
export function ratePlan(shifts,passed,inputs) {
  const {active,night,all}=spreadOf(shifts,inputs,true)
  return {open:openCost(shifts),passed,uneven:Math.max(0,active-goodActive)+Math.max(0,night-goodNights)+Math.max(0,all-goodHours)}
}

function planTeam(tasks,people,absences,end,overrides,events,locked,previous,{quick,settled,soon,retasked,fixed,thorough}) {
  // Chains of people are searched up to this many steps in one plan, and then the best plan so far is used.
  const effort={left:chainEffort,work:0}
  // Stops trying other plans after enough work. It counts steps and not time, so a busy computer makes the same plan,
  // and an approval gets exactly the plan that its warning was about.
  const late=()=>effort.work>mostWork
  const known=new Map(previous.map(row=>[keyOf(row.task_id,row.starts,row.stops),row.people]))
  const changes=shifts=>{
    const now=rowsOf(shifts)
    return previous.reduce((sum,row)=>sum+row.people.filter(id=>!now.get(keyOf(row.task_id,row.starts,row.stops))?.includes(id)).length,0)
  }
  const run=({lengths=new Map(),previous=null,hold,budget=steps,activeFirst=false,relax=false,off=0,cheap=false,deep=false,familiar=known,plain=false,mix=1,arrange=null,settledShifts=[]})=>{
    const items=tasks.map(task=>({...task,aim_minutes:off,max_shift_minutes:lengths.get(task.id)??task.max_shift_minutes,day_minutes:lengths.get('days')?.get(task.id)}))
    const before=settledShifts.map(shift=>({task_id:shift.task.id,team_id:shift.task.team_id,starts:shift.start,stops:shift.stop,people:shift.people.map(person=>person.id)}))
    const shifts=[...settledShifts,...planCivilianShifts(items,people,absences,end,overrides,events,[...locked,...before],
      {previous,hold,activeFirst,relax,fixed,improve:plain?null:arrange||(context=>improve(context,{effort,mix,steps:budget,known:familiar,settled:cheap?-Infinity:settled,soon:cheap?-Infinity:soon,relax,deep}))})]
    // Building a plan compares everyone for every shift.
    effort.work+=shifts.length*people.length
    return {shifts,lengths,off,activeFirst,familiar,missing:shifts.reduce((sum,shift)=>sum+openIn(shift)*costOf(shift),0)}
  }
  const fewer=(plan,than)=>plan.missing<than.missing-1e-6
  const links=rotationLinks(tasks)
  const automatic=tasks.filter(task=>task.headcount&&!task.all_present&&!task.max_shift_minutes&&!links.has(task.id))
  // Very long schedules try fewer alternatives.
  const attemptsFor=plan=>Math.min(40,Math.floor(20000/Math.max(1,plan.shifts.length)))
  const limits=stretchLimits(tasks)
  const lastResort=longestStretchMinutes*60000
  // How many people the largest rotation keeps on duty. One that begins when another ends does not add to it.
  const headOf=id=>links.has(id)?headOf(links.get(id)):id
  const rotationNeeds=Math.max(0,...Map.groupBy(tasks.filter(task=>links.has(task.id)||[...links.values()].includes(task.id)),task=>headOf(task.id)).values().map(own=>own.reduce((sum,task)=>sum+task.headcount,0)))
  const best=known.size?adjust():begin()
  const finished=best.missing&&limits&&!best.complete?complete(best):best
  return (quick?finished:byWeeks(finished)).shifts

  // Makes a plan as even as it gets, week after week, so that the work is even at the end of each. A week that nobody has
  // seen may change freely. In a week that people know, only what makes a clear difference moves, and only when something
  // changed there anyway.
  function byWeeks(plan) {
    let done=plan,searched=0,moved=false
    const seen=new Set(plan.renewed?[]:previous.map(row=>weekOf(row.starts)))
    const weeks=[...new Set(plan.shifts.map(shift=>weekOf(shift.start)))].sort((a,b)=>a-b)
    // Work that ends in the first hours of a week belongs to the week before, or its last shifts would undo the balance.
    const last=plan.shifts.reduce((latest,shift)=>Math.max(latest,shift.start),0),tail=weeks.length>1&&last-weeks.at(-1)<shortWeek&&weeks.at(-1)
    if(tail)weeks.pop()
    for(const from of weeks.slice(0,evenWeeks)){
      const until=from+(tail&&from===weeks.at(-1)?14:7)*24*hour
      if(seen.has(from)){
        if(!moved&&!thorough&&!changedIn(done,from,until))continue
        const options={from,until,alone:weeks.at(-1)===from||!seen.has(until),known,price:priceOf}
        const same=evened(done,{...options,steps:0}),calmer=evened(done,{...options,steps:settleSteps,heat:settleHeat})
        done=order(calmer,same)<0?calmer:same
        // An empty place is worth a few more searches, each on another way.
        for(let again=2;again<=moreSettling&&done.missing&&limits;again++){
          const other=evened(done,{...options,steps:settleSteps,heat:settleHeat,seed:again})
          if(order(other,done)<0)done=other
        }
        moved=true
        continue
      }
      done=newWeek(done,from,until,searched++<weeksWithHours)
      moved=true
    }
    // Weeks planned one after the other can end where the next one cannot be filled. Then all of them are arranged at once.
    const places=shifts=>shifts.reduce((sum,shift)=>sum+openIn(shift)*costOf(shift),0)
    if(places(done.shifts)<=places(plan.shifts)+1e-6)return done
    const from=weeks.find(week=>!seen.has(week))??weeks[0]
    const whole=evened(plan,{from,steps:searches[1][0],brokenActive:searches[1][2],known,price:priceOf})
    return places(whole.shifts)<=places(plan.shifts)+1e-6?whole:plan
  }
  function priceOf(shift) {
    return changePrice*(shift.start<soon?soonTimes:shift.start<settled?1:laterTimes)
  }
  function changedIn(plan,from,until) {
    const now=rowsOf(plan.shifts),within=start=>start>=from&&start<until
    return plan.shifts.some(shift=>within(shift.start)&&!known.has(keyOf(shift.task.id,shift.start,shift.stop)))||
      previous.some(row=>within(row.starts)&&!sameIds(row.people,now.get(keyOf(row.task_id,row.starts,row.stops))))
  }
  function newWeek(done,from,until,withHours) {
    const size=Math.min(3,Math.max(1,staffingPool(people).length/20)),even=(plan,stage)=>evened(plan,{steps:Math.round(searches[stage][0]*size),brokenActive:searches[stage][2],from,until,alone:true,seed:stage+1})
    // The first plan may be right already. Later weeks are built again on the weeks before them.
    const past=done.shifts.filter(shift=>shift.start<from),built=lengths=>run({lengths,off:done.off,settledShifts:past,familiar:new Map()})
    const groups=withHours?hoursToTry(done,from,until):[]
    const search=lengths=>even(built(lengths),0)
    let tried=[even(done,0),...past.length?[search(done.lengths)]:[]]
    // A few weeks of each usual length first, and then the most promising ones. A length that leaves places open again and
    // again is not worth more time.
    const queue=[...groups.flatMap(weeks=>weeks.slice(0,firstTries)),...groups.flatMap(weeks=>weeks.slice(firstTries)).sort((a,b)=>a.price-b.price)]
    const failed=new Map()
    let left=Math.ceil((firstTries*groups.length+moreTries)/size)
    for(const {lengths,usual} of queue){
      if(!left)break
      if((failed.get(usual)||0)>=firstTries)continue
      const plan=search(lengths)
      if(plan.missing)failed.set(usual,(failed.get(usual)||0)+1)
      tried.push(plan)
      left--
    }
    if(tried.length<firstTries)tried.push(search(done.lengths))
    tried=tried.sort(promise).slice(0,withHours?searches[0][1]:1)
    for(let stage=1;stage<searches.length;stage++)tried=tried.map(plan=>even(plan,stage)).sort(order).slice(0,searches[stage][1])
    return tried[0]
  }
  // Shifts of one length cannot always be shared evenly: with 126 of four hours, some of 15 people get one more. A day or two
  // with other hours closes the gap. Every such week is weighed roughly, and the best are returned to be tried.
  function hoursToTry(plan,from,until) {
    const present=new Set(plan.shifts.filter(shift=>shift.start>=from&&shift.start<until).map(shift=>shift.task.id))
    const heads=limits?automatic.filter(task=>present.has(task.id)&&[...links.values()].includes(task.id)):[]
    if(heads.length!==1)return []
    const [head]=heads,allowed=rotationLengths.filter(minutes=>minutes<=Math.max(240,head.ceiling_minutes||0))
    const dates=[...new Set(plan.shifts.filter(shift=>shift.task.id===head.id&&shift.start>=from&&shift.start<until).map(shift=>shift.date))].sort()
    if(allowed.length<2||!dates.length)return []
    const pool=staffingPool(people),position=new Map(pool.map((person,i)=>[person.id,i])),past=pool.map(()=>[0,0]),opens=locked.filter(row=>row.task_id===head.id).reduce((last,row)=>Math.max(last,row.stops),0)
    const active=new Map(tasks.filter(task=>!allowsSleep(task)).map(task=>[task.id,task]))
    const worked=(id,ids,start,stop)=>{if(active.has(id))for(const one of ids){const own=past[position.get(one)];if(own){own[0]+=(stop-start)/hour;own[1]+=nightMs(start,stop)/hour}}}
    for(const row of locked)worked(row.task_id,row.people,row.starts,row.stops)
    for(const shift of plan.shifts)if(shift.start<from)worked(shift.task.id,shift.people.map(person=>person.id),shift.start,shift.stop)
    const share=shareUntil(plan.shifts,until),shares=pool.map(person=>share(person.id))
    const places=tasks.filter(task=>active.has(task.id)&&present.has(task.id)&&(task.id===head.id||links.has(task.id))).reduce((sum,task)=>sum+task.headcount,0)
    const dayWork=new Map(dates.flatMap(date=>allowed.map(minutes=>{
      const begin=Date.parse(date+'T00:00Z'),work=[]
      for(let start=begin;start<begin+24*hour;start+=minutes*60000){
        const from=Math.max(start,opens),stop=Math.min(start+minutes*60000,begin+24*hour)
        if(from<stop)for(let i=0;i<places;i++)work.push([(stop-from)/hour,nightMs(from,stop)/hour])
      }
      return [date+minutes,work]
    })))
    const weeks=allowed.flatMap(usual=>{
      const plain=dates.map(()=>usual),one=dates.flatMap((_,i)=>allowed.filter(minutes=>minutes!==usual).map(minutes=>plain.with(i,minutes)))
      return [plain,...one,...one.flatMap(week=>dates.flatMap((_,i)=>i>week.findIndex(minutes=>minutes!==usual)?allowed.filter(minutes=>minutes!==usual).map(minutes=>week.with(i,minutes)):[]))].map(week=>({week,usual,odd:week.reduce((sum,minutes)=>sum+Math.abs(minutes-usual)/60,0)}))
    })
    const rated=weeks.map(({week,usual,odd})=>({week,usual,price:roughly(week.flatMap((minutes,i)=>dayWork.get(dates[i]+minutes)),past,shares)+oddHour*odd+week.reduce((sum,minutes)=>sum+fragile(minutes),0)})).sort((a,b)=>a.price-b.price)
    return allowed.map(usual=>rated.filter(week=>week.usual===usual).slice(0,firstTries+moreTries)
      .map(({week,price})=>({usual,price,lengths:week.reduce((lengths,minutes,i)=>withDays(lengths,head,[dates[i]],minutes),plan.lengths)})))
  }
  function order(a,b) {
    return a.missing-b.missing||a.passed-b.passed||a.cost+a.fragile-b.cost-b.fragile
  }
  // After a short search. A longer one still mends most of what is only unwanted, but not much of an uneven division.
  function promise(a,b) {
    const price=plan=>plan.uneven+(plan.cost-plan.uneven)*mended+plan.fragile
    return a.missing-b.missing||a.passed-b.passed||price(a)-price(b)
  }
  // With shifts of four hours a rotation can go on for 16 hours and then rest for four, and with five or six the rest comes
  // sooner or lasts longer. Where one more person away would need the first, the longer ones have a price: a leave would
  // change the hours of the whole day, for everyone.
  function fragile(minutes) {
    if(!limits)return 0
    const size=minutes*60000,on=Math.floor(limits.longest/size)*size,off=Math.ceil(limits.least/size)*size
    const needed=rotationNeeds
    return fragileDay*Math.max(0,needed-(staffingPool(people).length-1)*on/(on+off))
  }
  function fragileDays(shifts,from=-Infinity) {
    const days=new Map(shifts.filter(shift=>shift.start>=from&&[...links.values()].includes(shift.task.id)&&!links.has(shift.task.id)).toReversed().map(shift=>[shift.date,(shift.stop-shift.start)/60000]))
    return [...days.values()].reduce((sum,minutes)=>sum+fragile(minutes),0)
  }
  function evened(plan,options) {
    let result=null
    const other=run({lengths:plan.lengths,off:plan.off,previous:rowsOf(plan.shifts),hold:()=>true,relax:lastResort,arrange:context=>{result=evenOut(context,{share:shareUntil(plan.shifts,options.until),lastResort,...options})}})
    const mine=other.shifts.filter(shift=>shift.start<options.until)
    return Object.assign(other,{cost:result?.cost??0,uneven:result?.uneven??0,fragile:fragileDays(mine,options.from),passed:limits?passedLimit(mine):0,missing:mine.reduce((sum,shift)=>sum+openIn(shift)*costOf(shift),0)})
  }
  // The part of the team's work that does not fall in a person's leave.
  function shareUntil(shifts,until) {
    const work=[...locked.filter(row=>tasks.some(task=>task.id===row.task_id)).map(row=>({start:row.starts,stop:row.stops,hours:(row.stops-row.starts)*row.people.length})),
      ...shifts.filter(shift=>shift.start<until).map(shift=>({start:shift.start,stop:shift.stop,hours:(shift.stop-shift.start)*shift.required}))]
    const all=work.reduce((sum,item)=>sum+item.hours,0)||1,shares=new Map()
    for(const id of new Set(absences.filter(row=>!row.refused).map(row=>row.account_id))){
      const spans=absences.filter(row=>row.account_id===id&&!row.refused).map(absenceSpan)
      shares.set(id,1-work.filter(item=>spans.some(({starts,stops})=>item.start<stops&&item.stop>starts)).reduce((sum,item)=>sum+item.hours,0)/all)
    }
    return id=>shares.get(id)??1
  }

  // Completes a plan with chains of people, with stretches on duty up to the given length.
  function filled(plan,longest,mix=1) {
    return Object.assign(run({lengths:plan.lengths,previous:rowsOf(plan.shifts),hold:()=>true,relax:longest,familiar:plan.familiar,mix}),{complete:true})
  }
  // Stretches pass their usual limit only for places that no plan within it could fill.
  function complete(plan) {
    const usual=filled(plan,limits.longest)
    return usual.missing&&lastResort>limits.longest?filled(usual,lastResort):usual
  }
  function passedLimit(shifts) {
    const mine=new Map()
    for(const shift of shifts)for(const {id} of shift.people)mine.set(id,[...mine.get(id)||[],shift])
    return [...mine.values()].reduce((sum,own)=>sum+stretchesOf(own,limits.least).filter(({start,stop})=>stop-start>limits.longest).length,0)
  }

  // A plan that nobody has seen yet.
  function begin() {
    if(limits){
      // A new plan gets every way to fill its places that a known one gets.
      const chosen=chooseRotation()
      return chosen.missing&&!quick?coverRotation(chosen,chosen.lengths,false):chosen
    }
    return quick?run({budget:steps/8}):search(searchDays(run({})))
  }

  // A rotation with sleep repeats: some hours on duty, then some hours off. This tries shift lengths with the most
  // time off that still fills the places. Even active nights come next, then more time off, then longer shifts.
  function chooseRotation() {
    const heads=new Set([...links.values()].filter(id=>!links.has(id)))
    const own=automatic.filter(task=>heads.has(task.id))
    const options=own.length&&!quick?rotationLengths.filter(minutes=>own.every(task=>minutes<=Math.max(240,task.ceiling_minutes||0))):[0]
    let best=null
    for(const minutes of options){
      const lengths=new Map(minutes?own.map(task=>[task.id,Math.min(minutes,task.ceiling_minutes||minutes)]):[])
      let chosen=null
      for(const off of timesOff.filter(off=>off<=possibleOff(minutes)||off===timesOff.at(-1)).filter(off=>off*60000>=limits.least)){
        const plan=run({lengths,off,budget:quick?steps/8:steps/4})
        if(!chosen||fewer(plan,chosen))chosen=plan
        if(!chosen.missing)break
      }
      chosen=activeCovered(chosen||run({lengths,budget:steps/4}),steps/4)
      chosen.uneven=nightSpread(chosen.shifts)
      if(!best||better(chosen,best))best=chosen
    }
    return quick?best:run({lengths:best.lengths,off:best.off,activeFirst:best.activeFirst})
  }
  // When an active task goes short, standby gives up its people first.
  function activeCovered(plan,budget) {
    if(!plan.shifts.some(shift=>openIn(shift)&&!shift.task.standby))return plan
    const other=run({lengths:plan.lengths,activeFirst:true,budget})
    return fewer(other,plan)?other:plan
  }
  // The most minutes off that a round can leave when everybody takes part.
  function possibleOff(minutes) {
    const own=tasks.filter(task=>links.has(task.id)||[...links.values()].includes(task.id))
    const longest=limits.longest/60000,round=minutes?Math.min(longest,own.length*minutes):longest
    return round*(staffingPool(people).length/own.reduce((sum,task)=>sum+task.headcount,0)-1)*1.05
  }
  function better(plan,than) {
    if(fewer(plan,than)||fewer(than,plan))return fewer(plan,than)
    const even=plan.uneven<=evenNights
    if(even!==(than.uneven<=evenNights))return even
    return even?plan.off>than.off:plan.uneven<than.uneven-1
  }
  function spreads(shifts) {
    return spreadOf(shifts,{tasks,people,absences,locked})
  }
  function nightSpread(shifts) {
    return spreads(shifts).night
  }
  // How far a plan is beyond a difference that people would accept.
  function unfair(shifts) {
    const {active,night}=spreads(shifts)
    return Math.max(0,active-evenActive)+Math.max(0,night-evenNights)
  }
  // The time off that the known plan was made with.
  function knownTimeOff() {
    const mine=new Map()
    for(const row of [...previous].sort((a,b)=>a.starts-b.starts))for(const id of row.people)mine.set(id,[...mine.get(id)||[],row])
    let least=Infinity
    for(const rows of mine.values())rows.forEach((row,i)=>{if(i&&row.starts>rows[i-1].stops)least=Math.min(least,row.starts-rows[i-1].stops)})
    return timesOff.find(off=>off*60000<=least)||timesOff.at(-1)
  }

  function adjust() {
    // Shift lengths chosen earlier are kept, so the shifts people already know stay in place. A single day can have its own.
    const used=new Map(),days=new Map()
    for(const task of automatic){
      const byDate=new Map()
      for(const row of previous)if(row.task_id===task.id)byDate.set(row.date,Math.max(byDate.get(row.date)||0,(row.stops-row.starts)/60000))
      const lengths=[...byDate.values()].sort((a,b)=>a-b),usual=lengths[Math.floor(lengths.length/2)]||0
      if(usual<60||usual>(task.ceiling_minutes||defaultCeilingMinutes))continue
      used.set(task.id,usual)
      days.set(task.id,new Map([...byDate].filter(([,minutes])=>minutes!==usual&&minutes>=60)))
    }
    if([...days.values()].some(own=>own.size))used.set('days',days)
    const all=()=>true
    const matching=plan=>plan.shifts.reduce((sum,shift)=>sum+known.has(keyOf(shift.task.id,shift.start,shift.stop)),0)
    const off=limits?knownTimeOff():0
    let steady=run({previous:known,hold:all,off})
    if(used.size&&matching(steady)<known.size){
      const kept=run({lengths:used,previous:known,hold:all,off})
      if(matching(kept)>matching(steady))steady=kept
    }
    const {lengths}=steady
    // When the work of a rotation changed only in weeks that people were not told about yet, those weeks are planned anew,
    // with everything before them as it was.
    const rotating=new Set([...links.keys(),...links.values()]),now=rowsOf(steady.shifts)
    const altered=retasked&&limits&&!quick?[...steady.shifts.filter(shift=>rotating.has(shift.task.id)&&!known.has(keyOf(shift.task.id,shift.start,shift.stop))).map(shift=>shift.start),
      ...previous.filter(row=>!now.has(keyOf(row.task_id,row.starts,row.stops))).map(row=>row.starts)]:[]
    const first=weekOf(altered.reduce((least,start)=>Math.min(least,start),Infinity))
    if(first>=settled&&previous.some(row=>row.starts>=first)){
      previous=previous.filter(row=>row.starts<first)
      for(const row of [...known.keys()])known.delete(row)
      for(const row of previous)known.set(keyOf(row.task_id,row.starts,row.stops),row.people)
      return known.size?adjust():begin()
    }
    // Work that only begins after the known shifts is no reason to change them.
    const last=previous.reduce((latest,row)=>Math.max(latest,row.stops),0)
    retasked&&=!(steady.shifts.some(shift=>shift.start>=last)&&matching(steady)===known.size&&steady.shifts.every(shift=>shift.start>=last||known.has(keyOf(shift.task.id,shift.start,shift.stop))))
    // Before the first shifts of a rotation begin, a plan that fills more places or shares the nights better replaces an uneven one.
    // From Saturday on, open places in the coming week are filled around the shifts that people already know.
    const begun=locked.some(row=>tasks.some(task=>task.id===row.task_id)),published=previous.some(row=>row.starts<settled)
    const planned=new Set(previous.map(row=>row.task_id)),joined=[...links.keys()].some(id=>!planned.has(id))
    const unusual=joined||automatic.some(task=>[...links.values()].includes(task.id)&&used.has(task.id)&&!rotationLengths.includes(used.get(task.id)))
    if(limits&&!quick&&!begun&&(unusual&&(retasked||!published)||retasked&&(steady.missing&&!published||nightSpread(steady.shifts)>evenNights))){
      const fresh=chooseRotation()
      fresh.uneven=nightSpread(fresh.shifts)
      steady.uneven=nightSpread(steady.shifts)
      if(better(fresh,steady)||unusual&&!fewer(steady,fresh))return Object.assign(fresh,{renewed:true})
    }
    if(!steady.missing){
      // A clear difference between people is worth more changes than usual.
      const before=unfair(steady.shifts)
      // The same holds when a task got other hours before its work began, because most of its shifts are new anyway.
      const reshaped=retasked&&matching(steady)<0.9*known.size&&!begun
      if((before&&retasked||reshaped)&&!quick){
        const fairer=run({lengths,off,previous:known,hold:all,cheap:true})
        if(!fairer.missing&&(reshaped||before-unfair(fairer.shifts)>=clearGain))steady=Object.assign(fairer,{renewed:reshaped})
      }
      // A new or changed order can leave old assignments in the way of going straight on to the next task.
      if(published&&!retasked||brokenRounds(steady.shifts)<=0.05)return steady
      const fresh=run({lengths,off})
      return fewer(steady,fresh)||brokenRounds(fresh.shifts)>=brokenRounds(steady.shifts)?steady:fresh
    }
    if(limits){
      const covered=coverRotation(steady,lengths,published)
      // In a week that nobody was told about, a new plan is better than an empty place.
      if(!covered.missing||published||begun||quick)return covered
      const fresh=begin()
      return fewer(fresh,covered)?Object.assign(fresh,{renewed:true}):covered
    }
    // Release only the shifts around the open places first, then everything.
    let best=steady
    for(const days of [1,2]){
      if(late())break
      const open=steady.shifts.filter(openIn).map(shift=>shift.start)
      const plan=run({lengths,off:limits?.least/60000||0,previous:known,hold:shift=>!open.some(start=>Math.abs(start-shift.start)<days*24*hour)})
      if(!plan.missing)return plan
      if(fewer(plan,best))best=plan
    }
    const free=[run({lengths,previous:known}),run({lengths})].reduce((a,b)=>fewer(b,a)||!fewer(a,b)&&changes(b.shifts)<changes(a.shifts)?b:a)
    return search(searchDays(fewer(free,best)?free:best))
  }

  // Fills the open places of a rotation where nobody is spare. An open place is the worst, then a stretch over the usual
  // limit, and only then does it count how many shifts people lose. So every way within the limit is tried first: the
  // same hours with a few people moved, other hours on the days with open places, and a new plan around those days.
  function coverRotation(steady,lengths,published) {
    const places=plan=>plan.shifts.reduce((sum,shift)=>sum+openIn(shift),0)
    const rank=plan=>plan.rank??=[plan.missing,passedLimit(plan.shifts),moves(plan.shifts)]
    const order=(a,b)=>{
      const at=rank(a).findIndex((value,i)=>Math.abs(value-rank(b)[i])>1e-6)
      return at<0?0:rank(a)[at]-rank(b)[at]
    }
    // "wide" plans change many people, so the others are completed first.
    const tried=[],wide=new Set()
    const attempt=(plan,longest,most=oneEffort)=>{
      // One attempt cannot use up the work of the others.
      const spare=Math.max(0,effort.left-most)
      effort.left-=spare
      tried.push(filled(plan,longest,tried.length+1))
      effort.left+=spare
    }
    const best=()=>tried.toSorted(order)[0]
    const gaps=steady.shifts.filter(openIn),open=[...new Set(gaps.filter(gap=>enough([gap],steady,limits.longest)).map(shift=>shift.date))]
    attempt(steady,limits.longest)
    // Shorter shifts need fewer people in a row without a break, so they come first, also on the days next to the open ones.
    let shorter=false
    // Days with too few people for that are left out, because a longer stretch cannot be avoided for long there.
    if(open.length<=7&&open.length)for(const task of automatic){
      // A day can have hours of its own, so what counts as shorter is judged by the days with open places.
      const now=open.map(date=>lengths.get('days')?.get(task.id)?.get(date)??lengths.get(task.id)),usual=Math.max(...now)
      const others=rotationLengths.filter(minutes=>now.some(own=>own!==minutes)&&minutes<=(task.ceiling_minutes||defaultCeilingMinutes))
      for(const minutes of others.toSorted((a,b)=>(a>usual)-(b>usual)||b-a))for(const around of minutes<usual?[0,1,2]:[0]){
        if(!best().missing||late())break
        shorter||=minutes<usual
        const other=recut(withDays(lengths,task,daysAround(open,around),minutes))
        // Hours that leave more places open than before are not worth completing.
        if(places(other)<=(minutes<usual?2:1)*places(steady))attempt(other,limits.longest)
      }
    }
    if(best().missing&&!late()){
      // In a week that people already know, only the days around the open places are planned again.
      const far=days=>shift=>!gaps.some(gap=>Math.abs(gap.start-shift.start)<days*24*hour)
      if(published&&!retasked){
        if(!shorter&&enough(gaps,steady,limits.longest))for(const days of aroundDays)if(best().missing&&!late()){
          attempt(run({lengths,off:steady.off,previous:known,hold:far(days)}),limits.longest)
          wide.add(tried.at(-1))
        }
      }else if(enough(gaps,steady,lastResort)){
        const free=run({lengths})
        for(const plan of new Set([free,activeCovered(free,steps)]))attempt(plan,limits.longest)
        if(best().missing&&automatic.length)attempt(search(free),limits.longest)
      }
    }
    if(best().missing&&lastResort>limits.longest){
      effort.left=Math.max(effort.left,lastEffort)
      const near=tried.filter(plan=>!wide.has(plan)).toSorted(order).slice(0,2)
      attempt(steady,lastResort,lastEffort/2)
      // Where many places stay open there are simply too few people, and more searching does not help.
      const few=()=>best().missing&&places(best())<=fewPlaces&&!late()
      for(const plan of near)if(places(best())<=fewPlaces&&!late())attempt(plan,lastResort)
      // Another mix of chains often fills the last place.
      for(let again=0;again<3&&few();again++)attempt(best(),lastResort)
      for(const plan of [...wide])if(few())attempt(plan,lastResort)
      // With the places settled, other mixes look for fewer long stretches.
      for(let again=0;again<3&&rank(best())[1]&&!late();again++){
        const before=best()
        attempt(before,lastResort)
        if(best()===before)break
      }
    }
    // Whoever is on standby covers an active place first, if that is all there is.
    const chosen=best()
    if(chosen.shifts.some(shift=>openIn(shift)&&!shift.task.standby))
      attempt(run({lengths:chosen.lengths,off:chosen.off,previous:rowsOf(chosen.shifts),activeFirst:true}),lastResort)
    return best()
  }
  function daysAround(dates,around) {
    const day=24*hour,all=dates.flatMap(date=>Array.from({length:2*around+1},(_,i)=>new Date(Date.parse(date)+(i-around)*day).toISOString().slice(0,10)))
    return [...new Set(all)]
  }
  // A whole new plan can help only when there are enough people for everyone to get off duty in between.
  function enough(gaps,plan,longest) {
    const share=longest/(longest+limits.least)
    return gaps.every(gap=>{
      const needed=plan.shifts.filter(shift=>shift.start<=gap.start&&shift.stop>gap.start).reduce((sum,shift)=>sum+shift.required,0)
      const away=new Set(absences.filter(row=>absenceSpan(row).starts<gap.stop&&absenceSpan(row).stops>gap.start).map(row=>row.account_id))
      return staffingPool(people).filter(person=>!away.has(person.id)).length*share>=needed
    })
  }

  // New shift hours on some days, starting from the people who worked in the same task at about the same time.
  function recut(lengths) {
    const grid=run({lengths,plain:true}).shifts,familiar=new Map(known)
    for(const shift of grid){
      if(known.has(keyOf(shift.task.id,shift.start,shift.stop)))continue
      const hours=new Map()
      for(const row of previous)if(row.task_id===shift.task.id&&row.starts<shift.stop&&row.stops>shift.start)
        for(const id of row.people)hours.set(id,(hours.get(id)||0)+Math.min(row.stops,shift.stop)-Math.max(row.starts,shift.start))
      familiar.set(keyOf(shift.task.id,shift.start,shift.stop),
        [...hours].sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1)).slice(0,shift.required).map(([id])=>id))
    }
    return run({lengths,previous:familiar,familiar,hold:()=>true,deep:true})
  }
  // How many shifts people lose, by the hours they no longer do in the same task.
  function moves(shifts) {
    const byTask=Map.groupBy(shifts,shift=>shift.task.id)
    return previous.reduce((sum,row)=>{
      const near=(byTask.get(row.task_id)||[]).filter(shift=>shift.start<row.stops&&shift.stop>row.starts)
      return sum+row.people.reduce((lost,id)=>lost+1-near.reduce((kept,shift)=>
        kept+(shift.people.some(person=>person.id===id)?Math.min(shift.stop,row.stops)-Math.max(shift.start,row.starts):0),0)/(row.stops-row.starts),0)
    },0)
  }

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

  function withDays(lengths,task,dates,minutes) {
    const days=new Map(lengths.get('days'))
    days.set(task.id,new Map([...days.get(task.id)||[],...dates.map(date=>[date,minutes])]))
    return new Map(lengths).set('days',days)
  }
  // Tries other shift lengths only on the days with open places, so the other days keep their hours and their people.
  function searchDays(best) {
    const open=[...new Set(best.shifts.filter(openIn).map(shift=>shift.date))]
    if(limits||open.length>7)return best
    let attempts=20
    for(const task of automatic)for(const minutes of lengthsFor(task,[...links.values()].includes(task.id))){
      if(!best.missing||attempts--<=0||late())return best
      const plan=run({lengths:withDays(best.lengths,task,open,minutes),previous:known,hold:shift=>!open.includes(shift.date),budget:steps/4})
      if(fewer(plan,best))best=plan
    }
    return best
  }

  // Tries other shift lengths under the ceiling, one task at a time, while places are open.
  function search(best) {
    if(best.shifts.some(shift=>openIn(shift)&&!shift.task.standby)&&tasks.some(task=>task.standby)){
      const plan=run({lengths:best.lengths,activeFirst:true})
      if(fewer(plan,best))best=plan
    }
    let attempts=attemptsFor(best)
    for(const task of automatic)for(const minutes of lengthsFor(task,[...links.values()].includes(task.id))){
      if(!best.missing||attempts--<=0||late())return best
      const plan=run({lengths:new Map(best.lengths).set(task.id,minutes),budget:steps/4})
      if(fewer(plan,best))best=plan
    }
    return best
  }
}

// Plans every team on its own. The plan leaves as few places open as it can find, then divides the work evenly,
// and keeps the assignments in "previous" unless changing them fills a place or corrects a real difference in load.
// Shifts that start before "settled" change least, because their week is already under way.
// A quick plan starts from nothing and does not try other shift lengths. It is enough to compare staffing options.
export function planShifts(tasks,people,absences,end,overrides=[],events=[],locked=[],previous=[],{quick=false,settled=Infinity,soon=-Infinity,retasked=new Set(),fixed=new Map(),thorough=null}={}) {
  const teams=[...new Set(tasks.map(task=>task.team_id))]
  return teams.flatMap(team=>{
    const own=tasks.filter(task=>task.team_id===team),ids=new Set(own.map(task=>task.id))
    return planTeam(own,people.filter(person=>person.team_id===team),absences,end,overrides,events,locked,
      previous.filter(row=>ids.has(row.task_id)),{quick,settled,soon,retasked:retasked.has(team),fixed,thorough:thorough===team})
  }).sort((a,b)=>a.start-b.start||a.task.id-b.task.id)
}
