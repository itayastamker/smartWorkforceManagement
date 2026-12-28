import { backup, DatabaseSync } from './sqlite.mjs'
import { mkdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

async function copyDatabase(source, destination, name) {
  const db = new DatabaseSync(join(source,name),{readOnly:true})
  try {
    await backup(db, join(destination,name))
  } finally {
    db.close()
  }
  const copy = new DatabaseSync(join(destination,name))
  try {
    if (name === 'directory.sqlite') {
      // A restored service must not resurrect revoked sessions, invitations or account links.
      copy.exec('PRAGMA secure_delete=ON; DELETE FROM sessions; DELETE FROM invitations;')
      if (copy.prepare("SELECT 1 FROM sqlite_master WHERE name='account_links'").get()) copy.exec('DELETE FROM account_links')
    }
    if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        copy.prepare('PRAGMA foreign_key_check').get()) throw Error('Invalid backup')
  } finally {
    copy.close()
  }
}

// Use during a maintenance window. Never overwrite a previous backup.
export async function backupPilot(source, destination) {
  const directory = new DatabaseSync(join(source,'directory.sqlite'),{readOnly:true})
  const locks = []
  function lock(name) {
    const db = new DatabaseSync(join(source,name))
    locks.push(db)
    db.exec('BEGIN IMMEDIATE')
  }
  try {
    lock('directory.sqlite')
    const names = directory.prepare('SELECT DISTINCT space FROM logins ORDER BY space').all().map(({space})=>{
      if (!/^[0-9a-f]{32}$/.test(space)) throw Error('Invalid workspace directory')
      return space+'.sqlite'
    })
    for (const name of names) {
      const existing = new DatabaseSync(join(source,name),{readOnly:true})
      existing.close()
      lock(name)
    }
    mkdirSync(destination,{mode:0o700})
    const partial = join(destination,'incomplete')
    mkdirSync(partial,{mode:0o700})
    for (const name of ['directory.sqlite',...names]) await copyDatabase(source,partial,name)
    renameSync(partial,join(destination,'verified'))
    return names.length
  } finally {
    directory.close()
    for (const db of locks.reverse()) db.close()
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (!process.env.ACCOUNT_PILOT_DIR || !process.argv[2]) throw Error('Set ACCOUNT_PILOT_DIR and supply a new backup directory')
  const count=await backupPilot(resolve(process.env.ACCOUNT_PILOT_DIR),resolve(process.argv[2]))
  console.log('Verified pilot workspaces:',count)
}
