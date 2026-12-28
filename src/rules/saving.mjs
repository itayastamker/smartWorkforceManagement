// How a change is saved: all of it or nothing, together with the schedule that follows from it and the warnings about it.
import { limitBreaks, newBreaks } from '../workload-exceptions.mjs'
import { Unconfirmed, hourMs, slotKey } from './basics.mjs'
import { PlanRefused } from '../plan-check.mjs'
import { inHours, readableStamp } from './wording.mjs'

export function savingRules({store,workspace,nameOf,ownerIds,shifts}) {
  // While a change that someone approved in advance is made, this compares it with what they were shown.
  let watching=null
  const shiftRows=()=>store.shifts.savedRows()
    .map(row=>({...row,people:JSON.parse(row.people)}))
  function atomic(callback) {
    store.begin()
    try {
      const rows=watching&&shiftRows(),before=limitBreaks(workspace,{role:'owner'}),result=callback()
      if(watching&&typeof result!=='string'){
        const refused=watching(rows,shiftRows())
        if(refused)throw new Unconfirmed(refused)
      }
      warnOfBreaks(newsSince(before))
      store.commit()
      return result
    }
    catch(error){
      store.rollback()
      if(error instanceof PlanRefused||error instanceof Unconfirmed)return error.effect||error.message
      throw error
    }
  }
  // Limits passed by a change, without the ones that were approved.
  function newsSince(before) {
    const after=limitBreaks(workspace,{role:'owner'}),approved=workspace.approvalsFor(after)
    return newBreaks(before,after).filter(item=>!approved.has(item))
  }
  const breakText=({kind,person,start,length})=>`${nameOf(person.id)}, ${kind==='stretch'?`${inHours(length/hourMs)} שעות ברצף החל מ־`:`מנוחה של ${inHours(length/hourMs)} שעות בלבד מ־`}${readableStamp(new Date(start).toISOString().slice(0,16))}`
  // Tells the commander of a team as soon as a change makes someone pass a limit. A team without one is the main manager's.
  function warnOfBreaks(breaks) {
    for(const [team,items] of Map.groupBy(breaks,({person})=>person.team_id)){
      const lead=store.teams.managerOf(team)?.account_id
      for(const recipient of lead?[lead]:ownerIds())store.notices.alert(recipient,team,`חריגה בעומס מחכה להחלטה שלך · ${items.slice(0,3).map(breakText).join('; ')}${items.length>3?`; ועוד ${items.length-3}`:''}. אפשר לאשר או לא לאשר במסך חלוקת עומסים.`)
    }
  }
  const outOfDate=()=>new Unconfirmed('הלוח השתנה מאז שההצעה הוצגה, ולכן שום דבר לא נשמר. אפשר לפתוח שוב את החריגה ולבחור מהרשימה המעודכנת.')
  // Changes exactly these places and nothing else. The people in them stay as a manual choice.
  function movePeople(actor,action,moves) {
    const schedule=shifts.plan(undefined,null,null,null,moves[0].shift.task.team_id)
    const roster=new Map(workspace.roster({role:'owner'}).map(person=>[person.id,person]))
    for(const {shift,out,in:other} of moves){
      const planned=schedule.find(item=>slotKey(item)===slotKey(shift))
      if(!planned||out&&!planned.people.some(({id})=>id===out.id)||!out&&!planned.missing)throw outOfDate()
      planned.people=[...planned.people.filter(({id})=>id!==out?.id),...other?[roster.get(other.id)]:[]]
      planned.pinned=planned.people.map(({id})=>id)
      planned.missing=planned.required-planned.people.length
      store.shifts.pin(shift.task.id,shift.start,shift.stop,JSON.stringify(planned.pinned))
      // Planning later must not put someone back into a shift that the commander took them off.
      if(!other)store.shifts.refuse(out.id,shift.task.id,shift.start,shift.stop,actor)
    }
    shifts.sync(actor,action,schedule)
    // If the check before saving had to plan anything else, this is no longer what the commander saw.
    const saved=new Map(workspace.savedShifts({role:'owner'}).map(shift=>[slotKey(shift),shift.people.map(({id})=>id).sort().join()]))
    if(schedule.some(shift=>saved.get(slotKey(shift))!==shift.people.map(({id})=>id).sort().join()))throw outOfDate()
  }
  // Save the resulting schedule in the same transaction as the change that caused it.
  function reschedule(actor,action,callback) {
    return atomic(()=>{
      const error=callback()
      if(!error)shifts.sync(actor,action)
      return error
    })
  }
  const methods={
    // Every saved shift with the ids of its people, to compare the schedule before and after a change.
    shiftRows,
    // Makes a change only if "check" accepts what it did to the shifts. It gets the rows before and after, inside the
    // transaction, and a text that it returns undoes everything.
    withCheck(check,change) {
      watching=check
      try{return change()}
      finally{watching=null}
    }
  }
  return {methods,reschedule,atomic,newsSince,breakText,outOfDate,movePeople}
}
