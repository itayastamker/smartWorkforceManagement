// Opening a page, and the small answers that a page asks for by itself.
import { assistantPackage } from '../assistant-package.mjs'
import { rankStaff } from '../event-ranking.mjs'
import { hasEvents } from '../permissions.mjs'
import { serveAsset } from './assets.mjs'
import { redirect } from './sessions.mjs'

const views=['/overview','/account','/people','/profile','/requests','/calendar','/notifications','/tasks','/events','/workload','/assistant']

export function readingRoutes({pilot,workspace,replans,respond,actionAlerts,findPeople}) {
  return function open(res,url,account) {
    const path=url.pathname
    if(path==='/assistant/workforce.mcpb'){
      if(!account)return redirect(res,'/login')
      return res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="workforce.mcpb"'}).end(assistantPackage(account.site))
    }
    if(path==='/activity-alerts'){
      if(!account)return res.writeHead(401).end()
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Unread':workspace.unread(account.id)}).end(actionAlerts(account,workspace.context(account.id)))
    }
    if(path==='/people/find'){
      const rows=account&&findPeople(account,workspace.context(account.id),url.searchParams)
      return res.writeHead(rows?200:400,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(rows||[]))
    }
    if(path==='/events/ranking'){
      const ranked=account&&rankStaff(workspace,account.id,url.searchParams)
      const context=ranked&&workspace.context(account.id)
      const names=ranked&&new Map(workspace.roster(context.role==='employee'?{...context,role:'manager'}:context).map(p=>[p.id,`${p.first_name} ${p.last_name}${p.deputy?' · סגן':''}`]))
      const rows=ranked&&ranked.map(row=>({...row,name:names.get(row.id)}))
      return res.writeHead(rows?200:400,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(rows))
    }
    if(serveAsset(path,res))return
    if(path==='/profile/photo'){
      const id=url.searchParams.get('id')||''
      const photo=account&&workspace.visibleProfile(account.id,id,workspace.context(account.id))&&workspace.profilePhoto(id)
      return photo?res.writeHead(200,{'Content-Type':photo.photo_type}).end(photo.photo):res.writeHead(404).end()
    }
    if(path==='/workload/replanning'){
      const job=account&&[...replans.values()].find(job=>job.id===url.searchParams.get('id'))
      return res.writeHead(account?200:400,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({running:Boolean(job?.running)}))
    }
    if(pilot&&path==='/invite'){
      if(!account)return redirect(res,'/login')
      return workspace.context(account.id).role==='owner'?respond(res,200,'invite','',account):redirect(res,'/people')
    }
    if(path==='/')return redirect(res,account?'/overview':'/login')
    if(views.includes(path)){
      if(!account)return redirect(res,'/login')
      if(path==='/events'&&!hasEvents(workspace.context(account.id)))return redirect(res,'/calendar?scope=personal')
      if(path==='/profile'&&!workspace.visibleProfile(account.id,url.searchParams.get('id')||'',workspace.context(account.id)))return respond(res,404,'profile','הפרופיל אינו זמין.',account)
      if(path==='/requests')workspace.readRequests(account.id,workspace.context(account.id))
      respond(res,200,path.slice(1),'',account,url.searchParams)
      // This visit still marks the new rows. The count starts again from the next notice.
      if(path==='/notifications')workspace.readNotifications(account.id)
      return
    }
    if(pilot&&path==='/link'){
      const token=url.searchParams.get('token')||'',link=pilot.findLink(token)
      return respond(res,link?200:400,'link','',null,link&&{...link,token})
    }
    if(path==='/login'||path==='/register'||pilot&&['/join','/forgot'].includes(path))return account?redirect(res,'/overview'):respond(res,200,path.slice(1))
    res.writeHead(404).end()
  }
}
