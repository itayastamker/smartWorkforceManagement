// Changes that an AI assistant prepares. Each one is tried on a copy of the database, so that the commander sees its whole
// effect, and is stored. Only the commander can approve it, on the site, and it is saved only if it still does exactly
// what was shown. Permissions are those of the same action on the site, checked when it is tried and again when it is made.
import { createHash } from 'node:crypto'
import { effectWarnings } from './account-workspace.mjs'
import { limitBreaks, newBreaks } from './workload-exceptions.mjs'

const hour=3600000
const lifetime=12*hour,mostPending=20,mostRows=60
export const outOfDate='הלוח השתנה מאז שההצעה הוכנה, ולכן שום דבר לא נשמר. ההשפעה חושבה מחדש. בדקו אותה ואשרו שוב.'

// The workspace methods that an assistant may prepare, and what each of them is called with.
const actions={
  markAway:['actor','context','data'],endAway:['actor','context','data'],
  setShiftStaffing:['actor','context','data'],fillPlace:['actor','context','data'],
  applySolution:['actor','context','data'],approveException:['actor','context','data'],replan:['actor','context','data'],
  decide:['actor','context','data'],
  createTask:['actor','context','data'],editTask:['actor','context','data'],cancelTask:['context','data'],
  createEvent:['actor','context','data'],replaceParticipant:['actor','data'],cancelEvent:['context','data']
}
const call=(workspace,action,actor,data)=>{
  if(!Object.hasOwn(actions,action))throw Error('Unknown assistant action')
  const given={actor,context:workspace.context(actor),data}
  return workspace[action](...actions[action].map(name=>given[name]))
}

const keyOf=row=>`${row.task_id}:${row.starts}:${row.stops}`
// Shifts whose people differ, also when the shift itself is new or gone.
function differences(before,after) {
  const old=new Map(before.map(row=>[keyOf(row),row])),now=new Map(after.map(row=>[keyOf(row),row])),none={people:[],missing:0}
  return [...new Set([...old.keys(),...now.keys()])].map(key=>{
    const was=old.get(key),is=now.get(key),{team_id,task_id,title,starts,stops}=is||was
    return {team_id,task_id,title,starts,stops,state:!was?'new':!is?'gone':'changed',missing:(is||none).missing,had:(was||none).missing,
      out:(was||none).people.filter(id=>!(is||none).people.includes(id)),in:(is||none).people.filter(id=>!(was||none).people.includes(id))}
  }).filter(row=>row.state!=='changed'||row.out.length||row.in.length||row.missing!==row.had).sort((a,b)=>a.starts-b.starts||a.task_id-b.task_id)
}
const digestOf=rows=>createHash('sha256').update(JSON.stringify(rows.map(row=>[row.team_id,row.title,row.starts,row.stops,row.state,row.missing,[...row.out].sort(),[...row.in].sort()]))).digest('hex')

// Makes the change on this database, which has to be a copy, and returns {error} or what it did. The site asks for a
// second confirmation when a change has side effects. Here they become warnings that the commander reads before approving.
export function tryChange(workspace,{action,actor,fields}) {
  const data=new URLSearchParams(fields),everyone={role:'owner'},warnings=[]
  const before=workspace.shiftRows(),known=limitBreaks(workspace,everyone)
  let result
  for(let round=0;;round++){
    result=call(workspace,action,actor,data)
    if(result===undefined||typeof result==='number')break
    if(round>=2)return {error:'לא ניתן להכין את השינוי הזה. אפשר לבצע אותו באתר.'}
    if(result.warning){
      data.set('confirmed',result.warning.token)
      continue
    }
    if(result.preview){
      data.set('replace',result.preview.token)
      continue
    }
    const context=workspace.context(actor),request=action==='decide'&&data.get('decision')==='approve'&&!data.has('confirmed')&&
      workspace.requests(actor,context).find(row=>row.id===Number(data.get('requestId')))
    const effect=request&&workspace.savedEffect(actor,context,request)
    if(!effect?.token)return {error:String(result)}
    data.set('confirmed',effect.token)
    warnings.push(...effectWarnings({gaps:[],worse:effect.worse}))
  }
  const after=workspace.shiftRows(),rows=differences(before,after),people=new Map(workspace.roster(everyone).map(person=>[person.id,`${person.first_name} ${person.last_name}`.trim()]))
  const names=ids=>ids.map(id=>people.get(id)||'מי שכבר לא בצוות'),now=Date.parse(workspace.moment()+'Z')
  const breaks=limitBreaks(workspace,everyone),approved=workspace.approvalsFor(breaks)
  const open=list=>list.reduce((sum,row)=>row.starts>now?sum+row.missing:sum,0)
  return {result,fields:[...data],digest:digestOf(rows),effect:{
    shifts:rows.length,people:new Set(rows.flatMap(row=>[...row.out,...row.in])).size,
    open:{before:open(before),after:open(after)},
    rows:rows.slice(0,mostRows).map(row=>({title:row.title,starts:row.starts,stops:row.stops,state:row.state,out:names(row.out),in:names(row.in),missing:row.missing,had:row.had})),
    breaks:newBreaks(known,breaks).filter(item=>!approved.has(item)).map(({kind,person,start,length,limit})=>({kind,name:people.get(person.id)||'',start,hours:length/hour,limit:limit/hour})),
    warnings}}
}

// The changes of one workspace. "attempt" runs tryChange on a copy of its database.
export function assistantChanges(db,workspace,attempt) {
  const find=db.prepare('SELECT * FROM assistant_changes WHERE id=? AND account_id=?')
  const settle=db.prepare("UPDATE assistant_changes SET state=?,decided_at=CURRENT_TIMESTAMP WHERE id=? AND account_id=? AND state='pending'")
  const read=row=>row&&{...row,fields:JSON.parse(row.fields),effect:JSON.parse(row.effect),state:row.state==='pending'&&row.expires_at<=Date.now()?'expired':row.state}
  const get=(actor,id)=>read(find.get(id,actor))
  const list=actor=>db.prepare('SELECT * FROM assistant_changes WHERE account_id=? ORDER BY id DESC LIMIT 40').all(actor).map(read)
  const pending=actor=>list(actor).filter(row=>row.state==='pending').reverse()
  return {
    get,list,pending,attempt,
    waiting:actor=>db.prepare("SELECT count(*) AS count FROM assistant_changes WHERE account_id=? AND state='pending' AND expires_at>?").get(actor,Date.now()).count,
    async prepare(actor,action,title,fields) {
      const full=()=>this.waiting(actor)>=mostPending&&{error:`כבר מחכות ${mostPending} הצעות לאישור. צריך לאשר או לדחות חלק מהן באתר.`}
      if(full())return full()
      const tried=await attempt({action,actor,fields})
      if(tried.error)return tried
      // Others may have been prepared while this one was tried.
      if(full())return full()
      const {id}=db.prepare('INSERT INTO assistant_changes(account_id,action,fields,title,effect,digest,expires_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
        .get(actor,action,JSON.stringify(tried.fields),title,JSON.stringify(tried.effect),tried.digest,Date.now()+lifetime)
      return get(actor,id)
    },
    close:(actor,id,state)=>settle.run(state,id,actor).changes===1,
    // The change itself. It is marked as approved in the same transaction, so it can never be made twice.
    make(target,actor,change) {
      let stale=false
      const error=workspace.withCheck((before,after)=>{
        if(digestOf(differences(before,after))!==change.digest){stale=true;return outOfDate}
        return settle.run('approved',change.id,actor).changes===1?undefined:'ההצעה כבר טופלה.'
      },()=>call(target,change.action,actor,new URLSearchParams(change.fields)))
      if(typeof error==='number'||error===undefined)return
      return {stale:stale||Boolean(error.warning||error.preview),error:error.warning||error.preview?outOfDate:String(error)}
    },
    // Works out again what a change would do now, after the schedule moved on.
    async refresh(actor,change) {
      const fields=change.fields.filter(([name])=>!['confirmed','replace'].includes(name))
      const tried=await attempt({action:change.action,actor,fields})
      if(tried.error)return tried.error
      db.prepare("UPDATE assistant_changes SET fields=?,effect=?,digest=? WHERE id=? AND state='pending'").run(JSON.stringify(tried.fields),JSON.stringify(tried.effect),tried.digest,change.id)
    }
  }
}
