// Exceptions in the workload and places that stay open: ways out of them, approving them and filling a place.
import { solveException, freeFor } from '../exception-solutions.mjs'
import { sameBreaks, limitBreaks } from '../workload-exceptions.mjs'
import { slotKey } from './basics.mjs'

export function exceptionRules({rights,atomic,outOfDate,movePeople,store,moment,isOwner}) {
  return {
    // Ways out of one exception in the workload, for whoever may change the shifts of that team.
    solutions(actor,context,exception) {
      return context.rights.includes('staff')?solveException(this,{id:actor},context,exception):null
    },
    // Makes the changes of one solution, exactly as they were shown.
    applySolution(actor,context,data) {
      if(!rights.read(actor).includes('staff'))return 'אין הרשאה לערוך כוח אדם.'
      return atomic(()=>{
        const option=this.solutions(actor,context,{kind:data.get('kind'),personId:data.get('person'),start:Number(data.get('start'))||0})
          ?.options.find(option=>option.token===data.get('token'))
        if(!option)throw outOfDate()
        movePeople(actor,option.opens?'refusal':'staffing',option.moves)
      })
    },
    // The approval of each of these passed limits. "breaks" holds all of a person's, because one approval covers only one.
    approvalsFor(breaks) {
      const rows=[...new Map(breaks.map(({person})=>[person.id,person])).values()].flatMap(person=>
        store.shifts.approvalsOf(person.id).map(row=>({...row,person,start:row.starts,stop:row.stops})))
      return sameBreaks(breaks,rows)
    },
    // The schedule stays as it was planned, and the commander is not asked about this again.
    approveException(actor,context,data) {
      if(!rights.read(actor).includes('staff'))return 'אין הרשאה להחליט על חריגה.'
      return atomic(()=>{
        const personId=data.get('person'),breaks=limitBreaks(this,context),item=breaks.find(item=>item.kind===data.get('kind')&&item.person.id===personId&&
          item.start===Number(data.get('start'))&&item.length===Number(data.get('length')))
        if(!item)throw outOfDate()
        const known=()=>this.approvalsFor(breaks).get(item)
        // An older approval of the same hours must not take the place of the one that is undone.
        if(data.get('undo')==='1')for(let row=known();row;row=known())store.shifts.withdrawApproval(row.id)
        else if(!known())store.shifts.approve(personId,item.kind,item.start,item.stop,item.length,actor)
      })
    },
    // Hours in which someone was taken off a shift. For planning they are not available then.
    refusals() {
      return store.shifts.refusals()
        .map(row=>({...row,refused:true,start_date:new Date(row.starts).toISOString().slice(0,10),end_date:new Date(row.stops-1).toISOString().slice(0,10)}))
    },
    // Places that are open because a commander took someone off, soonest first.
    placesToFill(context,team=null) {
      const now=Date.parse(moment()+'Z'),refused=Map.groupBy(this.refusals().filter(row=>row.starts>now),row=>`${row.task_id}:${row.starts}:${row.stops}`)
      if(!refused.size)return []
      return this.savedShifts(context,{team,from:moment().slice(0,10)}).filter(shift=>shift.missing&&!shift.locked&&refused.has(slotKey(shift)))
        .map(shift=>({shift,names:refused.get(slotKey(shift)).map(row=>row.name)}))
    },
    freeFor(actor,context,shift) {return context.rights.includes('staff')?freeFor(this,{id:actor},context,shift):[]},
    fillPlace(actor,context,data) {
      if(!rights.read(actor).includes('staff'))return 'אין הרשאה לערוך כוח אדם.'
      return atomic(()=>{
        const place=this.placesToFill(context).find(({shift})=>slotKey(shift)===data.get('place'))
        const person=place&&this.freeFor(actor,context,place.shift).find(person=>person.id===data.get('person'))
        if(!person)throw outOfDate()
        movePeople(actor,'staffing',[{shift:place.shift,out:null,in:person}])
      })
    },
    staffingQueue(context){
      if(!context.rights?.includes('fillEvent'))return []
      return store.events.staffingQueue(context.role,context.team?.team_id??null)
    },
    dismissStaffing(actor,data){
      if(!isOwner(actor))return 'רק המנהל הראשי יכול לבטל בקשה.'
      if(!store.events.dismissStaffing(Number(data.get('draft'))).changes)return 'הבקשה כבר נסגרה.'
    }
  }
}
