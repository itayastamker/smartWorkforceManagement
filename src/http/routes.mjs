// One request of a visitor: who it is, whether it may go on, and which part answers it.
import { isCommander, hasEvents } from '../permissions.mjs'
import { lifetime, previewCookie, previewIdOf, redirect } from './sessions.mjs'

const joining=['/join','/forgot','/link'],signing=['/login','/register','/logout']
const uploads=['/account/profile','/account/photo']

// Reads what a form sent. Returns null when it is larger than "most".
async function readForm(req,contentType,multipart,most) {
  const chunks=[]
  let size=0
  for await(const chunk of req){size+=chunk.length;if(size>most)return null;chunks.push(chunk)}
  const body=Buffer.concat(chunks)
  return multipart?new Response(body,{headers:{'content-type':contentType}}).formData():new URLSearchParams(body.toString('utf8'))
}

export function workspaceRoutes({origin,withAssistant,sameSite,pilot,workspace,accounts,session:sessions,checks,forms,open,save,signIn,respond}) {
  // The person whose pages are shown. The main manager of a single workspace may look at the account of a made-up person.
  function visitor(req,sessionHash,session) {
    const signedIn=sessions.person(sessionHash,session)
    const canPreview=Boolean(!pilot&&signedIn&&workspace.context(signedIn.id).role==='owner')
    const switchable=canPreview?accounts.samples(signedIn.id):null
    const target=switchable?.find(person=>person.id===previewIdOf(req))
    const account=canPreview?{...(target||signedIn),preview:Boolean(target),switchable,ownerName:`${signedIn.first_name} ${signedIn.last_name}`}:signedIn
    if(account)account.site=`${origin?'https':'http'}://${req.headers.host}`
    if(account)account.assistant=withAssistant
    return {account,canPreview,switchable}
  }
  function preview(res,id,switchable) {
    if(id&&!switchable.some(person=>person.id===id))return res.writeHead(400).end()
    res.setHeader('Set-Cookie',id?previewCookie(id,lifetime):previewCookie('',0))
    redirect(res,'/people')
  }
  return async function handle(req,res,url,sessionHash,session) {
    if(workspace&&req.method==='POST')res.once('close',checks.refresh)
    const path=url.pathname,{account,canPreview,switchable}=visitor(req,sessionHash,session)
    if((path==='/assistant'||path.startsWith('/assistant/'))&&account&&(!withAssistant||!isCommander(workspace.context(account.id))))return req.method==='GET'?redirect(res,'/overview'):res.writeHead(403).end()
    if(req.method==='GET')return open(res,url,account)

    const operation=Object.hasOwn(forms,path)?forms[path]:null,previewing=path==='/people/preview'
    if(req.method!=='POST'||(!operation&&!previewing&&!(pilot&&joining.includes(path))&&!signing.includes(path)))return res.writeHead(404).end()
    if(!sameSite(req))return res.writeHead(403).end()
    if(pilot&&(previewing||path==='/account/profile'))return res.writeHead(403).end()
    if(path==='/logout')return sessions.end(res,sessionHash)
    const context=account&&workspace.context(account.id)
    if(previewing){
      if(!canPreview)return res.writeHead(403).end()
    }else if(operation){
      if(!account)return redirect(res,'/login')
      if(path.startsWith('/events')&&!hasEvents(context))return res.writeHead(403).end()
      if(operation.ownerOnly&&context.role!=='owner')return respond(res,403,'account','אין לך הרשאה לבצע את הפעולה.',account)
    }else if(path!=='/link'){
      if(account)return redirect(res,'/overview')
    }
    const contentType=req.headers['content-type']||''
    const multipart=uploads.includes(path)&&contentType.startsWith('multipart/form-data;')
    if(!multipart&&!contentType.startsWith('application/x-www-form-urlencoded'))return res.writeHead(415).end()
    // Someone may sign out, or be removed, while a long form is on its way.
    const stillSignedIn=()=>!(pilot&&account&&pilot.session(sessionHash)?.user.id!==account.id)
    try{
      // An activity can name every member of a team of 1,000, twice.
      const data=await readForm(req,contentType,multipart,multipart?280*1024:account?128*1024:8192)
      if(!data)return res.writeHead(413).end()
      if(!stillSignedIn())return redirect(res,'/login')
      if(previewing)return preview(res,data.get('accountId')||'',switchable)
      if(operation)return await save(req,res,{path,operation,account,context,data,stillSignedIn})
      return await signIn(req,res,{path,view:path.slice(1),data})
    }catch(error){
      if(multipart&&error instanceof TypeError)return res.writeHead(400).end()
      throw error
    }
  }
}
