// Approved leave, and someone who suddenly cannot come.
import { stampOf, urgentDays, dayMs } from './basics.mjs'
import { closing, timesOf } from './wording.mjs'

export function absenceRules({store,moment,rights,reschedule,nameOf,activityDuring,declineInvites,ownerIds}) {
  return {
    approvedAbsences(id,context,start,end) {
      return store.requests.approved(...[1,2].flatMap(()=>[end,start,id,context.role,context.team?.team_id??null,context.role]))
        .map(row=>({...row,starts:Date.parse(row.leaves_at+'Z'),stops:Date.parse(row.returns_at+'Z')}))
    },
    // People of these teams who were marked as unavailable and are not back yet.
    urgentAbsences(context) {
      return store.shifts.urgentAbsences(moment(),context.role,context.team?.team_id??null)
    },
    // Someone fell ill or cannot come. It is planned like an approved leave, for a short time and without a request.
    markAway(actor,context,data) {
      if(!rights.read(actor).includes('away'))return 'אין הרשאה לסמן חייל כלא זמין.'
      const id=data.get('person'),person=this.roster(context).find(person=>person.id===id&&person.team_id!==null)
      if(!person||id===actor)return 'יש לבחור אדם מהצוות שלך.'
      const now=moment(),[leaves,returns]=['from','until'].map(name=>stampOf(data.get(name)))
      if(!leaves||!returns)return 'יש להזין מתי אי־הזמינות מתחילה ומתי היא מסתיימת.'
      const from=leaves<now?now:leaves
      if(returns<=from)return 'הסיום צריך להיות אחרי ההתחלה, ואחרי השעה הנוכחית.'
      if(Date.parse(returns+'Z')-Date.parse(from+'Z')>urgentDays*dayMs)return `אפשר לסמן עד ${urgentDays} ימים. להיעדרות ארוכה יותר צריך בקשת יציאה.`
      return reschedule(actor,'leave',()=>{
        const row={account_id:id,leaves_at:from,returns_at:closing(returns)}
        if(this.approvedAbsences(id,{role:'employee'},from.slice(0,10),row.returns_at.slice(0,10)).some(other=>other.leaves_at<row.returns_at&&other.returns_at>from))
          return `${nameOf(id)} כבר בהיעדרות בחלק מהזמן הזה.`
        const blocked=activityDuring(row)
        if(blocked)return blocked
        store.shifts.addAbsence(id,from,row.returns_at,actor)
        declineInvites(row)
        const by=nameOf(actor),when=timesOf(from,row.returns_at)
        store.notices.alert(id,person.team_id,`סומנת כלא זמין על ידי ${by} · ${when}`)
        for(const other of new Set([store.teams.managerOf(person.team_id)?.account_id,...ownerIds()]))
          if(other&&other!==actor&&other!==id)store.notices.alert(other,person.team_id,`${nameOf(id)} סומן כלא זמין על ידי ${by} · ${when}`)
      })
    },
    // Ends it now, or takes it back when it has not started. The hours that passed stay on record.
    endAway(actor,context,data) {
      if(!rights.read(actor).includes('away'))return 'אין הרשאה לעדכן את הזמינות.'
      return reschedule(actor,'leave',()=>{
        const row=this.urgentAbsences(context).find(row=>row.id===Number(data.get('absence'))),now=moment()
        if(!row)return 'הסימון כבר הסתיים.'
        if(row.leaves_at<now)store.shifts.shortenAbsence(closing(now),row.id)
        else store.shifts.cancelAbsence(row.id)
        store.notices.alert(row.account_id,row.team_id,`סומנת שוב כזמין על ידי ${nameOf(actor)}`)
      })
    }
  }
}
