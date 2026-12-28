// Requests for leave, from sending one to the decision about it.
import { parseDateInput, parseTimeInput } from '../date-time-input.mjs'
import { closing, leaveOf, readableStamp, requestSteps, effectWarnings } from './wording.mjs'
import { Unconfirmed } from './basics.mjs'

export function requestRules({store,rights,ownerIds,moment,today,atomic,notify,nameOf,mayDecide,activityDuring,saveTimes,ownerLeads,declineInvites,compareTeam,shifts,shown}) {
  return {
    requests(id,context) {
      const team=context.team?.team_id??null
      return store.requests.visibleTo(id,context.role==='owner'&&team?'manager':context.role,team,rights.read(id).some(k=>k==='approve'||k==='reject')?'deputy':'',team,context.role)
    },
    history(id) {
      return store.requests.history(id)
    },
    // The people an open request waits for now. It is empty when the team has no manager.
    waitingFor(request) {
      if(request.cancelled||!['review','final'].includes(request.status))return null
      const ids=request.status==='final'?ownerIds():[store.teams.managerOf(request.team_id)?.account_id].filter(Boolean)
      return ids.map(id=>store.people.fullName(id))
    },
    // A shift that has already begun stays as it is, even when a leave starts in the middle of it.
    startedShiftDuring(request) {
      if(request.cancelled||!['review','final','approved'].includes(request.status))return
      const now=Date.parse(moment()+'Z'),starts=Date.parse(request.leaves_at+'Z'),stops=Date.parse(request.returns_at+'Z')
      if(starts>now+86400000*2||stops<=now)return
      return this.savedShifts({role:'owner'},{person:request.account_id}).find(shift=>shift.locked&&shift.stop>now&&shift.start<stops&&shift.stop>starts)
    },
    submitRequest(id,context,data) {
      if(context.role!=='employee'||!context.team)return 'אפשר להגיש בקשה מחשבון עובד שמשויך לצוות.'
      const start=parseDateInput(data.get('start')),end=parseDateInput(data.get('end')),reason=data.get('reason')?.trim()
      if(!start||!end||start>end||!reason||reason.length>300)return 'יש להזין טווח תאריכים וסיבה עד 300 תווים.'
      const typed=['fromTime','toTime'].map(name=>data.get(name)?.trim()),[fromTime,toTime]=typed.map(parseTimeInput)
      if(typed.some(Boolean)&&!(fromTime&&toTime))return 'יש להזין גם שעת יציאה וגם שעת חזרה.'
      // Without times the request covers whole days, from midnight to midnight.
      const leaves=start+'T'+(fromTime||'00:00'),returns=toTime?closing(end+'T'+toTime):end+'T24:00'
      if(returns<=leaves)return 'החזרה צריכה להיות אחרי היציאה.'
      if(start<today()||returns<=moment())return 'אפשר לבקש יציאה מהיום והלאה. זמן שכבר עבר לא משתנה.'
      return atomic(()=>{
        const added=store.requests.submit(start,returns.slice(0,10),reason,id,returns,leaves)
        if(!added)return 'חסר מנהל צוות או שכבר קיימת בקשה חופפת.'
        store.requests.recordTimes(added.id,leaves,returns,leaves,returns)
        store.requests.log(added.id,id,'submitted')
        notify([store.teams.managerOf(added.team_id)?.account_id],id,added.id,
          `בקשת היעדרות חדשה של ${nameOf(id)} (${leaveOf(leaves,returns)}) ממתינה להחלטה שלך.`)
      })
    },
    decide(id,context,data) {
      const request=Number(data.get('requestId')),action=data.get('decision')
      const current=this.context(id)
      if(current.role!=='owner'&&action!=='forward'&&!current.rights.includes(action))return 'אין הרשאה לפעולה זו.'
      const deputy=current.role==='employee'&&['approve','reject'].includes(action)&&current.rights.includes(action)&&current.team
      const next=deputy?(action==='approve'?'approved':'rejected_initial'):context.role==='manager'&&action==='forward'?'final':['owner','manager'].includes(context.role)&&action==='approve'?'approved':action==='reject'?(context.role==='manager'?'rejected_initial':'rejected'):null
      if(!next||!Number.isSafeInteger(request))return 'יש לבחור פעולה מותרת.'
      const why=action==='reject'&&data.get('rejection')?.trim()||''
      if(why.length>300)return 'סיבת הדחייה יכולה לכלול עד 300 תווים.'
      return atomic(()=>{
        const delegated=context.role==='manager'&&next==='approved'
        if(delegated&&!this.canApprove(id))return 'אין הרשאה לאישור סופי.'
        const pending=this.requests(id,current).find(r=>r.id===request&&mayDecide(current,r))
        if(!pending)return 'הבקשה כבר השתנתה או שאין הרשאה להחליט עליה.'
        const now=moment(),late=next==='approved'&&pending.leaves_at<now
        if(['final','approved'].includes(next)&&pending.returns_at<=now)return 'הזמן של הבקשה כבר עבר. אפשר רק לדחות אותה.'
        // The person was on duty while the request waited, so the time that passed stays as it is.
        const from=late?now:pending.leaves_at
        if(next==='approved'){
          const blocked=activityDuring({...pending,leaves_at:from})
          if(blocked)return blocked
        }
        const updated=store.requests.decide(next,late?from.slice(0,10):null,request,id,['manager','owner'].includes(current.role)?id:null,deputy?.team_id??null,context.role==='owner'?id:null)
        if(!updated)return 'הבקשה כבר השתנתה או שאין הרשאה להחליט עליה.'
        const span={account_id:updated.account_id,leaves_at:from,returns_at:pending.returns_at}
        if(late)saveTimes(request,pending,span)
        store.requests.log(request,id,next)
        if(why)store.requests.saveRejection(request,why)
        const later=why?` סיבה: ${why}`:late?` היא חלה מ־${readableStamp(from)}, כי הזמן שלפני כן כבר עבר.`:''
        const dates=leaveOf(from,pending.returns_at),step=requestSteps(this.history(request)).at(-1).text
        notify([updated.account_id],id,request,`בקשת ההיעדרות שלך (${dates}) ${step}.${later}`)
        notify([deputy&&next==='approved'&&ownerLeads(updated.team_id)?null:store.teams.managerOf(updated.team_id)?.account_id],id,request,
          `בקשת ההיעדרות של ${nameOf(updated.account_id)} (${dates}) ${step}.${later}`)
        if(next==='approved')declineInvites(span)
        if(next==='final')notify(ownerIds(),id,request,`בקשת ההיעדרות של ${nameOf(updated.account_id)} (${pending.team_name}, ${dates}) הומלצה לאישור על ידי ${nameOf(id)} וממתינה לאישור הסופי שלך. סיבת הבקשה: ${pending.reason}.`)
        if(next!=='approved')return
        const compared=compareTeam({...pending,...span})
        shifts.syncLeave(id,request,store.teams.membership(updated.account_id)?.team_id??updated.team_id)
        // The schedule may have changed since the page was opened, so what counts is the plan that is saved now.
        const effect=compared()
        if(effect.token&&data.get('confirmed')!==effect.token){
          shown.set(request,{others:0,names:[],together:[],...shown.get(request),...effect})
          throw new Unconfirmed(`האישור ישפיע על הצוות: ${effectWarnings(effect).join(' ')} כדי לאשר בכל זאת, יש לאשר מתוך האזהרה שבבקשה.`)
        }
        // Nothing is left for the main manager to decide here, so the notice carries every detail.
        if(delegated||deputy)notify(ownerIds(),id,request,
          `בקשת ההיעדרות של ${nameOf(updated.account_id)} (${pending.team_name}, ${dates}) ${step}.${deputy?' האישור ניתן על ידי סגן הצוות.':''}${later} סיבת הבקשה: ${pending.reason}. ${effect.replacements}`)
      })
    },
    // An approved leave that is not over can be cancelled by the commander of the team or by the main manager.
    mayCancel(context,r) {
      return !r.cancelled&&r.status==='approved'&&r.returns_at>moment()&&r.account_id!==context.accountId&&
        ['owner','manager'].includes(context.role)&&rights.read(context.accountId).includes('reject')
    },
    cancelRequest(id,data) {
      const request=Number(data.get('requestId')),why=data.get('why')?.trim()||''
      if(!Number.isSafeInteger(request))return 'בקשה לא תקינה.'
      if(why.length>300)return 'סיבת הביטול יכולה לכלול עד 300 תווים.'
      return atomic(()=>{
        const context=this.context(id),row=this.requests(id,context).find(r=>r.id===request),now=moment()
        const own=row?.account_id===id,refused='הבקשה כבר השתנתה או שאין הרשאה לבטל אותה.'
        if(!row||row.cancelled||!['review','final','approved'].includes(row.status))return refused
        const started=row.status==='approved'&&row.leaves_at<now
        if(started&&row.returns_at<=now)return 'ההיעדרות כבר הסתיימה ונשמרת כפי שהייתה.'
        if(!own&&!this.mayCancel(context,row))return refused
        const who=row.account_id,by=own?'':` על ידי ${nameOf(id)}`,because=!own&&why?` סיבה: ${why}`:''
        const managers=[store.teams.managerOf(store.teams.membership(who)?.team_id??row.team_id)?.account_id,...(row.status!=='review'?ownerIds():[])].filter(other=>other!==who)
        if(started){
          // The time already spent away stays on record. The person is available again from now.
          const returns_at=closing(now)
          store.requests.endOn(returns_at.slice(0,10),request)
          saveTimes(request,row,{leaves_at:row.leaves_at,returns_at})
          store.requests.log(request,id,'shortened')
          if(!own)notify([who],id,request,`היציאה שלך הסתיימה${by}, ב־${readableStamp(now)}. מעכשיו אפשר לשבץ אותך.${because}`)
          notify(managers,id,request,own?`${nameOf(who)}: חזרה מוקדמת מהיעדרות, ב־${readableStamp(now)}.`:`${nameOf(who)}: היציאה הסתיימה${by}, ב־${readableStamp(now)}.${because}`)
        }else{
          store.requests.cancel(request)
          store.requests.log(request,id,'cancelled')
          if(!own&&why)store.requests.saveRejection(request,why)
          const dates=leaveOf(row.leaves_at,row.returns_at)
          if(!own)notify([who],id,request,`היציאה שלך (${dates}) בוטלה${by}.${because}`)
          notify(managers,id,request,`${nameOf(who)}: בקשת ההיעדרות (${dates}) בוטלה${by}.${because}`)
        }
        const freed={team_id:store.teams.membership(who)?.team_id??row.team_id,from:Math.max(Date.parse(now+'Z'),Date.parse(row.leaves_at+'Z')),until:Date.parse(row.returns_at+'Z')}
        const moved=row.status==='approved'?shifts.syncReturn(id,request,freed):0
        // For the page that answers.
        data.set('moved',moved)
      })
    }
  }
}
