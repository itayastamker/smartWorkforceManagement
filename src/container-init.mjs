import { chownSync, mkdirSync, lstatSync } from 'node:fs'

// Only used by the container. Prepare its dedicated mount before dropping privileges.
if (process.env.ACCOUNT_PILOT_DIR !== '/data' || process.env.ACCOUNT_DB)
  throw Error('The pilot container requires a dedicated /data mount')
if (process.getuid() === 0) {
  mkdirSync('/data',{recursive:true,mode:0o700})
  if (!lstatSync('/data').isDirectory()) throw Error('Invalid volume')
  process.initgroups('node','node')
  process.setgid('node')
  const gid=process.getgid()
  // The official Node image provides the node account with UID 1000.
  chownSync('/data',1000,gid)
  process.setuid('node')
  if (process.getuid() !== 1000) throw Error('Unexpected container user')
}
process.umask(0o077)
