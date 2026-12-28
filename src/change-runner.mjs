import { randomBytes } from 'node:crypto'
import { PlanMissing } from './plan-check.mjs'
import { plansAhead } from './leave-check.mjs'
import { log } from './log.mjs'
import { outOfDate } from './assistant-changes.mjs'
import { isCommander } from './permissions.mjs'

// Runs every change that needs a plan. The plan is made on another thread, so that everyone's pages keep opening.
export function changeRunner({location,store,workspace,checks,changes}) {
  // Which workspace method an action called, so that a worker can make the same call on a copy. A step for the sign-in
  // directory stays here, because the plan does not depend on it.
  let called=null

  const planner=workspace&&new Proxy(workspace,{get(target,name){
    const value=target[name]
    return typeof value==='function'?(...args)=>{called={name,args:args.filter(arg=>typeof arg!=='function')};return value.apply(target,args)}:value
  }})

  const copyOf=data=>data instanceof URLSearchParams?new URLSearchParams(data):data

  // Changes that need a plan for the same team wait for each other. Otherwise each one saved would spoil the plans of the rest.
  const lines=new Map()

  async function inLine(teams,work) {
    const before=teams.map(team=>lines.get(team)),turn=(async()=>{
      await Promise.all(before)
      return work()
    })(),done=turn.then(()=>{},()=>{})
    for(const team of teams)lines.set(team,done)
    try{return await turn}
    finally{for(const team of teams)if(lines.get(team)===done)lines.delete(team)}
  }

  // Runs an action. A plan that it needs is made on another thread first, so that everyone's pages keep opening. When the
  // schedule changes on the way the plan is made again, and after a few times it is made here.
  const lastRound=6

  async function perform(operation,account,given,allowed) {
    // An action that needs no new plan is done at once.
    const first=await attempt(operation,account,given,allowed,0)
    return first.missing?inLine(first.missing,()=>attempt(operation,account,given,allowed,lastRound)):first
  }

  async function attempt(operation,account,given,allowed,rounds) {
    let plans=[],failed=false
    for(let round=0;;round++){
      const context=workspace.context(account.id),data=copyOf(given)
      if(!allowed(context))return {refused:true}
      const update=()=>operation.update(account,context,data)
      if(rounds&&round>=rounds||!location())return {error:await update(),data}
      try{return {error:await workspace.withPlans(plans,update),data}}
      catch(error){
        if(!(error instanceof PlanMissing))throw error
        if(!rounds)return {missing:error.teams}
      }
      try{plans=await plansAhead(location(),called,Date.now())}
      catch(error){
        log.failure('Planning ahead failed',error)
        if(failed)round=rounds
        failed=true
      }
    }
  }

  // Shifts for people who joined with a code. A whole team can join within seconds, so everyone who joins while a plan is
  // being made shares the next one.
  let joinPlan=null,joinedSince=false

  function planJoined() {
    joinedSince=true
    return joinPlan??=(async()=>{
      while(joinedSince){
        joinedSince=false
        const owner={id:store.people.ownerIds()[0]?.account_id}
        const {error}=await perform({update:()=>planner.planJoined(owner.id)},owner,new URLSearchParams(),()=>!joinedSince)
        if(error)log.error('Planning for new members was refused')
      }
    })().catch(error=>log.failure('Planning for new members failed',error)).finally(()=>{
      joinPlan=null
      checks.refresh()
    })
  }

  // Planning a team again, one run for each team. The page asks when it is done.
  const replans=new Map()

  function startReplan(account,data) {
    const team=Number(data.get('team')),known=replans.get(team)
    if(known?.running)return known
    const job={id:randomBytes(9).toString('base64url'),team,running:true}
    const make=()=>workspace.replan(account.id,workspace.context(account.id),data)
    replans.set(team,job)
    job.done=inLine([team],async()=>{
      if(!location())return make()
      const state=workspace.teamState(team)
      for(let round=0;round<2;round++){
        const plans=await plansAhead(location(),{name:'replan',args:[account.id,workspace.context(account.id),data]},Date.now())
        if(workspace.teamState(team)!==state)return null
        try{return workspace.withPlans(plans,make)}
        catch(error){if(!(error instanceof PlanMissing))throw error}
      }
      return null
    }).then(result=>{job.result=result},error=>{
      log.failure('Replan failed',error,{team})
      job.failed=true
    }).finally(()=>{
      job.running=false
      checks.refresh()
    })
    return job
  }

  // Makes a change that the assistant prepared and this commander approved. Returns an error text, or nothing.
  async function approvePrepared(account,data) {
    const id=Number(data.get('change'))||0,change=changes.get(account.id,id)
    if(change?.state!=='pending')return change?.state==='expired'?'ההצעה ישנה מדי. אפשר לבקש מהעוזר להכין אותה שוב.':'ההצעה כבר טופלה.'
    // The page may show an earlier version of the same proposal.
    if(change.digest!==data.get('digest'))return outOfDate
    let stale=false
    const outcome=await perform({update:()=>{
      const failed=changes.make(planner,account.id,change)
      stale=Boolean(failed?.stale)
      return failed?.error
    }},account,new URLSearchParams(),isCommander)
    if(outcome.refused)return 'אין לך כבר הרשאה לשינוי הזה.'
    if(!outcome.error)return
    if(!stale)return outcome.error
    return await changes.refresh(account.id,change)||outcome.error
  }

  return {planner, perform, planJoined, replans, startReplan, approvePrepared}
}
