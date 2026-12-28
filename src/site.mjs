// Puts the parts of one workspace together: rules, pages, forms and sessions. Each part gets only what it uses.
import { assistantChanges } from './assistant-changes.mjs'
import { assistantKeys } from './assistant-keys.mjs'
import { assistantTools } from './assistant-tools.mjs'
import { accountWorkspace } from './account-workspace.mjs'
import { changeRunner } from './change-runner.mjs'
import { accountStore } from './data/accounts.mjs'
import { openStore } from './data/store.mjs'
import { assistantEndpoint } from './http/assistant-endpoint.mjs'
import { workspaceForms } from './http/forms.mjs'
import { readingRoutes } from './http/reading.mjs'
import { workspaceRoutes } from './http/routes.mjs'
import { savingRoutes } from './http/saving.mjs'
import { sessions } from './http/sessions.mjs'
import { signInRoutes } from './http/sign-in.mjs'
import { askCopy, attemptOnCopy, leaveChecks } from './leave-check.mjs'
import { pages } from './pages/index.mjs'

// What an AI assistant tries out runs on a copy of the database. One attempt at a time for each account.
function copyRunner(db) {
  const tries=new Map()
  return given=>{
    if(!db.location())throw Error('The assistant needs a database file')
    const turn=(tries.get(given.actor)||Promise.resolve()).then(()=>attemptOnCopy(db.location(),given,Date.now()))
    tries.set(given.actor,turn.then(()=>{},()=>{}))
    return turn
  }
}

// "shared" is the same for every workspace of this server: its settings, limits and mail. Anonymous pilot pages have no database.
export function workspaceSite(db,shared) {
  const {demo,origin,pilot,mailer,attempts}=shared
  const workspace=db&&accountWorkspace(db),store=db&&openStore(db),accounts=db&&!pilot?accountStore(db):null
  workspace?.importShifts()
  // Whoever opens a request finds the answer ready: it is worked out after every change, and once a minute for what time changes.
  const checks=workspace&&leaveChecks(db,workspace)
  if(workspace){
    checks.refresh()
    setInterval(checks.refresh,60000).unref()
  }
  const changes=workspace&&assistantChanges(store,workspace,copyRunner(db)),assistantKey=workspace&&assistantKeys(store)
  const assistant=workspace&&assistantTools({workspace,changes,ask:(name,args)=>askCopy(db.location(),name,args,Date.now())})
  const runner=changeRunner({location:()=>db.location(),store,workspace,checks,changes})
  const {render,actionAlerts,findPeople}=pages({workspace,pilot,mailer,demo,changes,assistantKey,replans:runner.replans})
  const session=sessions({origin,pilot,accounts}),startSession=session.start

  function respond(res,status,view,error,account,params) {
    // Read the whole page from a single SQLite snapshot, after any writes have committed.
    const read=()=>render(view,error,account,params),html=account?store.snapshot(read):read()
    res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'}).end(html)
  }
  const handle=workspaceRoutes({...shared,workspace,accounts,session,checks,respond,
    forms:workspaceForms({...shared,workspace,planner:runner.planner,rateLimited:attempts.rateLimited}).workspacePosts,
    open:readingRoutes({pilot,workspace,replans:runner.replans,respond,actionAlerts,findPeople}),
    save:savingRoutes({...runner,pilot,workspace,checks,changes,assistantKey,respond,startSession}),
    signIn:signInRoutes({...shared,accounts,respond,startSession})})
  // The site may have stopped before the last people who joined got shifts.
  if(pilot&&workspace)runner.planJoined()
  return Object.assign(handle,{planJoined:runner.planJoined,...assistantEndpoint({origin,assistantKey,assistant})})
}
