import http from 'node:http'
import { accountConfig, unknownSettings } from './account-config.mjs'
import { openAccountDatabase } from './account-db.mjs'
import { openStore } from './data/store.mjs'
import { readKey } from './assistant-keys.mjs'
import { attemptLimit } from './http/attempts.mjs'
import { mailLinks } from './http/mail-links.mjs'
import { sessionHashOf } from './http/sessions.mjs'
import { log } from './log.mjs'
import { openMailer } from './mailer.mjs'
import { openPilot } from './pilot.mjs'
import { requestLog, summaryMs } from './request-log.mjs'
import { workspaceSite } from './site.mjs'

const {demo, assistant:withAssistant, forwarded, origin, pilotDir, pilotLimit, logging, port, host}=accountConfig(process.env)
log.configure(logging)
for(const name of unknownSettings(process.env))log.warn('Unknown setting is ignored',{name})
const traffic=requestLog(log)
const pilot = pilotDir ? openPilot(pilotDir, pilotLimit) : null
const mailer = pilot ? openMailer(process.env) : null
if(origin&&!mailer)log.warn('Email is not configured. Addresses cannot be verified and people cannot recover passwords by themselves')

// Saving takes a while on a slow disk. When a whole team joins together, pages of other people open between one save and the next.
let saves=Promise.resolve()
const turnToSave=()=>saves=saves.then(()=>new Promise(resolve=>setImmediate(resolve)))

// A form is accepted only from a page of this site. The Codespaces proxy may pass on its public address or replace it with
// localhost, separately in Host and in Origin.
const fromForwarded=req=>Boolean(forwarded)&&['https://'+forwarded,`http://localhost:${port}`].includes(req.headers.origin)
const sameSite=req=>req.headers.origin===(origin?.origin||`http://${req.headers.host}`)||fromForwarded(req)

const localDatabase=pilot?null:openAccountDatabase()
const handlers=new WeakMap()
const shared={demo,origin,withAssistant,sameSite,pilot,mailer,...mailLinks({origin,pilot,mailer}),attempts:attemptLimit(pilot?120:20),turnToSave,
  planFor:db=>handlerFor(db).planJoined()}
const defaultHandler=workspaceSite(localDatabase,shared)
function handlerFor(db) {
  if(!handlers.has(db))handlers.set(db,workspaceSite(db,shared))
  return handlers.get(db)
}
const localAuthority=host==='::1'?'[::1]':'127.0.0.1'
// Hosts ask this before they send visitors. It answers only when the database does.
function healthy() {
  try{
    if(pilot)pilot.assertReadable()
    else openStore(localDatabase).people.any()
    return true
  }catch(error){
    log.failure('Health check failed',error)
    return false
  }
}
export const server=http.createServer(async(req,res)=>{
  const request=traffic.follow(req,res)
  try{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    // With no-referrer, browsers send Origin: null on form posts and the origin check rejects them.
    res.setHeader('Referrer-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    if(origin)res.setHeader('Strict-Transport-Security','max-age=31536000')
    if(req.method==='GET'&&req.url==='/healthz'){
      const well=healthy()
      return res.writeHead(well?200:503,{'Content-Type':'text/plain'}).end(well?'ok':'unavailable')
    }
    const listeningPort=server.address().port
    const hosts=origin?[origin.host]:[`${localAuthority}:${listeningPort}`]
    if(host==='127.0.0.1')hosts.push(`localhost:${listeningPort}`)
    if(forwarded)hosts.push(forwarded)
    if(!hosts.includes(req.headers.host))return res.writeHead(403).end()
    if(!req.url.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\'))return res.writeHead(400).end()
    const url=new URL(req.url,'http://localhost')
    if(url.pathname==='/mcp'){
      if(!withAssistant)return res.writeHead(404).end()
      // Apps on this computer send no Origin. A web page does, and none may use this address.
      if(req.headers.origin!==undefined)return res.writeHead(403).end()
      if(req.method!=='POST')return res.writeHead(405,{Allow:'POST'}).end()
      const key=readKey(req.headers.authorization),db=key&&(pilot?key.space&&pilot.space(key.space):!key.space&&localDatabase)
      if(!db)return res.writeHead(401,{'WWW-Authenticate':'Bearer'}).end()
      return await (pilot?handlerFor(db):defaultHandler).serveAssistant(req,res,key)
    }
    const hash=sessionHashOf(req)
    const session=pilot?.session(hash)
    const handler=session?handlerFor(session.db):defaultHandler
    await handler(req,res,url,hash,session)
  }catch(error){
    request.failed(error)
    if(!res.headersSent)res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8'})
    res.end('אירעה תקלה. נסו שוב.\nמספר התקלה: '+request.id)
  }
})
server.on('close',()=>{
  traffic.summarize()
  localDatabase?.close()
})
setInterval(traffic.summarize,summaryMs).unref()
// Browsers keep a connection for the next page. Closing it early can lose a form that is just being sent.
server.keepAliveTimeout=65000
server.listen(port,host,()=>{
  if(demo)return
  console.log(`Workforce accounts: ${origin?.origin||'http://'+localAuthority+':'+server.address().port}/login`)
  log.info('Server started',{port:server.address().port,node:process.versions.node,storage:pilot?'pilot':'local',level:logging.level})
  // A host stops the server this way. Requests that are being answered get a few seconds to end.
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{
    log.info('Server stopping',{signal})
    server.close(()=>{
      pilot?.close()
      process.exit(0)
    })
    server.closeIdleConnections()
    setTimeout(()=>server.closeAllConnections(),5000).unref()
  })
  process.on('uncaughtExceptionMonitor',error=>log.failure('Server crashed',error))
})
