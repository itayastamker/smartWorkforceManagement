import { randomBytes, scryptSync } from 'node:crypto'
import { accountWorkspace } from './account-workspace.mjs'
import { demoAccounts } from './demo-accounts.mjs'
import { localNow } from './saved-shifts.mjs'

const hour=3600000,day=24*hour
const teams=[
  {name:'צוות אלון',manager:demoAccounts[1],soldiers:[demoAccounts[2],'אורי לביא','מאיה כרמל','יונתן פז','שירה נבון','עידו רגב','ליאור צור','רוני אדר']},
  {name:'צוות ברוש',manager:'גלי הראל',soldiers:['עמית סלע','דניאל ארז','הילה מור','נדב יערי','אלה שגב','תום ניר']},
  {name:'צוות דקל',manager:'אסף דרור',soldiers:['יעל גורן','רותם אלון','גיא ענבר','נגה שחר','עומר טל','מיכל אשד','בר עמית','איתמר ים']}
]
// Tables whose rows carry the time they were written, so the history reads as if it happened over the last days.
const stamped={account_request_history:'at',account_notifications:'created_at',activity_alerts:'created_at',
  event_notices:'created_at',shift_notices:'created_at',shift_changes:'created_at',account_membership_history:'created_at'}

// Fills an empty database with one organization, relative to "now". Everything after the accounts goes through the
// same functions as the pages, so the demo keeps every rule of the real application.
export function addDemoData(db,now=Date.now()) {
  let clock=now
  const workspace=accountWorkspace(db,()=>clock)
  const ids=new Map()
  const today=Math.floor(localNow(now)/day)*day,sunday=today-new Date(today).getUTCDay()*day
  const date=days=>new Date(today+days*day).toISOString().slice(0,10)

  function at(moment,step) {
    clock=moment
    const last=Object.keys(stamped).map(table=>[table,db.prepare(`SELECT COALESCE(max(id),0) AS id FROM ${table}`).get().id])
    const error=step()
    if(error)throw Error('Demo data: '+error)
    const written=new Date(moment).toISOString().slice(0,19).replace('T',' ')
    for(const [table,id] of last)db.prepare(`UPDATE ${table} SET ${stamped[table]}=? WHERE id>?`).run(written,id)
  }
  function add(person) {
    const [first,last]=person.first?[person.first,person.last]:person.split(' ')
    const id='W-'+randomBytes(8).toString('hex').toUpperCase(),salt=randomBytes(16).toString('hex')
    // Only the demo accounts have a password. The main manager can open the others from the account menu.
    const verifier=person.password?scryptSync(person.password,salt,64):randomBytes(64)
    db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,person.email||`person${ids.size+1}@example.test`,first,last,salt,verifier.toString('hex'))
    ids.set(person.key||person,id)
    return id
  }
  const act=(who,name,fields)=>{
    const id=ids.get(who),data=new URLSearchParams(fields)
    return workspace[name](id,workspace.context(id),data)
  }
  const lastRequest=()=>db.prepare('SELECT max(id) AS id FROM account_requests').get().id
  const ask=(who,from,fromTime,to,toTime,reason)=>act(who,'submitRequest',{start:date(from),fromTime,end:date(to),toTime,reason})
  function decide(who,requestId,decision,rejection='') {
    const context=workspace.context(ids.get(who)),request=workspace.requests(ids.get(who),context).find(r=>r.id===requestId)
    const confirmed=decision==='approve'?workspace.leaveEffect(ids.get(who),context,request).token:''
    return act(who,'decide',{requestId,decision,rejection,confirmed})
  }

  const setup=now-(localNow(now)-sunday)-3*day+9*hour
  at(setup,()=>{
    db.prepare('INSERT INTO workspace_owner VALUES (1,?)').run(add(demoAccounts[0]))
    for(const [index,team] of teams.entries()){
      db.prepare('INSERT INTO account_teams VALUES (?,?)').run(index+1,team.name)
      db.prepare("INSERT INTO account_memberships VALUES (?,?,'manager')").run(add(team.manager),index+1)
      for(const soldier of team.soldiers)db.prepare("INSERT INTO account_memberships VALUES (?,?,'employee')").run(add(soldier),index+1)
    }
    return workspace.appointDeputy(ids.get('owner'),new URLSearchParams({team:'1',accountId:ids.get('אורי לביא')}))||
      workspace.setApproval(ids.get('owner'),new URLSearchParams({team:'3',accountId:ids.get('אסף דרור'),enabled:'1'}))
  })

  // Three whole weeks, so there is always more than a week ahead.
  const from=new Date(sunday).toISOString().slice(0,10),until=new Date(sunday+20*day).toISOString().slice(0,10),after=new Date(sunday+21*day).toISOString().slice(0,10)
  const daily=(team,title,fromTime,toTime,headcount,shiftHours)=>act('owner','createTask',
    {team,title,start:from,end:until,fromTime,toTime,mode:'daily',headcount,durationMode:'preferred',shiftHours})
  at(setup+hour,()=>act('owner','createTask',{team:1,title:'שמירה בשער',start:from,fromTime:'00:00',end:after,toTime:'00:00',
    mode:'continuous',headcount:1,durationMode:'automatic',ceilingHours:4}))
  const guard=db.prepare('SELECT max(id) AS id FROM account_tasks').get().id
  at(setup+hour,()=>act('owner','createTask',{team:1,title:'כוננות עם שינה',start:from,fromTime:'00:00',end:after,toTime:'00:00',
    mode:'continuous',headcount:1,standby:1,sleep:1,follows:guard}))
  // Every soldier of this team is needed every day, so any absence leaves a place open.
  at(setup+hour,()=>daily(2,'עבודות בבסיס','08:00','14:00',5,6))
  at(setup+hour,()=>daily(2,'תורנות ערב','18:00','22:00',1,4))
  at(setup+hour,()=>daily(3,'סיור','06:00','22:00',2,4))
  at(setup+hour,()=>daily(3,'מטבח','07:00','11:00',1,4))

  // One request in every state.
  at(now-49*hour,()=>ask('soldier',9,'08:00',10,'20:00','יום הולדת של חבר'))
  at(now-47*hour,()=>decide('manager',lastRequest(),'reject','באותו סוף שבוע כבר יוצאים שניים מהצוות.'))
  at(now-46*hour,()=>ask('מאיה כרמל',2,'10:00',3,'18:00','חתונה במשפחה'))
  const wedding=lastRequest()
  at(now-45*hour,()=>decide('manager',wedding,'forward'))
  at(now-44*hour,()=>decide('owner',wedding,'approve'))
  at(now-43*hour,()=>ask('יונתן פז',4,'00:00',8,'20:00','טיול עם חברים'))
  const trip=lastRequest()
  at(now-42*hour,()=>decide('manager',trip,'forward'))
  at(now-41*hour,()=>decide('owner',trip,'reject','חמישה ימים ברצף הם יותר מדי לצוות. אפשר להגיש בקשה קצרה יותר.'))
  at(now-30*hour,()=>ask('שירה נבון',6,'12:00',7,'12:00','סידורים בבית'))
  at(now-29*hour,()=>workspace.cancelRequest(ids.get('שירה נבון'),new URLSearchParams({requestId:lastRequest()})))
  at(now-28*hour,()=>ask('יעל גורן',1,'14:00',2,'14:00','תור לרופא שיניים'))
  at(now-27*hour,()=>decide('אסף דרור',lastRequest(),'approve'))
  const training={team:1,title:'אימון ריענון',start:date(5),fromTime:'16:00',end:date(5),toTime:'18:00',audience:'selected',participant:ids.get('soldier')}
  at(now-26*hour,()=>{
    const answer=act('manager','createEvent',training)
    // When the activity takes the soldier off a shift, the replacements are shown first and then approved.
    return answer?.preview?act('manager','createEvent',{...training,replace:answer.preview.token}):answer
  })
  at(now-25*hour,()=>act('owner','createEvent',{team:1,title:'סיור מפקדים',start:date(6),fromTime:'09:00',end:date(6),toTime:'11:00',needed:2,send:1}))
  // Waits for the main manager, with a warning about the open places it would cause.
  at(now-6*hour,()=>ask('הילה מור',2,'08:00',4,'20:00','אירוע משפחתי'))
  at(now-5*hour,()=>decide('גלי הראל',lastRequest(),'forward'))
  // Waits for the team manager.
  at(now-3*hour,()=>ask('soldier',3,'12:00',4,'18:00','מבחן באוניברסיטה'))
  return workspace
}
