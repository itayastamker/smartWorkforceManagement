import { openAccountDatabase } from './account-db.mjs'

const id = process.argv[2]?.trim().toUpperCase()
if (!/^W-[A-F0-9]{16}$/.test(id || '')) {
  console.error('Usage: node src/bootstrap-owner.mjs W-<account ID>')
  process.exitCode = 1
} else {
  const db = openAccountDatabase()
  try {
    const inserted = db.prepare(`
      INSERT INTO workspace_owner(account_id)
      SELECT id FROM accounts WHERE id=? AND id NOT IN (SELECT account_id FROM account_memberships)
        AND id NOT IN (SELECT account_id FROM account_removals WHERE restored_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM workspace_owner)
    `).run(id)
    const owner = db.prepare('SELECT account_id FROM workspace_owner ORDER BY account_id=? DESC').get(id)
    if (inserted.changes || owner?.account_id === id) console.log('Workspace owner configured.')
    else {
      console.error(owner ? 'A workspace owner already exists.' : 'Choose an existing account without a team assignment.')
      process.exitCode = 1
    }
  } finally {
    db.close()
  }
}
