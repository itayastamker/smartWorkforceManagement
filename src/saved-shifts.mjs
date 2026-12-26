import { planCivilianShifts } from './workspace-calendar.mjs'

// Schedule times are local wall-clock values stored as if they were UTC.
const wallClock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'medium'})
export const localNow=(now=Date.now())=>Date.parse(wallClock.format(now).replace(' ','T')+'Z')

const everything={role:'owner'}
const keyOf=row=>`${row.task_id}:${row.starts}:${row.stops}`
const sameList=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id))
const slotOf=(title,row)=>({key:keyOf(row),title,starts:row.starts,stops:row.stops})
const stamp=value=>new Date(value).toISOString()
// Isolate the date and time so the range keeps its order inside Hebrew text.
const slotText=({title,starts,stops})=>{
  const end=stamp(stops).slice(11,16)
  return `${title} \u2066${stamp(starts).slice(0,10).split('-').reverse().join('/')} ${stamp(starts).slice(11,16)}–${end==='00:00'?'24:00':end}\u2069`
}
const slotList=slots=>slots.slice(0,3).map(slotText).join(', ')+(slots.length>3?` ועוד ${slots.length-3}`:'')
const parse=row=>({...row,people:JSON.parse(row.people)})

export function savedShifts(db,workspace,clock) {
  const now=()=>localNow(clock())
  const record=db.prepare('INSERT INTO shift_changes(actor_id,action,team_id,task_id,starts,stops,before,after) VALUES (?,?,?,?,?,?,?,?)')
  const log=(actor,action,row,after)=>record.run(actor,action,row.team_id,row.task_id,row.starts,row.stops,
    JSON.stringify(row.people),after?JSON.stringify(after):null)

  const unread=db.prepare('SELECT * FROM shift_notices WHERE account_id=? AND read_at IS NULL')
  const post=db.prepare(`INSERT INTO shift_notices(account_id,message,added,removed,event_date) VALUES (?,?,?,?,?)
    ON CONFLICT(account_id) WHERE read_at IS NULL DO UPDATE SET message=excluded.message,added=excluded.added,
    removed=excluded.removed,event_date=excluded.event_date,created_at=CURRENT_TIMESTAMP`)
  // Each person has one unread notice. It is updated to the net change since they last cleared their notices.
  function announce(changes) {
    for(const [id,change] of changes){
      const open=unread.get(id)
      const before=open?{added:JSON.parse(open.added),removed:JSON.parse(open.removed)}:{added:[],removed:[]}
      const without=(slots,others)=>slots.filter(slot=>!others.some(other=>other.key===slot.key))
      const order=(a,b)=>a.starts-b.starts
      const added=[...without(before.added,change.removed),...without(change.added,before.removed)].sort(order)
      const removed=[...without(before.removed,change.added),...without(change.removed,before.added)].sort(order)
      const parts=[added.length&&'נוספו: '+slotList(added),removed.length&&'הוסרו: '+slotList(removed)].filter(Boolean)
      post.run(id,parts.length?'שינוי במשמרות שלך · '+parts.join(' · '):'המשמרות שלך חזרו לשיבוץ הקודם.',
        JSON.stringify(added),JSON.stringify(removed),added.length?stamp(added[0].starts).slice(0,10):null)
    }
  }
  function changesByPerson(before,after) {
    const result=new Map()
    const collect=(rows,others,kind)=>{
      const people=new Map(others.map(row=>[keyOf(row),row.people]))
      for(const row of rows)for(const id of row.people){
        if(people.get(keyOf(row))?.includes(id))continue
        if(!result.has(id))result.set(id,{added:[],removed:[]})
        result.get(id)[kind].push(slotOf(row.title,row))
      }
    }
    collect(after,before,'added')
    collect(before,after,'removed')
    return result
  }

  // Shifts that have started keep their recorded people. Only later shifts are planned.
  function plan(overrides=workspace.shiftOverrides(everything)) {
    const moment=now()
    const locked=db.prepare('SELECT * FROM saved_shifts WHERE starts<=?').all(moment).map(parse)
    const tasks=workspace.tasks(everything).filter(task=>task.headcount)
    if(!tasks.length)return []
    const first=tasks[0].start_date
    const last=tasks.reduce((end,task)=>task.end_date>end?task.end_date:end,first)
    const joined=new Map(db.prepare('SELECT account_id,max(created_at) AS at FROM account_membership_history GROUP BY account_id')
      .all().map(row=>[row.account_id,localNow(Date.parse(row.at.replace(' ','T')+'Z'))]))
    return planCivilianShifts(tasks,workspace.roster(everything).map(person=>({...person,joined:joined.get(person.id)})),
      workspace.approvedAbsences(null,everything,first,last),last,overrides,
      workspace.eventAssignments(everything,'0001-01-01',last),locked)
  }

  // Call inside the transaction that changed the schedule.
  function sync(actor,action,planned=plan(),notify=Boolean(actor)) {
    const moment=now()
    const previous=db.prepare('SELECT * FROM saved_shifts WHERE starts>?').all(moment).map(parse)
    db.prepare('DELETE FROM saved_shifts WHERE starts>?').run(moment)
    const save=db.prepare('INSERT INTO saved_shifts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    const current=new Map()
    for(const shift of planned){
      const people=shift.people.map(person=>person.id)
      save.run(shift.task.id,shift.date,shift.start,shift.stop,shift.task.team_id,shift.task.title,
        Number(Boolean(shift.task.all_present)),Number(Boolean(shift.pinned)),shift.required,shift.missing,
        shift.excused,shift.night,JSON.stringify(people))
      current.set(`${shift.task.id}:${shift.start}:${shift.stop}`,people)
    }
    for(const row of previous){
      const after=current.get(keyOf(row))
      if(!after||!sameList(row.people,after))log(actor,action,row,after)
    }
    // The first stored plan of an existing database is not a change anyone made.
    if(notify)announce(changesByPerson(previous,planned.map(shift=>({task_id:shift.task.id,title:shift.task.title,
      starts:shift.start,stops:shift.stop,people:shift.people.map(person=>person.id)}))))
  }

  // With a person, the list holds that person's own shifts in every team, including teams they have left.
  // Upcoming shifts whose people would differ if the schedule were planned now.
  function compare(planned=plan()) {
    const next=new Map(planned.map(shift=>[`${shift.task.id}:${shift.start}:${shift.stop}`,shift]))
    return db.prepare('SELECT * FROM saved_shifts WHERE starts>? ORDER BY starts,task_id').all(now()).map(parse).flatMap(row=>{
      const shift=next.get(keyOf(row)),after=shift?shift.people.map(person=>person.id):[]
      return shift&&sameList(row.people,after)?[]:
        [{task_id:row.task_id,title:row.title,starts:row.starts,stops:row.stops,before:row.people,after,missing:shift?.missing??0}]
    })
  }

  function list(context,{team=null,from='0001-01-01',end='9999-12-31',person=null}={}) {
    const moment=now()
    const people=new Map(db.prepare(`SELECT a.id,a.first_name,a.last_name,m.role FROM accounts a
      LEFT JOIN account_memberships m ON m.account_id=a.id`).all().map(person=>[person.id,person]))
    return db.prepare(`SELECT s.*,t.name AS team_name,w.task_id IS NOT NULL AS standby FROM saved_shifts s JOIN account_teams t ON t.id=s.team_id
      LEFT JOIN account_task_standby w ON w.task_id=s.task_id
      WHERE s.date>=? AND s.date<=? AND (? IS NULL OR s.team_id=?) AND CASE WHEN ? IS NULL
        THEN (?='owner' OR s.team_id=?) AND s.team_id NOT IN (SELECT team_id FROM account_team_archives)
        ELSE EXISTS(SELECT 1 FROM json_each(s.people) j WHERE j.value=?) END
      ORDER BY s.starts,s.all_present DESC,s.task_id`)
      .all(from,end,team,team,person,context.role,context.team?.team_id??null,person).map(row=>({
        task:{id:row.task_id,title:row.title,team_id:row.team_id,team_name:row.team_name,all_present:Boolean(row.all_present),standby:Boolean(row.standby)},
        date:row.date,start:row.starts,stop:row.stops,night:row.night,required:row.required,missing:row.missing,
        excused:row.excused,manual:Boolean(row.manual),locked:row.starts<=moment,
        people:JSON.parse(row.people).map(id=>({...people.get(id),team_id:row.team_id,team_name:row.team_name}))
      }))
  }

  // A manager may correct who worked a shift that already started. Rest rules no longer apply, overlaps still do.
  function correct(actor,context,shift,people) {
    const members=workspace.roster(context).filter(person=>person.team_id===shift.task.team_id).map(person=>person.id)
    const known=new Set([...members,...shift.people.map(person=>person.id)])
    if(people.length>shift.required||people.some(id=>!known.has(id)))return 'אפשר לבחור עובדים מהצוות, עד הכמות הנדרשת למשבצת.'
    const overlapping=db.prepare('SELECT people FROM saved_shifts WHERE starts<? AND stops>? AND NOT (task_id=? AND starts=? AND stops=?)')
      .all(shift.stop,shift.start,shift.task.id,shift.start,shift.stop).flatMap(row=>JSON.parse(row.people))
    if(people.some(id=>overlapping.includes(id)))return 'אחד העובדים רשום במשבצת אחרת באותו זמן.'
    const before=shift.people.map(person=>person.id)
    if(sameList(before,people))return
    db.prepare('UPDATE saved_shifts SET people=?,missing=?,manual=1 WHERE task_id=? AND starts=? AND stops=?')
      .run(JSON.stringify(people),shift.required-people.length,shift.task.id,shift.start,shift.stop)
    // The recorded people replace any earlier manual choice for this shift.
    db.prepare('DELETE FROM account_shift_overrides WHERE task_id=? AND starts=? AND stops=?').run(shift.task.id,shift.start,shift.stop)
    log(actor,'correction',{team_id:shift.task.team_id,task_id:shift.task.id,starts:shift.start,stops:shift.stop,people:before},people)
    const recorded={task_id:shift.task.id,title:shift.task.title,starts:shift.start,stops:shift.stop}
    announce(changesByPerson([{...recorded,people:before}],[{...recorded,people}]))
    sync(actor,'correction')
  }

  function changes(shift) {
    const names=new Map(db.prepare("SELECT id,trim(first_name||' '||last_name) AS name FROM accounts").all().map(row=>[row.id,row.name]))
    return db.prepare('SELECT * FROM shift_changes WHERE task_id=? AND starts=? AND stops=? ORDER BY id DESC LIMIT 20')
      .all(shift.task.id,shift.start,shift.stop).map(row=>({
        action:row.action,at:Date.parse(row.created_at.replace(' ','T')+'Z'),actor:names.get(row.actor_id)||'',
        before:JSON.parse(row.before).map(id=>names.get(id)),after:JSON.parse(row.after||'[]').map(id=>names.get(id))
      }))
  }

  // Databases from before shifts were saved have nothing to read until the first plan is stored.
  const needsImport=()=>!db.prepare('SELECT 1 FROM saved_shifts LIMIT 1').get()
  return {plan,sync,compare,list,correct,changes,needsImport}
}
