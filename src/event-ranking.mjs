import { parseDateInput,parseTimeInput } from './date-time-input.mjs'

const hour=3600000
const day=24*hour
const dateOf=t=>new Date(t).toISOString().slice(0,10)
export function rankStaff(db,workspace,actor,data){
  const context=workspace.context(actor),team=Number(data.get('team'))
  if(context.role!=='owner'&&(context.team?.team_id!==team||!context.rights.some(k=>k==='createEvent'||k==='fillEvent')))return null
  const scope=context.role==='employee'?{...context,role:'manager'}:context
  const date=parseDateInput(data.get('start')),last=parseDateInput(data.get('end'))
  const from=parseTimeInput(data.get('fromTime')),to=parseTimeInput(data.get('toTime'))
  if(!date||!last||!from||!to)return null
  const start=Date.parse(date+'T'+from+'Z'),end=Date.parse(last+'T'+to+'Z')
  if(end<=start||end-start>366*day||last.startsWith('9999'))return null
  const since=start-7*day,until=dateOf(end+day)
  const people=new Map(workspace.roster(context).filter(p=>p.team_id===team&&p.role==='employee')
    .map(p=>[p.id,{id:p.id,hours:0,reason:'',fixed:false}]))
  // A shift that has not started can go to someone else. Activities, absences and started shifts cannot.
  const canReplace=context.rights.includes('staff')
  // Standby in which people may sleep is not active duty, so only the same hours are a problem.
  function record(id,a,b,movable=false,rest=8*hour){
    const p=people.get(id)
    if(!p)return
    p.hours+=Math.max(0,Math.min(start,b)-Math.max(since,a))/hour
    const overlap=a<end&&b>start
    if(!overlap&&!(a<end+rest&&b>start-rest))return
    // Something that cannot move explains the problem better than a shift that can.
    if(!movable&&!p.fixed){p.fixed=true;p.reason=''}
    if(movable&&p.fixed)return
    if(overlap)p.reason='חפיפה עם שיבוץ קיים'
    else if(!p.reason)p.reason='פחות מ־8 שעות מנוחה'
  }
  // People may still hold shifts and confirmed activities from a previous team.
  for(const shift of workspace.savedShifts({role:'owner'},{from:dateOf(since-day),end:until}))
    for(const person of shift.people)record(person.id,shift.start,shift.stop,canReplace&&!shift.locked,shift.task.sleep?0:8*hour)
  const events=db.prepare(`SELECT e.start_at,e.end_at,p.account_id FROM account_events e
    LEFT JOIN event_participants p ON p.event_id=e.id WHERE (e.team_id=? OR p.account_id IS NOT NULL) AND e.cancelled_at IS NULL
    AND e.team_id NOT IN (SELECT team_id FROM account_team_archives)
    AND NOT EXISTS (SELECT 1 FROM event_replies r WHERE r.event_id=e.id AND r.account_id=p.account_id AND r.status='declined')
    AND e.end_at>=? AND e.start_at<=?`).all(team,dateOf(since),until+'T23:59')
  for(const e of events){
    const a=Date.parse(e.start_at+'Z'),b=Date.parse(e.end_at+'Z')
    if(e.account_id)record(e.account_id,a,b)
    else for(const key of people.keys())record(key,a,b)
  }
  for(const r of workspace.approvedAbsences(actor,scope,date,dateOf(end-1))){
    const p=people.get(r.account_id)
    if(p&&r.starts<end&&r.stops>start){p.reason='היעדרות מאושרת';p.fixed=true}
  }
  const order=p=>p.reason?p.fixed?2:1:0
  const rows=[...people.values()].sort((a,b)=>order(a)-order(b)||a.hours-b.hours)
  const peak=Math.max(1,...rows.filter(p=>!p.reason).map(p=>p.hours))
  return rows.map(({fixed,...p})=>({...p,movable:!!p.reason&&!fixed,hours:+p.hours.toFixed(2),score:p.reason?0:Math.round(100*(1-p.hours/(peak+8)))}))
}
