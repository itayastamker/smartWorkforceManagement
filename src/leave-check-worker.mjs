import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { parentPort } from 'node:worker_threads'
import { accountWorkspace } from './account-workspace.mjs'

// What people read or received doesn't change a plan, so the same check isn't made again because of it.
const unrelated=new Set(['account_sessions','account_profile_details','account_request_views','activity_alerts','event_notices','shift_notices'])
const results=new Map()
function remembered(key,work) {
  if(!results.has(key)){
    if(results.size>=500)results.clear()
    results.set(key,work())
  }
  return results.get(key)
}

// Returns the copy together with a digest of what the plan is made from.
function copyOf(path) {
  const db=new DatabaseSync(':memory:',{enableForeignKeyConstraints:false})
  db.exec('PRAGMA busy_timeout=3000')
  db.prepare('ATTACH ? AS source').run(path)
  // One transaction reads everything from the same moment.
  db.exec('BEGIN')
  const objects=db.prepare("SELECT type,name,sql FROM source.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all()
  const quoted=name=>`"${name.replaceAll('"','""')}"`
  const digest=createHash('sha256').update(path)
  for(const {name,sql} of objects.filter(({type})=>type==='table')){
    db.exec(sql)
    db.exec(`INSERT INTO main.${quoted(name)} SELECT * FROM source.${quoted(name)}`)
    if(!unrelated.has(name))digest.update(name+JSON.stringify(db.prepare(`SELECT * FROM main.${quoted(name)}`).all()))
  }
  for(const {sql} of objects.filter(({type})=>type!=='table'))db.exec(sql)
  db.exec('COMMIT; DETACH source; PRAGMA foreign_keys=ON')
  return {db,digest:digest.digest('hex')}
}

parentPort.on('message',({key,path,accountId,requestId,now})=>{
  let db
  try{
    const copy=copyOf(path)
    db=copy.db
    // Time passing changes which shifts have started, so a result holds for a few minutes at most.
    const remember=(what,work)=>remembered([copy.digest,Math.floor(now/300000),what].join(),work)
    const workspace=accountWorkspace(db,()=>now),context=workspace.context(accountId)
    const request=workspace.requests(accountId,context).find(row=>row.id===requestId)
    const effect=request?remember(`${accountId} ${requestId}`,()=>workspace.leaveEffect(accountId,context,request,remember)):null
    parentPort.postMessage({key,effect})
  }catch(error){
    parentPort.postMessage({key,error:error.message})
  }finally{db?.close()}
})
