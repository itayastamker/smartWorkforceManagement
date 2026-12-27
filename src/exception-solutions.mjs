// Ways out of an exception in the workload: who can take a shift, or trade one, without a new exception for anybody.
// Only the shifts in the answer change. Nothing here saves anything.
import { createHash } from 'node:crypto'
import { stretchesOf } from './duty-stretch.mjs'
import { Diary, restRules } from './workspace-calendar.mjs'
import { farAbove, limitBreaks, loadOutliers, shortRests, teamLoads } from './workload-exceptions.mjs'

const hour=3600000,day=24*hour
// A trade looks at the people of the team with the least work. In a team of 1,000 that is more than enough.
const mostPartners=60
const mostSteps=4
const mostOptions=3
const weights={night:2,active:1,total:0.5}
// Every person whose shift changes has to be told, the more so when it starts soon.
const priceOf=(shift,now)=>30+(shift.start-now<day?120:0)
const keyOf=shift=>`${shift.task.id}:${shift.start}:${shift.stop}`

// A deputy who may change shifts needs the hours of the whole team, as its manager does.
const teamView=context=>context.role==='employee'?{...context,role:'manager'}:context

// Everything about one team that decides who can take a shift.
function teamDesk(workspace,account,given,team) {
  const context=teamView(given)
  const now=Date.parse(workspace.moment()+'Z')

  const tasks=workspace.tasks(context).filter(task=>task.team_id===team),{clashes,resting,limits}=restRules(tasks)
  const follows=new Map(tasks.map(task=>[task.id,task.follows_task_id]))
  const {from,to,teams}=teamLoads(workspace,account,context,{id:team}),{members,usual,extra}=teams.get(team)
  const loads=new Map(members.map(member=>[member.person.id,member]))
  const shifts=workspace.savedShifts({role:'owner'},{from:new Date(now-3*day).toISOString().slice(0,10)})
  const booked=new Map(members.map(member=>[member.person.id,new Diary()]))
  for(const shift of shifts)for(const {id} of shift.people)booked.get(id)?.add(shift)
  for(const event of workspace.eventAssignments({role:'owner'},new Date(now-3*day).toISOString().slice(0,10),'9999-12-31'))
    booked.get(event.id)?.add({start:Date.parse(event.start_at+'Z'),stop:Date.parse(event.end_at+'Z')})
  const absences=Map.groupBy([...workspace.approvedAbsences(account.id,{role:'owner'},new Date(now-day).toISOString().slice(0,10),'9999-12-31'),...workspace.refusals()],row=>row.account_id)
  const away=(id,shift)=>(absences.get(id)||[]).some(row=>row.starts<shift.stop&&row.stops>shift.start)
  const movable=shift=>shift.task&&shift.task.team_id===team&&!shift.locked&&!shift.task.all_present
  const upcoming=id=>[...booked.get(id)].filter(movable)
  const possible=(id,shift)=>!away(id,shift)&&!clashes(booked.get(id),shift,limits?.longest,limits?.least)

  // What a shift adds to the loads that are compared.
  function sizeOf(shift) {
    if(shift.date<from||shift.date>to)return {total:0,active:0,night:0}
    const total=(shift.stop-shift.start)/hour,sleeps=resting(shift)
    return {total,active:sleeps?0:total,night:sleeps?0:shift.night/hour}
  }
  const measures=Object.keys(weights)
  const change=(shift,back)=>Object.fromEntries(measures.map(key=>[key,(back?sizeOf(back)[key]:0)-sizeOf(shift)[key]]))
  // How much closer to the usual load of the team both people get.
  function gainOf(mine,theirs,delta) {
    if(!usual)return 0
    return measures.reduce((sum,key)=>{
      const a=mine[key]-usual[key],b=theirs[key]-usual[key]
      return sum+weights[key]*(a*a+b*b-(a+delta[key])**2-(b-delta[key])**2)
    },0)
  }
  // Nobody may become an exception because of the answer.
  const tooMuch=(load,delta,sign)=>usual&&['night','active'].some(key=>sign*delta[key]>0&&farAbove(load[key]+sign*delta[key],usual[key],extra[key]))
  function breaksOf(id) {
    const items=[...booked.get(id)],active=items.filter(item=>!item.task||!resting(item))
    return [...(limits?stretchesOf(items,limits.least).filter(({start,stop})=>stop-start>limits.longest).map(({start,stop})=>({start,until:stop,over:stop-start-limits.longest})):[]),
      ...shortRests(active,follows).map(({start,stop,until})=>({start,until,over:8*hour-(stop-start)}))].filter(({until})=>until>now)
  }
  const passed=id=>breaksOf(id).reduce((sum,{over})=>sum+over,0)
  return {now,loads,members,usual,extra,from,to,shifts,booked,limits,away,upcoming,possible,sizeOf,measures,change,gainOf,tooMuch,breaksOf,passed}
}

// Who can take an open place without a new exception, the ones with the least work first.
export function freeFor(workspace,account,context,wanted) {
  const {shifts,members,possible,sizeOf,tooMuch,passed,booked}=teamDesk(workspace,account,context,wanted.task.team_id)
  const shift=shifts.find(item=>keyOf(item)===keyOf(wanted)),size=sizeOf(shift)
  return members.filter(member=>{
    const {id}=member.person
    if(shift.people.some(person=>person.id===id)||!possible(id,shift)||tooMuch(member,size,1))return false
    const before=passed(id)
    booked.get(id).add(shift)
    const after=passed(id)
    booked.get(id).delete(shift)
    return after<=before
  }).sort((a,b)=>a.active-b.active||a.total-b.total||a.person.id.localeCompare(b.person.id)).map(({person})=>person)
}

export function solveException(workspace,account,context,{kind,personId,start}) {
  const person=workspace.roster(context).find(person=>person.id===personId)
  if(!person)return null
  const team=person.team_id
  const exception=kind==='load'?loadOutliers(workspace,account,teamView(context),{id:team}).found.find(item=>item.person.id===personId):
    limitBreaks(workspace,context,team).find(item=>item.kind===kind&&item.person.id===personId&&item.start===start)
  if(!exception)return null
  const {now,loads,members,usual,extra,from,to,booked,limits,away,upcoming,possible,sizeOf,measures,change,gainOf,tooMuch,breaksOf,passed}=teamDesk(workspace,account,context,team)

  const act=({shift,to:other,back})=>{
    booked.get(personId).delete(shift);booked.get(other).add(shift)
    if(back){booked.get(other).delete(back);booked.get(personId).add(back)}
    const delta=change(shift,back),mine=loads.get(personId),theirs=loads.get(other)
    for(const key of measures){mine[key]+=delta[key];theirs[key]-=delta[key]}
  }
  const undo=({shift,to:other,back})=>{
    booked.get(other).delete(shift);booked.get(personId).add(shift)
    if(back){booked.get(personId).delete(back);booked.get(other).add(back)}
    const delta=change(shift,back),mine=loads.get(personId),theirs=loads.get(other)
    for(const key of measures){mine[key]-=delta[key];theirs[key]+=delta[key]}
  }
  const solved=()=>kind==='load'?!['night','active'].some(key=>farAbove(loads.get(personId)[key],usual[key],extra[key])):
    !breaksOf(personId).some(item=>item.start<exception.stop&&item.until>exception.start)
  // Which of this person's shifts are worth moving: the ones in the stretch or around the short rest, or the heavy ones.
  function given() {
    if(kind!=='load')return upcoming(personId).filter(shift=>shift.start<=exception.stop&&shift.stop>=exception.start)
    const heavy=exception.measures.map(({key})=>key)
    return upcoming(personId).filter(shift=>heavy.some(key=>sizeOf(shift)[key]>0))
  }

  // Every single step that helps, the best first. A step hands one shift over, or trades it for a lighter one.
  function steps(without) {
    const found=[],mine=loads.get(personId),others=members.filter(member=>member.person.id!==personId&&!without.has(member.person.id)&&!passed(member.person.id))
    const heavy=kind==='load'?exception.measures.map(({key})=>key):null
    const lightest=[...others].sort((a,b)=>kind==='load'?a[heavy[0]]-b[heavy[0]]||a.total-b.total:a.total-b.total).slice(0,mostPartners)
    const worse=passed(personId)
    const consider=(shift,member,back=null)=>{
      const delta=change(shift,back)
      if(tooMuch(member,delta,-1)||tooMuch(mine,delta,1))return
      const gain=gainOf(mine,member,delta)-priceOf(shift,now)-(back?priceOf(back,now)/2:0)
      if(kind==='load'&&(gain<=0||!heavy.some(key=>delta[key]<0)))return
      found.push({shift,to:member.person.id,back,gain})
    }
    for(const shift of given()){
      const mineBefore=booked.get(personId)
      for(const member of others)if(!shift.people.some(({id})=>id===member.person.id)&&possible(member.person.id,shift))consider(shift,member)
      mineBefore.delete(shift)
      // Without this shift the limit must be kept, or at least be passed by less.
      const helps=kind==='load'||passed(personId)<worse
      if(helps)for(const member of lightest){
        const id=member.person.id,theirs=booked.get(id)
        if(shift.people.some(person=>person.id===id)||away(id,shift))continue
        for(const back of upcoming(id)){
          if(back.start>shift.start+14*day||back.people.some(person=>person.id===personId)||!possible(personId,back))continue
          theirs.delete(back)
          if(possible(id,shift))consider(shift,member,back)
          theirs.add(back)
        }
      }
      mineBefore.add(shift)
      if(!helps)for(let i=found.length-1;i>=0&&found[i].shift===shift;i--)found.splice(i,1)
    }
    return found.sort((a,b)=>b.gain-a.gain||a.shift.start-b.shift.start||a.to.localeCompare(b.to))
  }

  const start0=new Map([...loads].map(([id,load])=>[id,{...load}])),nameOf=id=>loads.get(id).person
  // For a long stretch only the hours around it count. The same person may have another long one on a later day.
  const near=({start,stop})=>stop>now&&(kind!=='stretch'||start<exception.stop&&stop>exception.start)
  const longestOf=id=>limits?Math.max(0,...stretchesOf([...booked.get(id)],limits.least).filter(near).map(({start,stop})=>stop-start)):null
  const stretchBefore=new Map([...booked.keys()].map(id=>[id,longestOf(id)]))
  function describe(moves,done) {
    const ids=[personId,...new Set(moves.map(move=>move.to))]
    const changes=moves.flatMap(({shift,to:other,back})=>[{shift,out:personId,in:other},...back?[{shift:back,out:other,in:personId}]:[]])
    return {done,swaps:moves.map(({shift,to:other,back})=>({shift,back,other:other?nameOf(other):null})),moves:changes.map(({shift,out,in:other})=>({shift,out:nameOf(out),in:other?nameOf(other):null})),
      effects:ids.filter(Boolean).map(id=>({person:nameOf(id),before:start0.get(id),after:{...loads.get(id)},stretch:limits?[stretchBefore.get(id),longestOf(id)]:null})),
      token:createHash('sha256').update(JSON.stringify([kind,personId,start,changes.map(({shift,out,in:other})=>[keyOf(shift),shift.people.map(({id})=>id),out,other])])).digest('hex').slice(0,32)}
  }

  const options=[],used=new Set()
  for(let round=0;round<mostOptions;round++){
    const moves=[]
    while(moves.length<mostSteps&&!solved()){
      // A second answer starts with another person, so that there is a real choice.
      const tried=steps(moves.length?new Set():used)
      let best=null
      if(kind!=='load')for(const step of tried){
        act(step)
        const ends=solved()
        undo(step)
        if(ends){best=step;break}
      }
      best??=kind==='load'||moves.length<mostSteps-1?tried[0]:null
      if(!best)break
      act(best)
      moves.push(best)
    }
    if(moves.length){
      const done=solved()
      if(done||kind==='load')options.push(describe(moves,done))
      for(const move of moves)used.add(move.to)
    }
    for(const move of moves.toReversed())undo(move)
    if(!moves.length)break
  }
  // The other side of the choice: the limit is kept and a place waits for someone else. As few shifts as possible, and
  // standby before active work. When one is not enough, the end of the stretch goes.
  if(kind!=='load'){
    const mine=given().sort((a,b)=>a.start-b.start),diary=booked.get(personId)
    const ends=list=>{
      for(const shift of list)diary.delete(shift)
      const result=solved()
      for(const shift of list)diary.add(shift)
      return result
    }
    const single=mine.filter(shift=>ends([shift]))
      .sort((a,b)=>Boolean(b.task.standby)-Boolean(a.task.standby)||(a.stop-a.start)-(b.stop-b.start)||b.start-a.start)[0]
    let dropped=single?[single]:null
    for(let count=2;!dropped&&count<=mine.length;count++)if(ends(mine.slice(-count)))dropped=mine.slice(-count)
    if(dropped){
      const load=loads.get(personId),before={...load}
      for(const shift of dropped){
        diary.delete(shift)
        for(const key of measures)load[key]-=sizeOf(shift)[key]
      }
      const option=describe(dropped.map(shift=>({shift,to:null,back:null})),true)
      for(const shift of dropped)diary.add(shift)
      Object.assign(load,before)
      options.push({...option,opens:true})
    }
  }
  return {exception,person,from,to,usual,options,limits}
}
