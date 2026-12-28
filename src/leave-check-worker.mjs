import { parentPort } from 'node:worker_threads'
import { accountWorkspace } from './account-workspace.mjs'
import { tryChange } from './assistant-changes.mjs'
import { copyOf } from './data/copy.mjs'

// Runs a change on the copy, for the plans it needs. Its own answer comes when it is made on the real database.
function plansFor(workspace,{name,args}) {
  return workspace.plansFor(name,args.map(value=>value?.form===undefined?value:new URLSearchParams(value.form)))
}

parentPort.on('message',({path,ids,change,attempt,ask,now})=>{
  let db
  try{
    db=copyOf(path)
    const workspace=accountWorkspace(db,()=>now)
    parentPort.postMessage({answer:change?plansFor(workspace,change):attempt?tryChange(workspace,attempt):ask?workspace[ask.name](...ask.args):workspace.checkLeaves(ids)})
  }catch(error){
    parentPort.postMessage({error:error.message||error.name,stack:error.stack})
  }finally{db?.close()}
})
