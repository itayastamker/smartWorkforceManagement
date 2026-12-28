// Evens out the schedule of a team after a leave was cancelled, with as few changes as possible. Every change has a price,
// so a shift moves only when that makes the load clearly more even.
import { stretchesOf } from './duty-stretch.mjs'
import { checkPlan } from './plan-check.mjs'
import { absenceSpan, allowsSleep, nightMs, stretchLimits } from './workspace-calendar.mjs'

const hour=3600000,day=24*hour
// How much each kind of hour counts: all hours on duty, active hours and active night hours.
const weights=[1,4,1]
// People are getting ready for what starts within these hours, so it stays as it is.
const soonHours=8
// Only the people furthest from their share are looked at, and only so many changes are made, so that a large team stays quick.
const looked=12,mostSteps=60,mostTried=400
// A shift that comes back to the person may move two more places. Unevenness that the leave has nothing to do with stays.
const placesPerShift=3,fewestPlaces=6

const weekOf=value=>{
  const midnight=Math.floor(value/day)*day
  return midnight-new Date(midnight).getUTCDay()*day
}
const slot=shift=>`${shift.task.id}:${shift.start}:${shift.stop}`

// "started" are the rows that stay as recorded and "current" the coming shifts that people know. Hours are compared over
// whole weeks, from the one under way to the last one that the leave or a changed shift touches.
// Returns how good a schedule is and a search for more even ones.
export function evenness({team,moment,from,until,current,plans,started,tasks,people,absences,activities}) {
  const members=people.filter(person=>person.team_id===team&&person.role==='employee'),index=new Map(members.map((person,i)=>[person.id,i]))
  const byTask=new Map(tasks.map(task=>[task.id,task])),limits=stretchLimits(tasks.filter(task=>task.team_id===team))
  const known=new Map(current.map(shift=>[slot(shift),new Set(shift.people.map(({id})=>id))]))
  const news=shift=>shift.people.filter(({id})=>!known.get(slot(shift))?.has(id)).length
  const touched=plans.flat().filter(shift=>news(shift)).reduce((last,shift)=>Math.max(last,shift.stop),until)
  const first=weekOf(moment),last=weekOf(touched-1)+7*day
  const loadOf=(task,start,stop)=>{
    const [a,b]=[Math.max(start,first),Math.min(stop,last)]
    if(b<=a)return [0,0,0]
    return allowsSleep(task)?[(b-a)/hour,0,0]:[(b-a)/hour,(b-a)/hour,nightMs(a,b)/hour]
  }
  const past=members.map(()=>[0,0,0]),add=(loads,id,load,sign=1)=>loads[index.get(id)]?.forEach((value,i,all)=>{all[i]=value+sign*load[i]})
  for(const row of started)for(const id of row.people)add(past,id,loadOf(byTask.get(row.task_id),row.starts,row.stops))
  for(const event of activities)add(past,event.id,loadOf(null,Date.parse(event.start_at+'Z'),Date.parse(event.end_at+'Z')))
  // Someone on leave for a part of the time may carry as much as the others, or only their share of the rest of the time.
  const share=members.map(({id})=>{
    let end=first,away=0
    for(const {starts,stops} of absences.filter(row=>row.account_id===id&&!row.refused).map(absenceSpan).sort((a,b)=>a.starts-b.starts)){
      const from=Math.max(starts,end),to=Math.min(stops,last)
      if(to>from){away+=to-from;end=to}
    }
    return Math.max(0,last-first-away)
  })
  const whole=share.reduce((sum,value)=>sum+value,0)||1
  const loadsOf=plan=>{
    const loads=past.map(load=>[...load])
    for(const shift of plan)for(const {id} of shift.people)add(loads,id,loadOf(shift.task,shift.start,shift.stop))
    return loads
  }
  const targetOf=loads=>{
    const sums=weights.map((_,i)=>loads.reduce((sum,load)=>sum+load[i],0))
    return share.map(part=>sums.map(sum=>[sum*part/whole,sum*(last-first)/whole]))
  }
  const offBy=(value,[least,most])=>value>most?value-most:Math.min(0,value-least)
  const costOf=(load,target)=>weights.reduce((sum,weight,i)=>sum+weight*offBy(load[i],target[i])**2,0)
  // The best trades come first: a changed place has to bring people closer by about one whole shift, and then by less.
  // The last two prices are only for a result that is still not fair, with people more than one shift apart.
  const own=plans[0]?.filter(shift=>shift.task.team_id===team)||[]
  const usual=own.length?own.reduce((sum,shift)=>sum+(shift.stop-shift.start)/hour,0)/own.length:0,longest=own.reduce((most,shift)=>Math.max(most,(shift.stop-shift.start)/hour),0),prices=[1.5,.6,.3,.15,.05].map(part=>part*usual**2),fairAt=3
  const recent=started.filter(row=>row.stops>moment-2*day)
  const mineOf=new Map(members.map(({id})=>[id,{
    history:recent.filter(row=>row.people.includes(id)).map(row=>({...row,people:[id]})),
    absences:absences.filter(row=>row.account_id===id),activities:activities.filter(event=>event.id===id)}]))
  const passed=(id,shifts)=>{
    if(!limits)return 0
    const {history,activities}=mineOf.get(id)
    return stretchesOf([...history.map(row=>({start:row.starts,stop:row.stops})),...activities.map(event=>({start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')})),
      ...shifts.map(({start,stop})=>({start,stop}))],limits.least).filter(({start,stop})=>stop>moment&&stop-start>limits.longest).length
  }
  function allowed(id,before,after) {
    const {history,absences,activities}=mineOf.get(id),me=[members[index.get(id)]]
    return passed(id,after)<=passed(id,before)&&!checkPlan({planned:after.map(shift=>({...shift,people:me,required:1,missing:0})),started:history,tasks,people,absences,activities}).length
  }
  // How much more than one shift apart the two people furthest from their share are, at worst.
  const excess=(loads,target)=>Math.max(...weights.map((_,k)=>{
    const off=loads.map((load,i)=>offBy(load[k],target[i][k]))
    return Math.max(...off)-Math.min(...off)-longest
  }))
  function rate(plan) {
    const mine=plan.filter(shift=>shift.task.team_id===team),byPerson=new Map(members.map(({id})=>[id,[]]))
    for(const shift of mine)for(const {id} of shift.people)byPerson.get(id)?.push(shift)
    const loads=loadsOf(mine),target=targetOf(loads)
    const changes=mine.reduce((sum,shift)=>sum+news(shift),0)
    return {open:mine.reduce((sum,shift)=>sum+shift.missing*(shift.stop-shift.start),0),passed:members.reduce((sum,{id})=>sum+passed(id,byPerson.get(id)),0),
      changes,cost:loads.reduce((sum,load,i)=>sum+costOf(load,target[i]),0)+changes*usual**2/2+Math.max(0,excess(loads,target))*usual**2}
  }
  // Two people trade everything they have in one part of a day, whichever trade helps most. When one of them has nothing
  // then, a shift simply goes over. Trading whole parts keeps the hours of rest around them.
  // Returns the schedule as it was at each price, because the last one is not always worth its changes.
  function evenOut(plan) {
    const result=[...plan],found=[],loads=loadsOf(plan.filter(shift=>shift.task.team_id===team)),target=targetOf(loads)
    const movable=result.flatMap((shift,at)=>shift.task.team_id===team&&!shift.pinned&&!shift.task.all_present&&shift.start>=moment+soonHours*hour&&shift.stop<=last?[at]:[])
    const loadAt=new Map(movable.map(at=>[at,loadOf(result[at].task,result[at].start,result[at].stop)]))
    const has=(at,id)=>result[at].people.some(person=>person.id===id)
    const swap=(shift,out,into)=>({...shift,people:shift.people.map(person=>person.id===out?members[index.get(into)]:person)})
    // Going back to someone who had the place saves a change.
    const newTo=(at,id)=>Number(!known.get(slot(result[at]))?.has(id)),refused=new Set(),version=members.map(()=>0)
    const slotsOf=new Map(members.map(({id})=>[id,new Set()]))
    for(const [at,shift] of result.entries())for(const {id} of shift.people)slotsOf.get(id)?.add(at)
    const loadPerHour=loads.reduce((sum,[all])=>sum+all,0)*hour/whole
    const places=Math.max(fewestPlaces,placesPerShift*Math.ceil((until-from)/hour*loadPerHour/usual))
    let level=0,changes=result.reduce((sum,shift)=>sum+(shift.task.team_id===team?news(shift):0),0)
    for(let step=0;step<mostSteps;step++){
      const chosen=new Set(weights.flatMap((_,key)=>{
        const order=members.map((_,i)=>i).sort((a,b)=>offBy(loads[b][key],target[b][key])-offBy(loads[a][key],target[a][key]))
        return [...order.slice(0,looked),...order.slice(-looked)]
      }))
      const mine=new Map([...chosen].map(i=>[i,movable.filter(at=>has(at,members[i].id))])),options=[],list=[...chosen].sort((a,b)=>a-b)
      for(const [k,from] of list.entries())for(const to of list.slice(k+1)){
        const [a,b]=[members[from].id,members[to].id]
        const items=[...mine.get(from).filter(at=>!has(at,b)).map(at=>({at,sign:1})),...mine.get(to).filter(at=>!has(at,a)).map(at=>({at,sign:-1}))].sort((x,y)=>x.at-y.at)
        for(let begin=0;begin<items.length;begin++){
          const change=[0,0,0]
          let news=0
          for(let end=begin;end<items.length&&result[items[end].at].stop-result[items[begin].at].start<=day;end++){
            const {at,sign}=items[end],load=loadAt.get(at)
            for(let i=0;i<3;i++)change[i]+=sign*load[i]
            news+=sign>0?newTo(at,b)-newTo(at,a):newTo(at,a)-newTo(at,b)
            let gain=0
            for(let i=0;i<3;i++)gain+=weights[i]*(offBy(loads[from][i],target[from][i])**2+offBy(loads[to][i],target[to][i])**2-
              offBy(loads[from][i]-change[i],target[from][i])**2-offBy(loads[to][i]+change[i],target[to][i])**2)
            const left=gain-news*prices[level]
            if(left>1e-6&&(news<=0||changes+news<=places))options.push({left,from,to,news,change:[...change],items:items.slice(begin,end+1),key:[from,version[from],to,version[to],items[begin].at,items[end].at].join()})
          }
        }
      }
      options.sort((a,b)=>b.left-a.left)
      const best=options.filter(({key})=>!refused.has(key)).slice(0,mostTried).find(({from,to,items,key})=>{
        const good=[[from,1],[to,-1]].every(([i,side])=>{
          const before=slotsOf.get(members[i].id),after=new Set(before)
          for(const {at,sign} of items)if(sign===side)after.delete(at)
          else after.add(at)
          return allowed(members[i].id,...[before,after].map(slots=>[...slots].map(at=>result[at])))
        })
        if(!good)refused.add(key)
        return good
      })
      if(!best){
        found.push([...result])
        if(++level===prices.length||level>=fairAt&&excess(loads,target)<=0)break
        continue
      }
      const {from,to,change,items}=best
      for(const {at,sign} of items){
        const [out,into]=(sign>0?[from,to]:[to,from]).map(i=>members[i].id)
        result[at]=swap(result[at],out,into)
        slotsOf.get(out).delete(at)
        slotsOf.get(into).add(at)
      }
      change.forEach((value,i)=>{loads[from][i]-=value;loads[to][i]+=value})
      version[from]++;version[to]++
      changes+=best.news
    }
    return [...found,result]
  }
  return {rate,evenOut}
}

// Fewer open places first, then fewer people over the limit on duty, and then the most even load for the fewest changes.
export const better=(a,b)=>(a.open-b.open||a.passed-b.passed||a.cost-b.cost)<0
