// The saved shifts, choosing people for one by hand, and planning again.
import { parseDateInput } from '../date-time-input.mjs'
import { limitBreaks } from '../workload-exceptions.mjs'
import { Unconfirmed, newGaps, slotKey } from './basics.mjs'
import { restRules, Diary } from '../schedule.mjs'
import { createHash } from 'node:crypto'
import { readableStamp } from './wording.mjs'

export function shiftRules({shifts,workspace,reschedule,atomic,addCeilings,store,rights,newsSince,breakText}) {
  return {
    savedShifts:(context,range)=>shifts.list(context,range),
    shiftChanges:shift=>shifts.changes(shift),
    takenShifts:list=>shifts.taken(list),
    openPlaces:()=>shifts.openPlaces(),
    explainGaps:team=>shifts.explainGaps(team),
    // How long people are on duty without a real break, for the teams that this person can see.
    stretches:(context,range)=>shifts.stretches(context,range),
    passedLimits:context=>shifts.passedLimits(context),
    // Planning can take seconds. "plansFor" runs a change on a copy of the database for its plans, and "withPlans" makes the
    // same change here with them.
    plansFor:(name,args)=>shifts.collectPlans(()=>workspace[name](...args)),
    withPlans:(plans,change)=>shifts.withPlans(plans,change),
    teamState:team=>shifts.stateOf(team),
    syncShifts:(actor,action)=>shifts.sync(actor,action),
    // Gives shifts to people who joined with a code. They are already in the team.
    planJoined:actor=>reschedule(actor,'roster',()=>{}),
    // Runs when a database opens. Automatic tasks from before the ceiling was required get the default one.
    importShifts(){
      atomic(()=>{
        const capped=addCeilings()
        if(shifts.needsImport())shifts.sync(null,'import')
        else if(capped)shifts.sync(null,'ceiling',undefined,true)
        // A plan saved by an older version may break a rule that was added since.
        else if(shifts.outdated())shifts.sync(null,'rules',undefined,true)
        else if(!shifts.inputsKnown())shifts.rememberInputs()
      })
    },
    shiftOverrides(context) {
      return store.shifts.pinned(context.role,context.team?.team_id??null)
        .map(row=>({...row,people:JSON.parse(row.people)}))
    },
    setShiftStaffing(actor,context,data) {
      if(!rights.read(actor).includes('staff'))return 'אין הרשאה לערוך כוח אדם.'
      const taskId=Number(data.get('staff')),starts=Number(data.get('starts')),stops=Number(data.get('stops'))
      const date=parseDateInput(data.get('shiftDate')||data.get('date'))
      if(!date||![taskId,starts,stops].every(Number.isSafeInteger)||taskId<1||stops<=starts)return 'המשבצת אינה זמינה.'
      return atomic(()=>{
        const matches=shift=>shift.task.id===taskId&&shift.start===starts&&shift.stop===stops&&shift.date===date
        const saved=this.savedShifts(context,{from:date,end:date}).find(matches)
        if(!saved)return 'המשבצת השתנתה או אינה זמינה לעריכה. רעננו את הלוח.'
        if(saved.task.all_present)return 'משבצת לכל הצוות נקבעת אוטומטית.'
        const clear=Boolean(data.get('reset'))
        const people=[...new Set(data.getAll('person'))]
        if(saved.locked)return clear?'המשבצת כבר התחילה ולכן השיבוץ שלה נעול.':shifts.correct(actor,context,saved,people)
        const before=limitBreaks(this,{role:'owner'}),earlier=this.savedShifts({role:'owner'})
        const same=row=>row.task_id===taskId&&row.starts===starts&&row.stops===stops
        // Choosing someone by hand replaces an earlier decision to take them off this shift.
        if(!clear)for(const id of people)store.shifts.withdrawRefusal(id,taskId,starts,stops)
        const others=this.shiftOverrides({role:'owner'}).filter(row=>!same(row))
        const proposed={task_id:taskId,starts,stops,people}
        const schedule=shifts.plan(clear?others:[...others,proposed],clear?`${taskId}:${starts}:${stops}`:null)
        const planned=schedule.find(matches)
        if(!planned)throw new Unconfirmed('המשבצת השתנתה או אינה זמינה לעריכה. רעננו את הלוח.')
        const {clashes}=restRules(this.tasks({role:'owner'}).filter(task=>task.team_id===saved.task.team_id))
        // A choice made for hours that no longer exist does not hold anyone.
        const current=new Set(schedule.map(shift=>`${shift.task.id}:${shift.start}:${shift.stop}`))
        const chosenFor=id=>{
          const diary=new Diary()
          for(const row of others.filter(row=>row.people.includes(id)&&current.has(`${row.task_id}:${row.starts}:${row.stops}`)))
            diary.add({task:{id:row.task_id},start:row.starts,stop:row.stops})
          return diary
        }
        if(!clear&&(planned.pinned.length!==people.length||people.some(id=>clashes(chosenFor(id),{task:{id:taskId},start:starts,stop:stops}))))
          throw new Unconfirmed('אחד העובדים אינו זמין, קיימת חפיפה או מנוחה לא מספקת, או שנבחרו יותר עובדים מהנדרש.')
        if(clear)store.shifts.unpin(taskId,starts,stops)
        else store.shifts.pin(taskId,starts,stops,JSON.stringify(people))
        shifts.sync(actor,'staffing',schedule)
        // What the choice does to others is shown before it is saved.
        const breaks=newsSince(before),after=this.savedShifts({role:'owner'}),gaps=newGaps(earlier.filter(shift=>!matches(shift)),after.filter(shift=>!matches(shift)))
        if(!breaks.length&&!gaps.length)return
        const names=shift=>shift.people.map(({id})=>id).sort().join(),had=new Map(earlier.map(shift=>[slotKey(shift),names(shift)]))
        const moved=after.filter(shift=>!matches(shift)&&!shift.locked&&had.get(slotKey(shift))!==names(shift))
        const token=createHash('sha256').update(JSON.stringify([breaks.map(breakText),gaps,moved.map(shift=>[slotKey(shift),names(shift)])])).digest('hex').slice(0,16)
        if((data.get('confirmed')||data.get('reset'))===token)return
        const list=(items,text)=>items.slice(0,3).map(text).join('; ')+(items.length>3?`; ועוד ${items.length-3}`:'')
        const text=[breaks.length&&`חריגה חדשה: ${list(breaks,breakText)}.`,
          gaps.length&&`מקום ריק חדש: ${list(gaps,gap=>`${gap.title}, ${readableStamp(new Date(gap.starts).toISOString().slice(0,16))}`)}.`,
          moved.length&&(moved.length===1?'משמרת אחת נוספת תשתנה.':`${moved.length} משמרות נוספות ישתנו.`)].filter(Boolean).join(' ')
        const stop=new Unconfirmed(text)
        stop.effect={warning:{text,token,people,reset:clear}}
        throw stop
      })
    },
    mayReplan:(actor,context,team)=>rights.read(actor).includes('staff')&&(context.role==='owner'||context.team?.team_id===team)&&Boolean(store.teams.active(team)),
    // Plans the upcoming shifts of a team again. Started shifts and manual choices stay as they are.
    // Returns an error text, or the number of shifts that changed.
    replan(actor,context,data) {
      const team=Number(data.get('team'))
      if(!this.mayReplan(actor,context,team))return 'אין הרשאה לתכנן מחדש את המשמרות של הצוות הזה.'
      return atomic(()=>{
        const planned=shifts.replanned(team),changed=shifts.compare(planned).length
        shifts.sync(actor,'replan',planned)
        return changed
      })
    }
  }
}
