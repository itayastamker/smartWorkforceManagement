// Windows desktop review only. Use the regular account server and keep its data
// separate from the original workspace and from deployments.
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { join } from 'node:path'

const login = 'http://[::1]:3014/login'
const check = process.argv.includes('--check')
async function ready() {
  try {
    const res = await fetch(login, {redirect:'error', signal:AbortSignal.timeout(3000)})
    return res.ok && (await res.text()).includes('<form class="pilot-form" method="post" action="/login">')
  } catch { return false }
}

async function run() {
  if (!await ready()) {
    Object.assign(process.env, {
      ACCOUNT_DB:'', ACCOUNT_PUBLIC_ORIGIN:'', RAILWAY_ENVIRONMENT_ID:'',
      ACCOUNT_PILOT_DIR:join(process.env.LOCALAPPDATA,'SmartWorkforce','pilot-review'),
      ACCOUNT_PILOT_REVIEW:'1', ACCOUNT_PORT:'3014'
    })
    const {server} = await import('../src/account-server.mjs')
    if (!server.listening) await once(server,'listening')
    if (!await ready()) {
      server.close()
      throw Error('Cannot load the pilot sign-in page.')
    }
    if (check) server.close()
  }
  console.log('Pilot ready. Open on this PC: '+login)
  if (!check) {
    // The URL is a constant and is never taken from an HTTP response.
    const open = spawn('cmd.exe',['/d','/c','start','',login], {windowsHide:true,stdio:'ignore'})
    open.on('error',()=>console.error('Copy the address above into your browser.'))
  }
}

run().catch(error=>{
  console.error(error.code==='EADDRINUSE' ? 'Another application is using [::1]:3014.' : error.message)
  process.exitCode=1
})
