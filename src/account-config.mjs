import { formats, levels } from './log.mjs'

// Every setting of the server. docs/CONFIGURATION.md explains each one, and a test compares the two.
export const settings=['ACCOUNT_DB','ACCOUNT_PORT','ACCOUNT_PILOT_DIR','ACCOUNT_PILOT_LIMIT','ACCOUNT_PILOT_REVIEW','ACCOUNT_PUBLIC_ORIGIN',
  'ACCOUNT_MAIL_KEY','ACCOUNT_MAIL_FROM','ACCOUNT_MAIL_ENDPOINT','ACCOUNT_ASSISTANT','ACCOUNT_DEMO','ACCOUNT_LOG_LEVEL','ACCOUNT_LOG_FORMAT']
// A misspelled name would otherwise be ignored in silence.
export const unknownSettings=env=>Object.keys(env).filter(name=>name.startsWith('ACCOUNT_')&&!settings.includes(name))

function choice(env,name,options,usual) {
  const value=env[name]||usual
  if(!options.includes(value))throw Error(`${name} must be one of: ${options.join(', ')}`)
  return value
}

export function accountConfig(env) {
  const hosting = Boolean(env.RAILWAY_ENVIRONMENT_ID)
  const publicUrl = env.ACCOUNT_PUBLIC_ORIGIN || (hosting && env.RAILWAY_PUBLIC_DOMAIN ? 'https://'+env.RAILWAY_PUBLIC_DOMAIN : '')
  const origin = publicUrl ? new URL(publicUrl) : null
  const pilotDir = env.ACCOUNT_PILOT_DIR
  if (hosting && (!env.RAILWAY_VOLUME_MOUNT_PATH || pilotDir !== env.RAILWAY_VOLUME_MOUNT_PATH))
    throw Error('Mount a persistent volume at ACCOUNT_PILOT_DIR')
  if ((origin || hosting) && (!pilotDir || origin?.protocol !== 'https:' || origin.origin !== publicUrl))
    throw Error('A dedicated pilot directory and exact HTTPS origin are required for hosting')
  if (pilotDir && env.ACCOUNT_DB) throw Error('Choose a pilot directory or a local account database')
  const demo = env.ACCOUNT_DEMO === '1'
  if (demo && (origin || hosting || pilotDir || !env.ACCOUNT_DB)) throw Error('The demo runs locally on a database of its own. Start it with: node demo.mjs')
  const port = Number(env.ACCOUNT_PORT || (origin && env.PORT) || 3014)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port')
  // A loopback-only review session can coexist with the original IPv4 workspace.
  const localHost = pilotDir && env.ACCOUNT_PILOT_REVIEW==='1' ? '::1' : '127.0.0.1'
  // GitHub Codespaces shows the demo at an address of its own, which only the person who opened it can reach.
  const forwarded = demo && env.CODESPACE_NAME && env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN
    ? `${env.CODESPACE_NAME}-${port}.${env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}` : null
  // The playground in the browser has no address that an assistant could connect to.
  const assistant = env.ACCOUNT_ASSISTANT !== '0'
  const pilotLimit = Number(env.ACCOUNT_PILOT_LIMIT || 50)
  // Lines for people on a computer of their own, and JSON where a hosting service collects them.
  const logging = {level:choice(env,'ACCOUNT_LOG_LEVEL',levels,demo?'warn':'info'),format:choice(env,'ACCOUNT_LOG_FORMAT',formats,origin?'json':'text')}
  return {demo, assistant, forwarded, origin, pilotDir, pilotLimit, logging, port, host:origin?'0.0.0.0':localHost}
}
