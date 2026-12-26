import { Worker } from 'node:worker_threads'

// Planning can take seconds. A thread of its own does it, so that everyone else's pages keep opening.
let worker,last=0
const waiting=new Map()
function stop(failed,error) {
  if(worker!==failed)return
  worker=null
  for(const {reject} of waiting.values())reject(error)
  waiting.clear()
}
function start() {
  const started=new Worker(new URL('./leave-check-worker.mjs',import.meta.url),{execArgv:[]})
  started.on('message',({key,effect,error})=>{
    const request=waiting.get(key)
    waiting.delete(key)
    if(!waiting.size)started.unref()
    if(error)request?.reject(Error(error))
    else request?.resolve(effect)
  })
  started.on('error',error=>stop(started,error))
  started.on('exit',()=>stop(started,Error('The leave check stopped')))
  return started
}
// What approving a request would do, worked out on a copy of the database in memory.
export function checkLeave(path,accountId,requestId,now) {
  worker??=start()
  worker.ref()
  const key=++last
  return new Promise((resolve,reject)=>{
    waiting.set(key,{resolve,reject})
    worker.postMessage({key,path,accountId,requestId,now})
  })
}
