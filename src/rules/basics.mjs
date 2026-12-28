// Small things that several rule files share.
import { parseDateInput, parseTimeInput } from '../date-time-input.mjs'

export const hourMs=3600000
export const dayMs=24*hourMs

// How long a commander may mark someone as unavailable without a leave request.
export const urgentDays=3

// A date and time as a form or an assistant sends it, or null.
export const stampOf=value=>{
  const [day,time]=String(value||'').trim().split('T'),date=parseDateInput(day),clock=parseTimeInput(time)
  return date&&clock?date+'T'+clock:null
}
export const slotKey=shift=>shift.task.id+':'+shift.start+':'+shift.stop

// Stops an approval whose warning the manager has not confirmed. Nothing of it is saved.
export class Unconfirmed extends Error {}

// Places that are open after a change and were not open before it.
export function newGaps(before,after) {
  return after.filter(shift=>shift.missing).flatMap(shift=>{
    const had=Math.max(0,...before.filter(old=>old.task.id===shift.task.id&&old.start<shift.stop&&old.stop>shift.start).map(old=>old.missing))
    return shift.missing>had?[{title:shift.task.title,starts:shift.start,stops:shift.stop,missing:shift.missing-had}]:[]
  })
}
