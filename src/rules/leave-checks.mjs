// What approving a leave would do to the schedule, worked out in advance and kept until something changes.
import { hourMs, newGaps, dayMs, slotKey } from './basics.mjs'
import { PlanRefused } from '../plan-check.mjs'
import { stretchLimits } from '../schedule.mjs'
import { nameInTeam } from '../words.mjs'
import { inHours, readableStamp } from './wording.mjs'
import { createHash } from 'node:crypto'

// Each person's hours from "from" to "until", and their longest stretch without a break of at least "off".
function dutyOf(list,from,until,off) {
  const people=new Map(),open=new Map()
  for(const {start,stop,people:assigned} of [...list].sort((a,b)=>a.start-b.start))for(const {id} of assigned){
    if(!people.has(id))people.set(id,{hours:0,stretch:0})
    const duty=people.get(id),run=open.get(id)
    duty.hours+=Math.max(0,Math.min(stop,until)-Math.max(start,from))/hourMs
    const next=run&&start-run.stop<off?{start:run.start,stop:Math.max(run.stop,stop)}:{start,stop}
    open.set(id,next)
    if(next.stop>from&&next.start<until)duty.stretch=Math.max(duty.stretch,(next.stop-next.start)/hourMs)
  }
  return people
}

export function leaveChecks({store,moment,saveTimes,shifts,nameOf,workspace,mayDecide,activityDuring}) {
  // Plans the schedule as if these requests were approved, reads the result and takes everything back.
  function tryLeaves(actor,requests,read) {
    return store.trial(()=>{
      const now=moment()
      for(const r of requests){
        const leaves_at=r.leaves_at<now?now:r.leaves_at
        store.requests.approveFrom(leaves_at.slice(0,10),r.id)
        saveTimes(r.id,r,{leaves_at,returns_at:r.returns_at})
      }
      shifts.sync(actor,'leave',undefined,false)
      return read()
    })
  }
  const openLeaves=()=>store.requests.waiting()
  // One whose time is over can only be rejected, so it does not count.
  const besides=request=>openLeaves().filter(r=>r.id!==request.id&&r.team_id===request.team_id&&r.returns_at>moment()&&r.leaves_at<request.returns_at&&r.returns_at>request.leaves_at)
  // Answers that were worked out in advance, by the schedule and the requests they stand for, and the last one shown for a request.
  // "ahead" are answers for the second request of a pair after the first is approved, by the pair they came from.
  const checks=new Map(),shown=new Map(),ahead=new Map()
  const checkKey=requests=>JSON.stringify([shifts.stateOf(store.teams.membership(requests[0].account_id)?.team_id??requests[0].team_id),
    ...(requests.length===2?requests:[...requests].sort((a,b)=>a.id-b.id)).map(r=>[r.id,r.leaves_at,r.returns_at])])
  // Two requests are tried one after the other, the way they are approved. Each approval plans around the one before it,
  // so the order matters, and trying both at once can leave other shifts open. More than two are tried at once, because
  // every order would take too long. That tells if there will be a gap, but not exactly where.
  function tryTogether([first,...others]) {
    if(others.length!==1)return {effect:tryApproval([first,...others])}
    const compared=compareTeam(first)
    let next=null
    const both=()=>tryLeaves(null,[first],()=>{
      // This is the situation right after the first approval, so the answer and the plan also serve the second one then.
      const key=checkKey(others),own=compareTeam(others[0])
      return tryLeaves(null,others,()=>{
        next={key,effect:own(),plan:shifts.latestPlan()}
        return compared()
      })
    })
    try{return {effect:both(),next}}
    catch(error){
      if(error instanceof PlanRefused)return {effect:{blocked:error.message}}
      throw error
    }
  }
  const unknown=effect=>Boolean(effect.blocked||effect.failed)
  function answerFor(request) {
    const alone=checks.get(checkKey([request]))?.effect,others=besides(request)
    if(!alone){
      const before=shown.get(request.id)
      return before?{...before,updating:true}:{pending:true}
    }
    if(alone.blocked||alone.failed)return alone
    const together=others.length?checks.get(checkKey([request,...others]))?.effect:{gaps:[]}
    const effect={...alone,others:others.length,names:others.map(r=>nameOf(r.account_id)),together:together?.gaps||[],
      ...together&&unknown(together)?{unsure:true}:{}}
    if(!together)return {...effect,combining:true}
    shown.set(request.id,effect)
    return effect
  }
  function tryApproval(requests,tried=()=>{}) {
    const compared=compareTeam(requests[0])
    try{return tryLeaves(null,requests,()=>{tried();return compared()})}
    catch(error){
      if(error instanceof PlanRefused)return {blocked:error.message}
      throw error
    }
  }
  // Remembers a team's schedule now. The function it returns says what became worse since then.
  function compareTeam(request) {
    const team=store.teams.membership(request.account_id)?.team_id??request.team_id
    const read=()=>workspace.savedShifts({role:'owner'},{team})
    const before=read(),mine=workspace.savedShifts({role:'owner'},{person:request.account_id}).filter(shift=>!shift.locked)
    return ()=>{
      const after=read(),gaps=newGaps(before,after),worse=[]
      const limits=stretchLimits(workspace.tasks({role:'owner'}).filter(task=>task.team_id===team))
      // Loads are compared over the whole weeks that the leave touches, Sunday to Saturday.
      const first=Date.parse(request.leaves_at.slice(0,10)),last=Date.parse(request.returns_at.slice(0,10))
      const from=first-new Date(first).getUTCDay()*dayMs,until=last+(7-new Date(last).getUTCDay())*dayMs
      const [old,now]=[before,after].map(list=>dutyOf(list,from,until,limits?.least??8*hourMs))
      const longest=(limits?.longest??12*hourMs)/hourMs
      const tired=[...now].filter(([id,{stretch}])=>stretch>longest&&stretch>(old.get(id)?.stretch||0)).sort(([,a],[,b])=>b.stretch-a.stretch)
      const names=new Map(workspace.roster({role:'owner'}).map(person=>[person.id,nameInTeam(person)]))
      if(tired.length)worse.push(`פחות מנוחה: ${tired.slice(0,3).map(([id,{stretch}])=>`${nameOf(id)} ${inHours(stretch)} שעות ברצף`).join(', ')}${tired.length>3?` ועוד ${tired.length-3}`:''}. הרצף הרגיל בצוות הוא עד ${inHours(longest)} שעות.`)
      // Uneven work is a warning only when the difference grows by more than one shift.
      const present=workspace.roster({role:'owner'}).filter(person=>person.team_id===team&&person.role==='employee'&&person.id!==request.account_id)
      const range=duty=>{
        const hours=present.map(({id})=>duty.get(id)?.hours||0)
        return Math.max(0,...hours)-Math.min(...hours,Infinity)
      }
      const step=Math.max(0,...after.map(shift=>shift.stop-shift.start))/hourMs,[was,is]=[range(old),range(now)]
      if(present.length>1&&is-was>step)worse.push(`עומס לא מאוזן: הפער בין חברי הצוות יגיע ל־${inHours(is)} שעות בשבוע, במקום ${inHours(was)}.`)
      const kept=new Map(before.map(shift=>[slotKey(shift),shift]))
      const same=(a,b)=>a.people.length===b.people.length&&a.people.every(({id})=>b.people.some(person=>person.id===id))
      const changed=after.filter(shift=>!kept.has(slotKey(shift))||!same(shift,kept.get(slotKey(shift)))).length
      const token=gaps.length||worse.length?createHash('sha256').update(JSON.stringify([gaps,worse])).digest('hex').slice(0,32):''
      return {gaps,worse,changed,token,...replacementsFor(mine,request),
        tired:tired.map(([id,{stretch}])=>({name:names.get(id)||nameOf(id),hours:stretch})),longest,uneven:present.length>1&&is-was>step?[is,was]:null}
    }
  }
  // Who took over the shifts that a person had during a leave, in words for a notice.
  function replacementsFor(before,{leaves_at,returns_at}) {
    const starts=Date.parse(leaves_at+'Z'),stops=Date.parse(returns_at+'Z')
    const affected=before.filter(shift=>shift.start<stops&&shift.stop>starts)
    if(!affected.length)return {replacements:'לא היו משמרות בזמן הזה, ולכן אין צורך במחליפים.',swaps:[]}
    const now=new Map(workspace.savedShifts({role:'owner'},{from:affected[0].date,end:affected.at(-1).date}).map(shift=>[slotKey(shift),shift]))
    const swaps=affected.map(shift=>{
      const after=now.get(slotKey(shift)),had=new Set(shift.people.map(({id})=>id))
      const found=after?.people.filter(({id})=>!had.has(id))||[],other=after?.missing>shift.missing?'נשאר מקום פנוי':'השעות חולקו מחדש'
      return {title:shift.task.title,starts:shift.start,stops:shift.stop,who:found.map(nameInTeam).join(', ')||other,full:found.map(({id})=>nameOf(id)).join(', ')||other}
    })
    const rows=swaps.slice(0,6).map(({title,starts,full})=>`${title} ${readableStamp(new Date(starts).toISOString().slice(0,16))}: ${full}`)
    return {swaps,replacements:'מחליפים: '+rows.join('; ')+(affected.length>6?`; ועוד ${affected.length-6} משמרות`:'')+'.'}
  }
  const methods={
    // What approving a request would do to the schedule. The token stands for its warnings and is empty when there are none.
    leaveEffect(id,context,request) {
      if(!mayDecide(context,request)||request.returns_at<=moment())return null
      const blocked=activityDuring(request)
      if(blocked)return {blocked}
      const effect=tryApproval([request]),others=besides(request)
      if(effect.blocked)return effect
      // Each request may be fine alone and still not fit together with the others.
      const together=others.length?tryTogether([request,...others]).effect:{gaps:[]}
      return {...effect,others:others.length,names:others.map(r=>nameOf(r.account_id)),together:together.gaps||[],...unknown(together)?{unsure:true}:{}}
    },
    // The same answer, worked out in advance. "updating" marks an answer from before the last change,
    // and "combining" one that still misses what happens together with the other open requests.
    savedEffect(id,context,request) {
      if(!mayDecide(context,request)||request.returns_at<=moment())return null
      const blocked=activityDuring(request)
      if(blocked)return {blocked}
      return answerFor(request)
    },
    // What still has to be worked out: every open request alone, those that leave first before the others,
    // and then the requests of a team for the same time together.
    missingChecks() {
      const open=openLeaves().filter(request=>request.returns_at>moment()&&!activityDuring(request))
      const jobs=new Map([...open.map(request=>[request]),...open.map(request=>[request,...besides(request)])]
        .map(requests=>[checkKey(requests),requests.length===2?requests.map(({id})=>id):requests.map(({id})=>id).sort((a,b)=>a-b)]))
      // An answer for after an approval stays as long as the pair it was worked out with.
      for(const [key,pair] of ahead)if(!jobs.has(pair))ahead.delete(key)
      for(const known of [checks,shifts.prepared])for(const key of known.keys())if(!jobs.has(key)&&!ahead.has(key))known.delete(key)
      for(const id of shown.keys())if(!open.some(request=>request.id===id))shown.delete(id)
      return [...jobs].filter(([key])=>!checks.has(key)).map(([key,ids])=>({key,ids}))
    },
    // The check that the approval of this request still needs. A leave that is under way starts from the minute it is
    // approved, so an earlier plan doesn't fit it.
    ownCheck(id) {
      const request=openLeaves().find(row=>row.id===id),now=moment()
      if(!request||request.returns_at<=now||activityDuring(request))return null
      const key=checkKey([request])
      return !checks.has(key)||request.leaves_at<now?{key,ids:[id]}:null
    },
    // Tries these requests on a copy of the database.
    checkLeaves(ids) {
      const open=new Map(openLeaves().map(row=>[row.id,row])),requests=ids.map(id=>open.get(id))
      if(!requests.every(Boolean))return null
      const key=checkKey(requests)
      if(requests.length>1)return {key,...tryTogether(requests)}
      let plan=null
      const effect=tryApproval(requests,()=>{plan=shifts.latestPlan()})
      return {key,effect,plan}
    },
    keepCheck({key,effect,plan,next}) {
      checks.set(key,{effect})
      if(next){
        checks.set(next.key,{effect:next.effect})
        shifts.prepared.set(next.key,next.plan)
        ahead.set(next.key,key)
      }
      if(plan)shifts.prepared.set(key,plan)
      // Remembers the finished answers, to show them while the next ones are worked out.
      for(const request of openLeaves())answerFor(request)
    }
  }
  return {methods,compareTeam,shown}
}
