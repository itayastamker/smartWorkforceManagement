// The keys of AI assistants, and the changes that they prepared and a person has to approve.
import { statements } from './statements.mjs'

export function assistantStore(db) {
  const {one,all,run}=statements(db)
  return {
    keys:all('SELECT id,label,may_prepare,expires_at,created_at,last_used_at FROM assistant_keys WHERE account_id=? AND expires_at>? ORDER BY id DESC'),
    forgetOldKeys:run('DELETE FROM assistant_keys WHERE expires_at<=?'),
    addKey:run('INSERT INTO assistant_keys(account_id,token_hash,label,may_prepare,expires_at) VALUES (?,?,?,?,?)'),
    removeKey:run('DELETE FROM assistant_keys WHERE id=? AND account_id=?'),
    useKey:one('UPDATE assistant_keys SET last_used_at=CURRENT_TIMESTAMP WHERE token_hash=? AND expires_at>? RETURNING id,account_id,may_prepare'),
    change:one('SELECT * FROM assistant_changes WHERE id=? AND account_id=?'),
    changes:all('SELECT * FROM assistant_changes WHERE account_id=? ORDER BY id DESC LIMIT 40'),
    waiting:one("SELECT count(*) AS count FROM assistant_changes WHERE account_id=? AND state='pending' AND expires_at>?"),
    addChange:one('INSERT INTO assistant_changes(account_id,action,fields,title,effect,digest,expires_at) VALUES (?,?,?,?,?,?,?) RETURNING id'),
    updateChange:run("UPDATE assistant_changes SET fields=?,effect=?,digest=? WHERE id=? AND state='pending'"),
    settle:run("UPDATE assistant_changes SET state=?,decided_at=CURRENT_TIMESTAMP WHERE id=? AND account_id=? AND state='pending'")
  }
}
