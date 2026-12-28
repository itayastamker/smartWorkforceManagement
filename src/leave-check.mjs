import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { log } from './log.mjs'

// Planning can take seconds. Threads of their own do it, so that everyone's pages keep opening.
const most=Math.max(1,Math.min(3,availableParallelism()-1))
const idle=[],queue=[],busy=new Map()
let threads=0
function assign() {
  while(queue.length&&(idle.length||threads<most+(queue[0].message.ids?0:1))){
    const thread=idle.pop()||start()
    thread.job=queue.shift()
    busy.set(thread.job,thread)
    thread.worker.ref()
    thread.worker.postMessage(thread.job.message)
  }
}
function start() {
  const worker=new Worker(new URL('./leave-check-worker.mjs',import.meta.url),{execArgv:[]}),thread={worker,job:null}
  threads++
  const stopped=thread.stop=error=>{
    if(thread.stopped)return
    thread.stopped=true
    threads--
    if(idle.includes(thread))idle.splice(idle.indexOf(thread),1)
    busy.delete(thread.job)
    thread.job?.reject(error)
    assign()
  }
  worker.on('message',({answer,error,stack})=>{
    // An answer that was already on its way when the thread was stopped. The thread must not get another job.
    if(thread.stopped)return
    const {resolve,reject}=thread.job
    busy.delete(thread.job)
    thread.job=null
    worker.unref()
    idle.push(thread)
    if(error)reject(Object.assign(Error(error),{stack}))
    else resolve(answer)
    assign()
  })
  worker.on('error',stopped)
  worker.on('exit',()=>stopped(Error('The leave check stopped')))
  return thread
}
function send(message,{first=false,signal}={}) {
  return new Promise((resolve,reject)=>{
    const job={message,resolve,reject}
    queue[first?'unshift':'push'](job)
    signal?.addEventListener('abort',()=>{
      if(queue.includes(job))queue.splice(queue.indexOf(job),1)
      reject(signal.reason)
      const thread=busy.get(job)
      thread?.worker.terminate()
      thread?.stop(signal.reason)
    })
    assign()
  })
}
// What approving these requests together would do, worked out on a copy of the database in memory.
export const checkLeaves=(path,ids,now,options)=>send({path,ids,now},options)
// The plans that a change needs. "name" is the workspace method that makes it. Someone waits for these, so they have a
// thread to themselves when the leave checks use all the others.
export const plansAhead=(path,{name,args},now)=>send({path,now,change:{name,args:args.map(value=>value instanceof URLSearchParams?{form:String(value)}:value)}},{first:true})
// What a change that an assistant prepares would do, and an answer that takes long to work out, for whoever waits for it.
export const attemptOnCopy=(path,attempt,now)=>send({path,now,attempt},{first:true})
export const askCopy=(path,name,args,now)=>send({path,now,ask:{name,args}},{first:true})

// Keeps the answers of a workspace ready.
export function leaveChecks(db,workspace) {
  const running=new Map(),tries=new Map()
  function run({key,ids},first) {
    if(running.has(key))return running.get(key).work
    const stop=new AbortController()
    const work=(async()=>{
      let answer
      try{answer=await checkLeaves(db.location(),ids,Date.now(),{first,signal:stop.signal})}
      catch(error){
        if(stop.signal.aborted)return
        log.failure('Leave check failed',error)
      }
      // The schedule may have changed on the way, and then the answer belongs to the new one. The second time it counts as failed.
      const again=(tries.get(key)||0)+1
      if(answer)workspace.keepCheck(answer)
      if(answer?.key===key)tries.delete(key)
      else if(again<2)tries.set(key,again)
      else{
        tries.delete(key)
        workspace.keepCheck({key,effect:{failed:true}})
      }
    })().finally(()=>running.delete(key))
    running.set(key,{work,stop})
    return work
  }
  // Starts only as much as can run now, so that the next change is not kept waiting behind old work.
  function refresh() {
    if(!db.location())return
    const missing=workspace.missingChecks()
    // Work for a schedule that has changed since is of no use to anyone.
    for(const [key,{stop}] of running)if(!missing.some(job=>job.key===key))stop.abort()
    for(const job of missing){
      if(running.size>=most)break
      if(!running.has(job.key))run(job).then(refresh).catch(error=>log.failure('Leave check failed',error))
    }
  }
  // Resolves when the answer for this request alone is there, so that its approval has a plan to use.
  async function ready(id) {
    for(let round=0;round<3&&db.location();round++){
      const job=workspace.ownCheck(id)
      if(!job)return
      await run(job,true)
      // The answer is there, also when it has to be made again for every minute.
      if(!workspace.missingChecks().some(({key})=>key===job.key))return
    }
  }
  return {refresh,ready}
}
