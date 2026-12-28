// Synthetic local benchmark. Never open an existing database or contact a remote host.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { randomBytes, createHash } from 'node:crypto'
import { openPilot } from '../src/pilot.mjs'
import { calendarPeriod } from '../src/workspace-calendar.mjs'

const root=await mkdtemp(join(tmpdir(),'pilot-load-'))
const today=calendarPeriod().current.toISOString().slice(0,10)
const end=new Date(Date.parse(today)+6*86400000).toISOString().slice(0,10)
const users=[]
function seed(){
  const pilot=openPilot(root)
  try{
    for(let org=0;org<10;org++){
      let owner, space, db
      for(let n=0;n<100;n++){
        const username='bench'+org+'x'+n
        const {id,error}=pilot.register({first:username,last:'Sample',email:username+'@example.test',teamName:'Office '+org,code:n?pilot.invite(space,owner,1):null,
          samples:false,today,salt:randomBytes(16).toString('hex'),verifier:randomBytes(64).toString('hex')})
        if(error)throw Error('Seed failed')
        if(n<10){
          const token=randomBytes(32).toString('base64url')
          const hash=createHash('sha256').update(token).digest('hex')
          pilot.startSession(hash,id,Math.floor(Date.now()/1000)+3600)
          if(!n){
            owner=id
            const active=pilot.session(hash)
            space=active.space
            db=active.db
          }
          users.push({username,cookie:'workforce_session='+token})
        }
        if(n===1)db.prepare("UPDATE account_memberships SET role='manager' WHERE account_id=?").run(id)
      }
      for(const [name,start,finish] of [['Desk','08:00','16:00'],['Service','13:00','21:00']]){
        const result=db.prepare(`INSERT INTO account_tasks(team_id,title,start_date,end_date,start_time,end_time,created_by)
          VALUES (1,?,?,?,?,?,?)`).run(name,today,end,start,finish,owner)
        db.prepare('INSERT INTO account_task_staffing VALUES (?,3)').run(result.lastInsertRowid)
      }
    }
  }finally{pilot.close()}
}

let child,exited
try{
  seed()
  child=spawn(process.execPath,['src/account-server.mjs'],{
    env:{...process.env,ACCOUNT_DB:'',RAILWAY_ENVIRONMENT_ID:'',ACCOUNT_PUBLIC_ORIGIN:'',ACCOUNT_PILOT_DIR:root,
      ACCOUNT_PILOT_LIMIT:'10',ACCOUNT_PORT:'0'},stdio:['ignore','pipe','inherit']})
  exited=once(child,'exit')
  const output=createInterface({input:child.stdout})
  const [line]=await once(output,'line',{signal:AbortSignal.timeout(10000)})
  output.close()
  const server=new URL(line.split(' ').at(-1))
  if(server.hostname!=='127.0.0.1')throw Error('Benchmark requires loopback')
  const routes=['/overview','/requests','/calendar','/workload','/people']
  console.log('1000 accounts, 10 spaces, 100 distinct pre-authenticated sessions per round, '+process.version)
  for(let round=0;round<3;round++){
    const start=performance.now()
    const results=await Promise.all(users.map(async({username,cookie},i)=>{
      const route=routes[(i+round)%routes.length]
      const began=performance.now()
      const response=await fetch(server.origin+route,{redirect:'manual',headers:{cookie},signal:AbortSignal.timeout(30000)})
      const html=await response.text()
      return {ms:Math.ceil(performance.now()-began),ok:response.status===200&&html.includes(username)}
    }))
    const times=results.map(r=>r.ms).sort((a,b)=>a-b)
    const errors=results.filter(r=>!r.ok).length
    console.log(JSON.stringify({round:round+1,elapsedMs:Math.ceil(performance.now()-start),errors,p50:times[49],p95:times[94],max:times[99],over1000ms:times.filter(x=>x>1000).length}))
    if(errors)process.exitCode=1
  }
}finally{
  if(child){child.kill();await exited}
  await rm(root,{recursive:true,force:true})
}
