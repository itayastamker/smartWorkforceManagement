import { DatabaseSync } from 'node:sqlite'
import { parentPort } from 'node:worker_threads'
import { accountWorkspace } from './account-workspace.mjs'
import { tryChange } from './assistant-changes.mjs'

function copyOf(path) {
  const db=new DatabaseSync(':memory:',{enableForeignKeyConstraints:false})
  db.exec('PRAGMA busy_timeout=3000')
  db.prepare('ATTACH ? AS source').run(path)
  // One transaction reads everything from the same moment.
  db.exec('BEGIN')
  const objects=db.prepare("SELECT type,name,sql FROM source.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all()
  const quoted=name=>`"${name.replaceAll('"','""')}"`
  for(const {name,sql} of objects.filter(({type})=>type==='table')){
    db.exec(sql)
    db.exec(`INSERT INTO main.${quoted(name)} SELECT * FROM source.${quoted(name)}`)
  }
  for(const {sql} of objects.filter(({type})=>type!=='table'))db.exec(sql)
  db.exec('COMMIT; DETACH source; PRAGMA foreign_keys=ON')
  return db
}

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
