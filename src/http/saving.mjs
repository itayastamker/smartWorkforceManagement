// Saving what a form sent, and choosing the page that comes next.
import { parseDateInput } from '../date-time-input.mjs'
import { redirect } from './sessions.mjs'

// The part of an address that says which days and teams a page shows.
const shownPart=(data,...more)=>new URLSearchParams([...data].filter(([key])=>['mode','date','week','month','scope','from','to',...more].includes(key)))

export function savingRoutes({pilot,workspace,checks,changes,assistantKey,perform,startReplan,approvePrepared,respond,startSession}) {
  // The page after a form. "error" is a text to show, or what the rule asks to do next. "role" is from before the change.
  function next(res,{path,view,account,context,role,data,error}) {
    if(error?.preview){
      account.replacements=error.preview
      return respond(res,200,view,'',account,data)
    }
    if(error?.location)return redirect(res,error.location)
    if(error?.session)return startSession(res,account.id,error.session)
    if(error?.show)return respond(res,200,view,'',account,error.show)
    if(['/workload/solve','/workload/approve','/workload/fill'].includes(path)){
      const query=shownPart(data,'open')
      if(error)return respond(res,400,view,error,account,query)
      query.set('solved',path==='/workload/approve'?data.get('undo')==='1'?'undone':'approved':'1')
      return redirect(res,'/workload?'+query+'#exceptions')
    }
    if(!error&&path==='/assistant/back')return redirect(res,'/assistant?done=back')
    if(!error&&path==='/people/invite')return respond(res,200,'invite','',account)
    if(!error&&pilot&&path==='/people/teams/archive')pilot.revoke(account.space,account.id,Number(data.get('teamId')))
    // A commander sees what the cancellation did to the schedule. The person's own page stays as it was.
    if(!error&&path==='/requests/cancel'&&role!=='employee')return redirect(res,'/requests?'+new URLSearchParams({open:data.get('requestId'),done:'cancelled',moved:data.get('moved')||'0'}))
    if(!error&&path==='/notifications/reply')return redirect(res,'/notifications?answered='+encodeURIComponent(data.get('answer')))
    if(path==='/calendar/staffing'&&error?.warning)account.staffing=error.warning
    if(path==='/calendar/staffing'){
      const query=new URLSearchParams({mode:data.get('mode')||'day',date:parseDateInput(data.get('date'))||'',scope:data.get('scope')||''})
      for(const key of ['from','to'])if(data.has(key))query.set(key,data.get(key))
      if(!error)return redirect(res,'/calendar?'+query)
      for(const key of ['staff','starts','stops'])query.set(key,data.get(key)||'')
      if(error.warning)return respond(res,200,'calendar','',account,query)
      query.set('staffError','1')
      return respond(res,400,'calendar',error,account,query)
    }
    if(!error&&['/tasks','/tasks/edit'].includes(path)){
      const date=parseDateInput(data.get('start'))
      const scope=context.role==='owner'?`team-${Number(data.get('team'))}`:'team'
      return redirect(res,`/calendar?mode=day&date=${date}&scope=${scope}`)
    }
    if(!error&&path==='/people/permissions')return redirect(res,'/people?panel=permissions&saved=1&member='+encodeURIComponent(data.get('accountId')))
    if(!error&&['/people/approval','/people/deputy-approval'].includes(path)&&data.get('panel')==='permissions')
      return redirect(res,'/people?panel=permissions&saved=1')
    if(['/people/manager','/people/deputy','/people/approval'].includes(path)&&!error)return redirect(res,'/people?openTeam='+Number(data.get('team'))+'#team-'+Number(data.get('team')))
    let query=null
    if(path==='/tasks/edit'){
      data.set('edit',data.get('taskId')||'')
      query=data
    }
    if(['/people/transfer','/people/remove','/people/reset-link'].includes(path))query=new URLSearchParams({id:data.get('accountId')||''})
    if(path==='/people/transfer-inline'){
      if(error)query=new URLSearchParams({transferPerson:data.get('accountId')||''})
      else return redirect(res,`/people?openTeam=${encodeURIComponent(data.get('team'))}#team-${encodeURIComponent(data.get('team'))}`)
    }
    // A refused decision shows the request open, with its warning.
    if(error&&path==='/requests/review')query=new URLSearchParams({open:data.get('requestId')||''})
    return error?respond(res,400,view,error,account,query||(['/tasks','/events','/requests'].includes(path)?data:undefined)):
      redirect(res,'/'+view+(query?'?'+query:''))
  }
  // "stillSignedIn" is asked again just before saving, because a change can wait for a plan.
  return async function save(req,res,{path,operation,account,context,data,stillSignedIn}) {
    const {view}=operation
    if(path==='/requests/review'&&data.get('decision')==='approve'){
      const reader=workspace.context(account.id),request=workspace.requests(account.id,reader).find(r=>r.id===Number(data.get('requestId')))
      if(request&&workspace.savedEffect(account.id,reader,request))await checks.ready(request.id)
    }
    const fresh=workspace.context(account.id)
    if(operation.ownerOnly&&fresh.role!=='owner')return res.writeHead(403).end()
    if(path==='/assistant/approve'){
      const error=await approvePrepared(account,data)
      return error?respond(res,409,view,error,account):redirect(res,'/assistant?done=approved')
    }
    if(path==='/assistant/reject')return redirect(res,'/assistant'+(changes.close(account.id,Number(data.get('change'))||0,'rejected')?'?done=rejected':''))
    if(path.startsWith('/assistant/keys')){
      // A key belongs to the person who signed in, not to an account that the main manager only looks at.
      if(account.preview)return res.writeHead(403).end()
      if(path==='/assistant/keys/revoke')return redirect(res,'/assistant'+(assistantKey.revoke(account.id,data.get('key'))?'?done=revoked#connect':''))
      const made=assistantKey.create(account.id,data.get('label')||'',data.get('scope')==='prepare',account.space||null)
      account.assistantKey=made.token
      account.assistantFailed=Boolean(made.error)
      return respond(res,made.error?400:200,view,made.error||'',account)
    }
    if(path==='/workload/replan'){
      const query=shownPart(data)
      if(!workspace.mayReplan(account.id,fresh,Number(data.get('team'))))return respond(res,403,view,'אין הרשאה לתכנן מחדש את המשמרות של הצוות הזה.',account,query)
      const job=startReplan(account,data)
      // A short plan is ready at once. For a longer one the page opens and waits.
      await Promise.race([job.done,new Promise(resolve=>setTimeout(resolve,700))])
      query.set('replan',job.id)
      return redirect(res,'/workload?'+query)
    }
    const outcome=await perform({update:(...given)=>operation.update(...given,req)},account,data,context=>(!operation.ownerOnly||context.role==='owner')&&stillSignedIn())
    if(outcome.refused)return res.writeHead(403).end()
    next(res,{path,view,account,context,role:fresh.role,data:outcome.data,error:outcome.error})
  }
}
