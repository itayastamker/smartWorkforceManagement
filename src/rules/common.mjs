// Who someone is, what time it is, and what more than one kind of rule does. Nothing here is called from a page.
import { localNow } from '../saved-shifts.mjs'
import { timesOf } from './wording.mjs'
import { defaultCeilingMinutes } from '../schedule.mjs'

export function commonRules({clock,store,workspace}) {
  // The local moment, in the same form as stored activity times. What is already over is a record and never changes.
  const moment=()=>new Date(localNow(clock())).toISOString().slice(0,16)
  const today=()=>moment().slice(0,10)
  const isOwner=id=>Boolean(store.people.ownerSeat(id??null))
  const ownerIds=()=>store.people.ownerIds().map(row=>row.account_id)
  // A main manager may also manage one team. In that team no second approval is needed.
  const ownerLeads=team=>isOwner(store.teams.managerOf(team)?.account_id)
  function notify(recipients,actor,request,message) {
    for(const id of new Set(recipients))if(id&&id!==actor)store.notices.aboutRequest(id,request,message)
  }
  // Keeps what was asked for, also for a request that had no exact times until now.
  function saveTimes(request,asked,{leaves_at,returns_at}) {
    store.requests.saveTimes(request,leaves_at,returns_at,asked.leaves_at,asked.returns_at)
  }
  const nameOf=id=>store.people.named(id).name
  // Undecided requests are closed, because nobody would be able to decide them.
  function leaveTeam(actor,id) {
    const current=store.teams.membership(id)
    const open=store.requests.closeOpen(id)
    for(const {request_id} of open)store.requests.log(request_id,actor,'cancelled')
    if(!current)return
    // A deputy's rights came from the manager who is leaving.
    if(current.role==='manager')store.teams.clearPermissions(current.team_id)
    store.teams.leave(id)
  }
  const mayDecide=(context,r)=>!r.cancelled&&r.account_id!==context.accountId&&
    (r.status===(context.role==='owner'?'final':'review')||r.status==='review'&&context.role==='owner'&&context.team?.team_id===r.team_id)
  function activityDuring({account_id,leaves_at,returns_at}) {
    const activity=workspace.eventAssignments({role:'owner'},leaves_at.slice(0,10),returns_at.slice(0,10))
      .find(item=>item.id===account_id&&item.start_at<returns_at&&item.end_at>leaves_at)
    return activity&&`${nameOf(account_id)} כבר משובץ לפעילות ״${activity.title}״ (${timesOf(activity.start_at,activity.end_at)}). יש להחליף אותו במסך הפעילויות לפני האישור.`
  }
  // Someone on approved leave cannot take part, so whoever sent the invitation learns about it now.
  function declineInvites({account_id,leaves_at,returns_at}){
    for(const event of workspace.pendingInvites(account_id).filter(event=>event.start_at<returns_at&&event.end_at>leaves_at)){
      store.events.declineFor(event.id,account_id)
      store.notices.readUnreadEvent(account_id,event.id)
      store.notices.alert(event.created_by,event.team_id,'דחיית זימון עקב היעדרות מאושרת · '+nameOf(account_id)+' · '+event.title)
    }
  }
  const addCeilings=()=>store.tasks.addMissingCeilings(defaultCeilingMinutes).changes
  return {isOwner,leaveTeam,moment,ownerIds,saveTimes,nameOf,mayDecide,activityDuring,today,notify,ownerLeads,addCeilings,declineInvites}
}
