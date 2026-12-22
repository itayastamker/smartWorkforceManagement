import { openAccountDatabase } from './account-db.mjs'

const id = process.argv[2]?.trim().toUpperCase()
if (!/^W-[A-F0-9]{16}$/.test(id || '')) {
  console.error('Usage: node src/bootstrap-owner.mjs W-<account ID>')
  process.exitCode = 1
} else {
  const db = openAccountDatabase()
  try {
    const inserted = db.prepare(`
      INSERT INTO workspace_owner(singleton,account_id)
      SELECT 1,id FROM accounts WHERE id=? AND id NOT IN (SELECT account_id FROM account_memberships)
      ON CONFLICT(singleton) DO NOTHING
    `).run(id)
    const owner = db.prepare('SELECT account_id FROM workspace_owner WHERE singleton=1').get()
    if (inserted.changes || owner?.account_id === id) console.log('Workspace owner configured.')
    else {
      console.error(owner ? 'A workspace owner already exists.' : 'Choose an existing account without a team assignment.')
      process.exitCode = 1
    }
  } finally {
    db.close()
  }
}
