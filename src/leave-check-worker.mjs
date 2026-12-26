import { DatabaseSync } from 'node:sqlite'
import { parentPort } from 'node:worker_threads'
import { accountWorkspace } from './account-workspace.mjs'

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

parentPort.on('message',({path,ids,now})=>{
  let db
  try{
    db=copyOf(path)
    parentPort.postMessage({answer:accountWorkspace(db,()=>now).checkLeaves(ids)})
  }catch(error){
    parentPort.postMessage({error:error.message})
  }finally{db?.close()}
})
