// What each person carries in a period, and how even it is.
import { nightMs, staffingPool } from './schedule.mjs'

export function workloadTotals(workspace,account,context,first,last,team){
  const roster=staffingPool(workspace.roster(context))
  const totals=new Map()
  function forPerson(person){
    const key=person.team_id+':'+person.id
    if(!totals.has(key))totals.set(key,{person,hours:0,night:0,eventHours:0,eventNight:0,standby:0,items:new Map()})
    return totals.get(key)
  }
  // Every hour added to a person's total is also added to one item, so the items always sum to the total.
  function addItem(total,key,title,hours,night,event=false,standby=0){
    const item=total.items.get(key)||{title,event,hours:0,night:0,standby:0}
    item.standby+=standby
    item.hours+=hours
    item.night+=night
    total.items.set(key,item)
  }
  for(const person of roster){
    if((!team||person.team_id===team.id)&&(context.role!=='employee'||person.id===account.id))forPerson(person).assignable=true
  }
  const staffedTeams=new Set(roster.map(person=>person.team_id))
  const teamsWithoutStaff=new Set()
  let covered=0,needed=0,standbyHours=0
  const open=new Map()
  // The largest share one shift can add to each measure, by team. People cannot always be closer than that.
  const oneShift=new Map()
  function measure(shift){
    const key=shift.task.team_id
    if(!oneShift.has(key))oneShift.set(key,{active:0,night:0,all:0,tasks:new Map()})
    const most=oneShift.get(key),hours=(shift.stop-shift.start)/3600000
    most.all=Math.max(most.all,hours)
    if(!shift.task.sleep){
      most.active=Math.max(most.active,hours)
      most.night=Math.max(most.night,shift.night/3600000)
    }
    if(!shift.task.all_present)most.tasks.set(shift.task.id,{title:shift.task.title,hours:Math.max(most.tasks.get(shift.task.id)?.hours||0,hours)})
  }
  const person=context.role==='employee'?account.id:null
  for(const shift of workspace.savedShifts(context,{team:team?.id,from:first,end:last,person})){
    measure(shift)
    covered+=shift.people.length
    needed+=shift.required
    const missing=shift.required-shift.people.length
    if(missing>0)open.set(shift.task.team_name,(open.get(shift.task.team_name)||0)+missing)
    if(!staffedTeams.has(shift.task.team_id))teamsWithoutStaff.add(shift.task.team_name)
    for(const person of shift.people){
      if(context.role==='employee'&&person.id!==account.id)continue
      const total=forPerson(person)
      total.hours+=(shift.stop-shift.start)/3600000
      // Standby that allows sleep is part of the total, but it is shown apart from active day and night hours.
      if(shift.task.sleep){
        const standby=(shift.stop-shift.start)/3600000
        total.standby+=standby
        standbyHours+=standby
        addItem(total,'task-'+shift.task.id,shift.task.title,standby,0,false,standby)
        continue
      }
      total.night+=shift.night/3600000
      addItem(total,'task-'+shift.task.id,shift.task.title,(shift.stop-shift.start)/3600000,shift.night/3600000)
    }
  }
  for(const assignment of workspace.eventAssignments(context,first,last,person)){
    if(team&&team.id!==assignment.team_id)continue
    const from=Math.max(Date.parse(assignment.start_at+'Z'),Date.parse(first+'T00:00Z'))
    const until=Math.min(Date.parse(assignment.end_at+'Z'),Date.parse(last+'T24:00Z'))
    if(until<=from)continue
    const person={id:assignment.id,first_name:assignment.first_name,last_name:assignment.last_name,team_id:assignment.team_id,team_name:assignment.team_name,role:assignment.role}
    const total=forPerson(person)
    total.eventHours+=(until-from)/3600000
    total.hours+=(until-from)/3600000
    const night=nightMs(from,until)/3600000
    total.night+=night
    total.eventNight+=night
    addItem(total,'event-'+assignment.event_id,assignment.title,(until-from)/3600000,night,true)
  }
  const entries=[...totals.values()]
  const maximum=entries.reduce((max,total)=>Math.max(max,total.hours),1)
  const totalHours=entries.reduce((sum,total)=>sum+total.hours,0)
  return {entries,maximum,totalHours,standbyHours,teamsWithoutStaff,covered,needed,open,oneShift}
}

// What one person in a team carries. People who can be assigned but have no shifts count too.
export function teamLoad(members){
  const pool=members.filter(total=>total.assignable)
  const people=pool.length?pool:members
  const average=read=>people.reduce((sum,total)=>sum+read(total),0)/people.length
  const all=people.map(total=>total.hours)
  return {people:people.length,average:average(total=>total.hours),tasks:average(total=>total.hours-total.standby-total.eventHours),
    standby:average(total=>total.standby),events:average(total=>total.eventHours),low:Math.min(...all),high:Math.max(...all)}
}

// The lowest and highest share in a team for each measure that planning keeps even, and whether one shift explains the gap.
export function balanceSummary(members,most){
  if(!most||members.length<2)return []
  const row=(kind,label,read,shift)=>{
    const values=members.map(read),low=Math.min(...values),high=Math.max(...values)
    return {kind,label,low,high,even:high-low<=shift+0.01}
  }
  const standby=members.some(total=>total.standby)
  return [
    row('active',standby?'שעות פעילות':'סה״כ שעות',total=>total.hours-total.standby,most.active),
    row('night','שעות לילה',total=>total.night,most.night),
    ...[...most.tasks].map(([id,{title,hours}])=>row('task',title,total=>total.items.get('task-'+id)?.hours||0,hours)),
    ...(standby?[row('all','סה״כ שעות כולל כוננות',total=>total.hours,most.all)]:[])
  ]
}
