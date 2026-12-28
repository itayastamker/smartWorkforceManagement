// People: accounts, main managers, profiles and removals.
import { statements } from './statements.mjs'

export function peopleStore(db) {
  const {all,one,run}=statements(db)
  return {
    ownerSeat:one('SELECT 1 FROM workspace_owner WHERE account_id=?'),
    ownerIds:all('SELECT account_id FROM workspace_owner ORDER BY position'),
    removal:one('SELECT 1 FROM account_removals WHERE account_id=? AND restored_at IS NULL'),
    named:one("SELECT id,trim(first_name||' '||last_name) AS name FROM accounts WHERE id=?"),
    logOwner:run('INSERT INTO owner_changes(account_id,actor_id,action) VALUES (?,?,?)'),
    removeOwner:run('DELETE FROM workspace_owner WHERE account_id=?'),
    mayManage:one('SELECT 1 FROM accounts WHERE id=? AND id NOT IN (SELECT account_id FROM workspace_owner)'),
    roster:all(`
      SELECT a.id,a.first_name,a.last_name,m.team_id,m.role,EXISTS(SELECT 1 FROM team_deputies dep WHERE dep.account_id=a.id) AS deputy,t.name AS team_name,d.photo IS NOT NULL AS has_photo FROM accounts a
      LEFT JOIN account_memberships m ON m.account_id=a.id LEFT JOIN account_teams t ON t.id=m.team_id
      LEFT JOIN account_profile_details d ON d.account_id=a.id
      WHERE a.id NOT IN (SELECT account_id FROM workspace_owner)
        AND a.id NOT IN (SELECT account_id FROM account_removals WHERE restored_at IS NULL) AND (?='owner' OR m.team_id=?)
      ORDER BY t.name,CASE m.role WHEN 'manager' THEN 0 ELSE 1 END,a.first_name,a.last_name
    `),
    profile:one(`
      SELECT a.id,a.first_name,a.last_name,m.team_id,t.name AS team_name,
        CASE WHEN o.account_id IS NOT NULL THEN 'owner' ELSE COALESCE(m.role,'employee') END AS role,
        EXISTS(SELECT 1 FROM team_deputies dep WHERE dep.team_id=m.team_id AND dep.account_id=a.id) AS deputy,
        (SELECT removed_at FROM account_removals x WHERE x.account_id=a.id AND x.restored_at IS NULL) AS removed_at,
        manager.id AS manager_id,manager.first_name AS manager_first_name,manager.last_name AS manager_last_name,
        d.photo IS NOT NULL AS has_photo
      FROM accounts a LEFT JOIN account_memberships m ON m.account_id=a.id
      LEFT JOIN workspace_owner o ON o.account_id=a.id LEFT JOIN account_teams t ON t.id=m.team_id
      LEFT JOIN account_memberships lead ON lead.team_id=m.team_id AND lead.role='manager'
      LEFT JOIN accounts manager ON manager.id=lead.account_id
      LEFT JOIN account_profile_details d ON d.account_id=a.id
      WHERE a.id=? AND (a.id=? OR ?='owner' OR m.team_id=?)
    `),
    owners:all(`SELECT a.id,a.first_name,a.last_name,'owner' AS role,d.photo IS NOT NULL AS has_photo
      FROM workspace_owner o JOIN accounts a ON a.id=o.account_id
      LEFT JOIN account_profile_details d ON d.account_id=a.id ORDER BY o.position`),
    ownerChanges:all(`SELECT c.action,c.created_at,trim(a.first_name||' '||a.last_name) AS name,
      trim(b.first_name||' '||b.last_name) AS actor FROM owner_changes c JOIN accounts a ON a.id=c.account_id
      JOIN accounts b ON b.id=c.actor_id ORDER BY c.id DESC LIMIT 10`),
    removed:all(`SELECT a.id,a.first_name,a.last_name,x.removed_at FROM account_removals x
      JOIN accounts a ON a.id=x.account_id WHERE x.restored_at IS NULL ORDER BY x.id DESC`),
    remove:run('INSERT INTO account_removals(account_id,actor_id) VALUES (?,?)'),
    endSessions:run('DELETE FROM account_sessions WHERE account_id=?'),
    endKeys:run('DELETE FROM assistant_keys WHERE account_id=?'),
    restore:run('UPDATE account_removals SET restored_by=?,restored_at=CURRENT_TIMESTAMP WHERE account_id=? AND restored_at IS NULL'),
    addOwner:run('INSERT INTO workspace_owner(account_id) VALUES (?)'),
    rename:run('UPDATE accounts SET first_name=?,last_name=? WHERE id=?'),
    details:one('SELECT identity_number,personal_number,photo IS NOT NULL AS has_photo FROM account_profile_details WHERE account_id=?'),
    registration:one(`SELECT a.email,d.identity_number,d.personal_number FROM accounts a
      LEFT JOIN account_profile_details d ON d.account_id=a.id WHERE a.id=?`),
    photo:one('SELECT photo_type,photo FROM account_profile_details WHERE account_id=? AND photo IS NOT NULL'),
    savePhoto:run(`INSERT INTO account_profile_details(account_id,identity_number,personal_number,photo_type,photo) VALUES (?,'','',?,?)
      ON CONFLICT(account_id) DO UPDATE SET photo_type=excluded.photo_type,photo=excluded.photo`),
    saveNumbers:run(`INSERT INTO account_profile_details(account_id,identity_number,personal_number)
      VALUES (?,COALESCE(?,''),COALESCE(?,'')) ON CONFLICT(account_id) DO UPDATE SET
      identity_number=COALESCE(?,account_profile_details.identity_number),personal_number=COALESCE(?,account_profile_details.personal_number)`),
    replacePhoto:run('UPDATE account_profile_details SET photo_type=?,photo=? WHERE account_id=?'),
    exists:one('SELECT 1 FROM accounts WHERE id=?'),
    any:one('SELECT 1 FROM accounts LIMIT 1'),
    fullName:one('SELECT first_name,last_name FROM accounts WHERE id=?')
  }
}
