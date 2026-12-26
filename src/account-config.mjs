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
  const port = Number(env.ACCOUNT_PORT || (origin && env.PORT) || 3014)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port')
  // A loopback-only review session can coexist with the original IPv4 workspace.
  const localHost = pilotDir && env.ACCOUNT_PILOT_REVIEW==='1' ? '::1' : '127.0.0.1'
  return {origin, pilotDir, port, host:origin?'0.0.0.0':localHost}
}
