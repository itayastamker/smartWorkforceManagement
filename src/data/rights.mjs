// What each person was given the right to do.
import { statements } from './statements.mjs'

export function rightsStore(db) {
  const {one,run}=statements(db)
  return {
    chosen:one('SELECT rights FROM team_permissions WHERE account_id=? AND team_id=?'),
    managerOf:one("SELECT account_id FROM account_memberships WHERE team_id=? AND role='manager'"),
    deputyOf:one('SELECT account_id FROM team_deputies WHERE team_id=?'),
    save:run('INSERT INTO team_permissions VALUES (?,?,?) ON CONFLICT(account_id) DO UPDATE SET team_id=excluded.team_id,rights=excluded.rights'),
    isOwner:one('SELECT 1 FROM workspace_owner WHERE account_id=?'),
    teamOf:one('SELECT team_id FROM account_memberships WHERE account_id=?')
  }
}
