// Starts the site with made-up data: node demo.mjs
// Plain syntax and no imports at the top, so an old Node.js version reaches the message below instead of an error.
const major = Number(process.versions.node.split('.')[0])

function fail(message) {
  console.error('\n' + message + '\n')
  process.exit(1)
}

async function freePort(net, first) {
  for (let port = first; port < first + 20; port++) {
    const free = await new Promise(resolve => {
      const probe = net.createServer()
      probe.once('error', () => resolve(false))
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)))
    })
    if (free) return port
  }
  throw Error(`Ports ${first} to ${first + 19} are all in use. Close one of the programs that use them and try again.`)
}

async function run() {
  const [fs, os, path, net, { openAccountDatabase }, { addDemoData }, { demoAccounts }] = await Promise.all([
    import('node:fs'), import('node:os'), import('node:path'), import('node:net'),
    import('./src/account-db.mjs'), import('./src/demo-data.mjs'), import('./src/demo-accounts.mjs')
  ])
  // A new database in a temporary folder every time. No other database is read or changed.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workforce-demo-'))
  const clean = () => { try { fs.rmSync(folder, { recursive: true, force: true }) } catch { /* Windows may still hold the file */ } }
  process.on('exit', clean)
  const file = path.join(folder, 'demo.sqlite')
  console.log('Preparing the demo data...')
  // Built in memory and written once, because many small writes are slow on some disks.
  const db = openAccountDatabase(':memory:')
  try {
    addDemoData(db)
    db.prepare('VACUUM INTO ?').run(file)
  } finally { db.close() }

  for (const name of ['ACCOUNT_PILOT_DIR', 'ACCOUNT_PILOT_REVIEW', 'ACCOUNT_PUBLIC_ORIGIN', 'RAILWAY_ENVIRONMENT_ID']) delete process.env[name]
  const port = process.env.DEMO_PORT || String(await freePort(net, 3020))
  Object.assign(process.env, { ACCOUNT_DEMO: '1', ACCOUNT_DB: file, ACCOUNT_PORT: port })
  const { server } = await import('./src/account-server.mjs')
  if (!server.listening) await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject))

  const stop = () => { server.close(() => process.exit(0)); server.closeAllConnections() }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  const { CODESPACE_NAME: space, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: domain } = process.env
  const listening = server.address().port
  const width = Math.max(...demoAccounts.map(account => account.email.length))
  // "localhost" keeps the demo's sign-in apart from a regular site at 127.0.0.1 in the same browser.
  console.log(`
The demo is ready. Open this address in a browser:

  ${space && domain ? `https://${space}-${listening}.${domain}` : `http://localhost:${listening}`}/login

Sign in with one of the buttons on the page, or type:

${demoAccounts.map(account => `  ${account.english.padEnd(14)}${account.email.padEnd(width + 2)}${account.password}`).join('\n')}

The names and the data are made up. Changes are deleted when the demo stops.
Press Ctrl+C to stop.
`)
}

if (major < 24) fail(`This project needs Node.js 24 or newer, and this is version ${process.versions.node}.
Download the current version from https://nodejs.org, open a new terminal and run "node demo.mjs" again.
To try the site without installing anything, use the Codespaces button in README.md.`)
else run().catch(error => fail(error.message))
