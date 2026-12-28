// Every form of the site, with real data: a failure in the middle of saving, someone who may not do it, and all of them at once.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test, { after, before } from 'node:test'
import { openAccountDatabase } from '../src/account-db.mjs'
import { accountWorkspace } from '../src/account-workspace.mjs'
import { demoAccounts } from '../src/demo-accounts.mjs'
import { addDemoData } from '../src/demo-data.mjs'
import { workspaceForms } from '../src/http/forms.mjs'

const folder=mkdtempSync(join(tmpdir(),'workforce-actions-')),base=join(folder,'base.sqlite')
const password='another-team-manager',people={}
let actions,copies=0
after(()=>rmSync(folder,{recursive:true,force:true}))

const formOf=fields=>{
  const data=new URLSearchParams()
  for(const [name,value] of Object.entries(fields))for(const one of [value].flat())data.append(name,one)
  return data
}
function copy() {
  const path=join(folder,`copy-${++copies}.sqlite`),db=openAccountDatabase(base)
  db.prepare('VACUUM INTO ?').run(path)
  db.close()
  return path
}
// Everything that is saved, except who is signed in.
function contents(db) {
  const hash=createHash('sha256'),tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'account_sessions' ORDER BY name").all()
  for(const {name} of tables)hash.update(name+JSON.stringify(db.prepare(`SELECT * FROM ${name}`).all()))
  return hash.digest('hex')
}

before(()=>{
  const db=openAccountDatabase(base),workspace=addDemoData(db)
  for(const {id,name} of db.prepare("SELECT id,first_name||' '||last_name AS name FROM accounts").all())people[name]=id
  const owner=people['נועה ברק'],manager=people['איתן שלו'],soldier=people['תמר גלעד'],other=people['גלי הראל']
  Object.assign(people,{owner,manager,soldier,other})
  const does=(name,fields)=>{
    const error=workspace[name](owner,new URLSearchParams(fields))
    assert.equal(error,undefined)
  }
  // What the demo does not have: an empty team, an archived one, someone without a team and someone who was removed.
  for(const name of ['Empty','Archived'])assert.equal(workspace.createTeam(new URLSearchParams({name}),owner),undefined)
  const team=name=>String(workspace.teams().find(item=>item.name===name).id),empty=team('Empty'),archived=team('Archived')
  does('archiveTeam',{teamId:archived})
  for(const id of ['W-FREE','W-REMOVED'])db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,id.toLowerCase()+'@example.test',id,'Synthetic','00','00')
  does('changeMembership',{accountId:'W-REMOVED',team:empty,role:'employee'})
  does('removePerson',{accountId:'W-REMOVED'})
  does('setApproval',{team:'1',accountId:manager,enabled:'1'})
  db.prepare('UPDATE accounts SET salt=?,verifier=? WHERE id=?').run('00',scryptSync(password,'00',64).toString('hex'),other)
  const day=days=>new Date(Date.parse(workspace.moment().slice(0,10))+days*86400000).toISOString().slice(0,10)
  const context=workspace.context(manager)
  assert.equal(workspace.markAway(manager,context,new URLSearchParams({person:people['רוני אדר'],from:day(10)+'T08:00',until:day(10)+'T12:00'})),undefined)
  const absence=workspace.urgentAbsences(context)[0].id
  const waiting=status=>db.prepare('SELECT id FROM account_requests WHERE status=? ORDER BY id DESC').get(status).id
  const task=db.prepare("SELECT id FROM account_tasks WHERE title='שמירה בשער'").get().id
  const event=db.prepare("SELECT id FROM account_events WHERE title='אימון ריענון'").get().id
  const [draft]=workspace.staffingQueue(context)
  const shift=workspace.savedShifts(context,{from:day(8)}).find(item=>item.task.id===task),chosen=shift.people[0]
  const hours={start:day(7),fromTime:'10:00',end:day(7),toTime:'12:00'}
  const newTask={team:'1',title:'Synthetic task',...hours,mode:'daily',headcount:'1',durationMode:'preferred',shiftHours:'2'}
  const mine=people['ליאור צור']
  // [address, who may, what the form sends]. "self" marks what everyone may do about themselves.
  actions=[
    ['/people/permissions','owner',{team:'1',accountId:manager,target:'manager',right:['staff']}],
    ['/people/deputy-approval','owner',{team:'1',accountId:people['אורי לביא'],enabled:'1'}],
    ['/people/approval','owner',{team:'1',accountId:manager,enabled:'0'}],
    ['/people/deputy','owner',{team:'1',accountId:mine}],
    ['/people/manager','owner',{team:'2',accountId:people['עמית סלע'],previousManager:other}],
    ['/people/teams','owner',{name:'Another'}],
    ['/people/teams/rename','owner',{teamId:empty,name:'Renamed'}],
    ['/people/teams/archive','owner',{teamId:empty}],
    ['/people/teams/restore','owner',{teamId:archived}],
    ['/people/remove','owner',{accountId:people['תום ניר']}],
    ['/people/restore','owner',{accountId:'W-REMOVED'}],
    ['/people/owners/appoint','owner',{accountId:people['אסף דרור']}],
    ['/people/assign','owner',{accountId:'W-FREE',team:'2',role:'employee'}],
    ['/people/transfer','owner',{accountId:people['איתמר ים'],team:'2',role:'employee',previousTeam:'3',previousRole:'employee'}],
    ['/people/transfer-inline','owner',{accountId:people['בר עמית'],team:'2',previousTeam:'3',previousRole:'employee'}],
    ['/events/dismiss','owner',{draft:String(draft.id)}],
    ['/calendar/staffing','manager',{staff:String(task),starts:String(shift.start),stops:String(shift.stop),date:shift.date,person:chosen.id}],
    ['/workload/replan','manager',{team:'1'}],
    ['/tasks','manager',newTask],
    ['/tasks/edit','manager',{...newTask,taskId:String(task),title:'Synthetic guard'}],
    ['/tasks/staffing','manager',{taskId:String(task),headcount:'2'}],
    ['/tasks/cancel','manager',{taskId:String(task)}],
    ['/requests/review','manager',{requestId:String(waiting('review')),decision:'approve'}],
    ['/requests/cancel','manager',{requestId:String(db.prepare("SELECT id FROM account_requests WHERE account_id=? AND status='approved'").get(people['מאיה כרמל']).id),reason:'Synthetic'}],
    ['/events','manager',{team:'1',title:'Synthetic activity',...hours,audience:'selected',participant:mine}],
    ['/events/replace','manager',{eventId:String(event),out:soldier,in:mine}],
    ['/events/cancel','manager',{eventId:String(event)}],
    ['/assistant/back','manager',{absence:String(absence)}],
    ['/notifications/reply','soldier',{eventId:String(event),answer:'declined'}],
    ['/requests','soldier',{start:day(12),end:day(12),reason:'Synthetic'},'self'],
    ['/account/profile','soldier',{firstName:'Synthetic',lastName:'Name'},'self'],
    ['/account/photo','soldier',{removePhoto:'1'},'self'],
    ['/assistant/keys','manager',{label:'Synthetic',scope:'ask'},'http']
  ].map(([path,who,fields,kind])=>({path,who,fields,kind}))
  db.close()
})

// The same forms that the site uses, on a database that fails at the write whose turn is "failAt".
function open(path) {
  const db=openAccountDatabase(path),state={writes:0,failAt:Infinity}
  const count=()=>{if(++state.writes===state.failAt)throw Error('The disk is full')}
  const watched={
    prepare(sql) {
      const ready=db.prepare(sql),writes=/^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(sql)
      return Object.fromEntries(['get','all','run'].map(how=>[how,(...values)=>{
        if(writes)count()
        return ready[how](...values)
      }]))
    },
    exec(sql) {
      if(sql==='COMMIT')count()
      return db.exec(sql)
    },
    location:()=>db.location()
  }
  const workspace=accountWorkspace(watched),{workspacePosts}=workspaceForms({workspace,planner:workspace})
  // Answers the questions that the site asks before it saves, as a person who agrees would.
  async function run({path,who,fields}) {
    const id=people[who],data=formOf(fields)
    if(path==='/workload/replan')return workspace.replan(id,workspace.context(id),data)
    for(let round=0;;round++){
      const context=workspace.context(id),request=path==='/requests/review'&&workspace.requests(id,context).find(row=>row.id===Number(fields.requestId))
      if(request)data.set('confirmed',workspace.leaveEffect(id,context,request).token||'')
      const answer=await workspacePosts[path].update({id},context,data)
      if(round>1||!answer?.warning&&!answer?.preview)return answer
      if(answer.warning)data.set('confirmed',answer.warning.token)
      else data.set('replace',answer.preview.token)
    }
  }
  return {db,state,run,workspace}
}
const succeeded=answer=>answer===undefined||typeof answer==='number'||Boolean(answer?.location)

test('A failure at any point of a save leaves everything as it was', {timeout:240000}, async()=>{
  for(const action of actions.filter(({kind})=>kind!=='http')){
    const whole=open(copy()),untouched=contents(whole.db)
    const answer=await whole.run(action)
    assert.ok(succeeded(answer),`${action.path}: ${JSON.stringify(answer)}`)
    const writes=whole.state.writes
    if(!['/workload/replan','/account/photo'].includes(action.path))assert.notEqual(contents(whole.db),untouched,action.path+' saves something')
    whole.db.close()
    const broken=open(copy())
    for(const point of new Set([1,2,3,4,Math.ceil(writes/2),writes-1,writes].filter(point=>point>0&&point<=writes))){
      Object.assign(broken.state,{writes:0,failAt:point})
      await assert.rejects(async()=>broken.run(action),/The disk is full/,`${action.path} at write ${point} of ${writes}`)
      assert.equal(contents(broken.db),untouched,`${action.path} at write ${point} of ${writes}`)
    }
    // The same person can simply try again.
    broken.state.failAt=Infinity
    assert.ok(succeeded(await broken.run(action)),action.path+' after a failure')
    broken.db.close()
  }
})

async function site(t) {
  const path=copy(),server=spawn(process.execPath,['src/account-server.mjs'],{env:{...process.env,ACCOUNT_DB:path,ACCOUNT_PORT:'0',ACCOUNT_LOG_LEVEL:'error'},stdio:['ignore','pipe','inherit']})
  const exited=once(server,'exit'),db=openAccountDatabase(path)
  t.after(async()=>{
    db.close()
    server.kill()
    await exited
  })
  const [line]=await once(createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(30000)})
  const origin=new URL(line.split(' ').at(-1)).origin
  const send=(path,cookie,fields,from=origin)=>fetch(origin+path,{method:'POST',redirect:'manual',headers:{origin:from,cookie},body:formOf(fields)})
  const cookies={}
  for(const [who,identifier,secret] of [...demoAccounts.map(({key,email,password})=>[key,email,password]),['other',people.other,password]]){
    const answer=await send('/login','',{identifier,password:secret})
    assert.equal(answer.status,303,who)
    cookies[who]=answer.headers.get('set-cookie').split(';')[0]
  }
  return {db,send,cookies}
}

test('Nobody else can do it: not without signing in, not a soldier, not the manager of another team and not another site', {timeout:120000}, async t=>{
  const {db,send,cookies}=await site(t),{workspacePosts}=workspaceForms({})
  // These need something that the demo does not have. Other tests check who may use them.
  const elsewhere=['/people/owners/release','/workload/approve','/workload/fill','/workload/solve','/assistant/approve','/assistant/reject','/assistant/keys/revoke']
  assert.deepEqual(Object.keys(workspacePosts).filter(path=>!elsewhere.includes(path)).sort(),actions.map(({path})=>path).sort(),'a new form needs a line here')
  const saved=contents(db)
  for(const {path,who,fields,kind} of actions){
    const tries=[['nobody','',undefined],['another site',cookies[who],'https://example.test']]
    if(kind!=='self')for(const one of ['soldier','other','manager'])
      if(one!==who&&!(kind==='http'&&one!=='soldier')&&!(one==='manager'&&who!=='owner'))tries.push([one,cookies[one],undefined])
    for(const [name,cookie,from] of tries){
      // A manager may hand rights on to the deputy of their own team.
      if(path==='/people/deputy-approval'&&name==='manager')continue
      const answer=await send(path,cookie,fields,from)
      assert.ok(answer.status<500,`${path} by ${name}: ${answer.status}`)
      assert.equal(contents(db),saved,`${path} by ${name} changed something`)
    }
  }
  for(const path of elsewhere)for(const cookie of ['',cookies.soldier]){
    assert.ok((await send(path,cookie,{})).status<500)
    assert.equal(contents(db),saved,path)
  }
})

test('Every action twice at the same moment is saved once or refused, and the data stays whole', {timeout:120000}, async t=>{
  const {db,send,cookies}=await site(t),count=sql=>db.prepare(sql).get().n
  const answers=await Promise.all(actions.flatMap(action=>[action,action]).map(async({path,who,fields})=>[path,(await send(path,cookies[who],fields)).status]))
  assert.deepEqual(answers.filter(([,status])=>status>=500),[])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  assert.equal(count('SELECT count(*) AS n FROM (SELECT request_id FROM account_request_history WHERE action IN (\'approved\',\'cancelled\') GROUP BY request_id,action HAVING count(*)>1)'),0)
  assert.equal(count("SELECT count(*) AS n FROM account_teams WHERE name='Another'"),1)
  assert.equal(count("SELECT count(*) AS n FROM account_requests WHERE reason='Synthetic'"),1)
  assert.equal(count("SELECT count(*) AS n FROM (SELECT account_id FROM account_memberships GROUP BY account_id HAVING count(*)>1)"),0)
  // The saved shifts agree with the rules: nobody is in two places, and nobody who left is on duty.
  const workspace=accountWorkspace(db),members=new Set(workspace.roster({role:'owner'}).filter(({team_id})=>team_id).map(({id})=>id)),busy=new Map()
  for(const shift of workspace.savedShifts({role:'owner'}).filter(({locked})=>!locked))for(const {id} of shift.people){
    assert.ok(members.has(id))
    for(const other of busy.get(id)||[])assert.ok(other.stop<=shift.start||other.start>=shift.stop)
    busy.set(id,[...busy.get(id)||[],shift])
  }
})
