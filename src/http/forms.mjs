import { hashPassword, matches, passwordError } from '../passwords.mjs'
import { validEmail } from '../pilot.mjs'

// Which address calls which rule of the workspace, and the page that shows its answer.
export function workspaceForms({pilot, workspace, planner, mailer, mailLink, linkUrl, rateLimited}) {
  async function currentPasswordError(account,data) {
    if(rateLimited(account.id))return 'בוצעו יותר מדי ניסיונות. נסו שוב בעוד דקה.'
    if(!await matches(data.get('current')||'',pilot.lookup(account.id)))return 'הסיסמה הנוכחית שגויה.'
  }

  const returnHome=(account,error)=>error||{location:workspace.context(account.id).role==='owner'?'/people':'/overview'}

  const workspacePosts={
    '/assistant/approve':{view:'assistant'},'/assistant/reject':{view:'assistant'},'/assistant/keys':{view:'assistant'},'/assistant/keys/revoke':{view:'assistant'},
    '/assistant/back':{view:'assistant',update:(account,context,data)=>planner.endAway(account.id,context,data)},
    ...(pilot?{
      '/people/invite':{view:'invite',ownerOnly:true,update:(account,context,data)=>{
        const team=Number(data.get('team'))
        const shared=data.get('shared')==='1',code=pilot.invite(account.space,account.id,team,shared)
        if(!code)return 'יש לבחור צוות פעיל.'
        account.issued={team,code,shared}
      }},
      '/people/revoke':{view:'invite',ownerOnly:true,update:(account,context,data)=>pilot.revoke(account.space,account.id,Number(data.get('team')))},
      '/people/reset-link':{view:'profile',ownerOnly:true,update:(account,context,data,req)=>{
        const id=data.get('accountId')||'',login=pilot.login(id)
        if(login?.space!==account.space||login.verified_at||workspace.context(id).role==='owner')return 'אי אפשר ליצור קישור לחשבון הזה.'
        account.issuedReset=linkUrl(req,pilot.createLink('issued',{account:id}))
        return {show:new URLSearchParams({id})}
      }},
      '/account/name':{view:'account',update:(account,context,data)=>planner.rename(account.id,data)||{location:'/account?saved=name'}},
      '/account/email':{view:'account',update:async(account,context,data,req)=>{
        const email=(data.get('email')||'').trim().toLowerCase()
        if(!validEmail(email))return 'יש להזין כתובת אימייל תקינה.'
        const wrong=await currentPasswordError(account,data)
        if(wrong)return wrong
        if(!mailer)return pilot.setEmail(account.id,email,false)||{location:'/account?saved=email'}
        const taken=pilot.lookup(email)
        await mailLink(req,taken&&taken.id!==account.id?'exists':'email',{account:account.id,address:email,payload:{email}})
        return {location:'/account?saved=sent'}
      }},
      '/account/password':{view:'account',update:async(account,context,data)=>{
        const password=data.get('password')||'',invalid=passwordError(password)||await currentPasswordError(account,data)
        if(invalid)return invalid
        const {salt,verifier}=await hashPassword(password)
        pilot.setPassword(account.id,salt,verifier)
        return {session:'/account?saved=password'}
      }}
    }:{}),
    '/calendar/staffing':{view:'calendar',update:(account,context,data)=>planner.setShiftStaffing(account.id,context,data)},
    '/workload/replan':{view:'workload'},
    '/workload/approve':{view:'workload',update:(account,context,data)=>planner.approveException(account.id,context,data)},
    '/workload/fill':{view:'workload',update:(account,context,data)=>planner.fillPlace(account.id,context,data)},
    '/workload/solve':{view:'workload',update:(account,context,data)=>planner.applySolution(account.id,context,data)},
    '/account/photo':{view:'account',update:(account,context,data)=>planner.savePhoto(account.id,data)},
    '/account/profile':{view:'account',update:(account,context,data)=>planner.saveProfile(account.id,data)},
    '/people/permissions':{view:'people',update:(account,context,data)=>planner.setPermissions(account.id,data)},
    '/people/manager':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.appointManager(account.id,data)},
    '/people/deputy-approval':{view:'people',update:(account,context,data)=>planner.setDeputyApproval(account.id,data)},
    '/people/deputy':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.appointDeputy(account.id,data)},
    '/people/approval':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.setApproval(account.id,data)},
    '/people/teams':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.createTeam(data,account.id)},
    '/people/teams/rename':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.renameTeam(data)},
    '/people/teams/archive':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.archiveTeam(account.id,data)},
    '/people/teams/restore':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.restoreTeam(account.id,data)},
    '/people/remove':{view:'profile',ownerOnly:true,update:(account,context,data)=>
      planner.removePerson(account.id,data,pilot?pilot.removeLogin(account.space):undefined)||{location:'/people'}},
    '/people/restore':{view:'people',ownerOnly:true,update:(account,context,data)=>
      planner.restorePerson(account.id,data,pilot?pilot.restoreLogin(account.space):undefined)},
    '/people/owners/appoint':{view:'people',ownerOnly:true,update:(account,context,data)=>
      pilot&&!pilot.login(data.get('accountId')||'')?'יש לבחור אדם שיש לו חשבון במערכת.':returnHome(account,planner.appointOwner(account.id,data))},
    '/people/owners/release':{view:'people',ownerOnly:true,update:(account,context,data)=>returnHome(account,planner.releaseOwner(account.id,data))},
    '/people/assign':{view:'people',ownerOnly:true,update:(account,context,data)=>planner.changeMembership(account.id,data)},
    '/people/transfer':{view:'profile',ownerOnly:true,update:(account,context,data)=>planner.changeMembership(account.id,data,true)},
    '/people/transfer-inline':{view:'people',ownerOnly:true,update:(account,context,data)=>{
      data.set('role',data.get('previousRole')||'')
      return planner.changeMembership(account.id,data,true)
    }},
    '/requests':{view:'requests',update:(account,context,data)=>planner.submitRequest(account.id,context,data)},
    '/requests/review':{view:'requests',update:(account,context,data)=>planner.decide(account.id,context,data)},
    '/requests/cancel':{view:'requests',update:(account,context,data)=>planner.cancelRequest(account.id,data)},
    '/tasks':{view:'tasks',update:(account,context,data)=>planner.createTask(account.id,context,data)},
    '/tasks/edit':{view:'tasks',update:(account,context,data)=>planner.editTask(account.id,context,data)},
    '/tasks/staffing':{view:'tasks',update:(account,context,data)=>planner.setTaskStaffing(context,data)},
    '/tasks/cancel':{view:'tasks',update:(account,context,data)=>planner.cancelTask(context,data)},
    '/events':{view:'events',update:(account,context,data)=>planner.createEvent(account.id,context,data)},
    '/events/dismiss':{view:'events',ownerOnly:true,update:(account,context,data)=>planner.dismissStaffing(account.id,data)},
    '/events/replace':{view:'events',update:(account,context,data)=>planner.replaceParticipant(account.id,data)},
    '/events/cancel':{view:'events',update:(account,context,data)=>planner.cancelEvent(context,data)},
    '/notifications/reply':{view:'notifications',update:(account,context,data)=>planner.replyToInvite(account.id,data)}
  }

  return {workspacePosts}
}
