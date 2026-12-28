// Why someone's hours are far from their team's, in a few words. Only a cause that accounts for most of the difference
// is named, and what the leave is for is never part of it.
import { nameInTeam } from './words.mjs'
import { nightMs } from './schedule.mjs'
import { shortDays } from './workspace-ui.mjs'

const hour=3600000,day=24*hour
const dateOf=value=>new Date(value).toISOString().slice(0,10)
const measures={
  total:(start,stop)=>(stop-start)/hour,
  active:(start,stop,sleep)=>sleep?0:(stop-start)/hour,
  night:(start,stop,sleep)=>sleep?0:nightMs(start,stop)/hour
}

// Returns a function that explains one person's hours against what is usual in the team, or gives an empty text.
export function loadReasons(workspace,account,context,first,last,team=null) {
  const from=Date.parse(first+'T00:00Z'),until=Date.parse(last+'T00:00Z')+day
  const clip=item=>({...item,starts:Math.max(item.starts,from),stops:Math.min(item.stops,until)})
  const own=(rows,key)=>Map.groupBy(rows.map(clip).filter(row=>row.stops>row.starts),row=>row[key])
  const shifts=workspace.savedShifts(context,{team,from:first,end:last})
  // A deputy who may see the workload does not see who is on leave anywhere else, so not here either.
  const away=own(workspace.approvedAbsences(account.id,context.deputy?{role:'employee'}:context,first,last),'account_id')
  const activities=own(workspace.eventAssignments(context,first,last)
    .map(row=>({...row,starts:Date.parse(row.start_at+'Z'),stops:Date.parse(row.end_at+'Z')})),'id')
  const joined=workspace.joinedTeams(),taken=Map.groupBy(workspace.takenShifts(shifts),row=>row.person.id)
  const workDays=new Map([...Map.groupBy(shifts,shift=>shift.task.team_id)].map(([id,rows])=>[id,[...new Set(rows.map(row=>row.date))]]))

  return ({person,hours,usual,measure='total'})=>{
    const sizeOf=measures[measure],most=Math.abs(hours-usual)/2,sum=(rows,read)=>rows.reduce((all,row)=>all+read(row),0)
    if(hours<usual){
      const days=workDays.get(person.team_id)||[]
      // The part of the usual load that falls in these hours.
      const share=rows=>sum(days,date=>{
        const start=Date.parse(date+'T00:00Z')
        return Math.min(day,sum(rows,row=>Math.max(0,Math.min(row.stops,start+day)-Math.max(row.starts,start))))/day
      })*usual/days.length
      const absent=away.get(person.id)||[],since=joined.get(person.id)
      if(absent.length&&share(absent)>=most)
        return `${absent.every(row=>String(row.id).startsWith('urgent'))?'בהיעדרות':'ביציאה'} ${shortDays(absent.flatMap(row=>daysOf(row)))}`
      if(since?.team===person.team_id&&since.at>from&&since.at<until&&share([{starts:from,stops:since.at}])>=most)
        return `בצוות מ־${shortDays([dateOf(since.at)])}`
      return ''
    }
    const events=sum(activities.get(person.id)||[],row=>sizeOf(row.starts,row.stops))
    if(events>=most)return 'כולל פעילות חד־פעמית'
    // Shifts taken from someone who is away at that time.
    const covered=(taken.get(person.id)||[]).filter(({shift,from:other})=>
      (away.get(other.id)||[]).some(row=>row.starts<shift.stop&&row.stops>shift.start))
    if(!covered.length||sum(covered,({shift})=>sizeOf(shift.start,shift.stop,shift.task.sleep))<most)return ''
    return 'במקום '+[...Map.groupBy(covered,row=>row.from.id).values()]
      .map(rows=>`${nameInTeam(rows[0].from,rows[0].shift.task.team_name)} ב־${shortDays(rows.map(row=>row.shift.date))}`).join(', ')
  }
}
const daysOf=({starts,stops})=>{
  const days=[]
  for(let at=Date.parse(dateOf(starts));at<stops;at+=day)days.push(dateOf(at))
  return days
}
