// Teams: members, managers, deputies and their history.
import { statements } from './statements.mjs'

export function teamsStore(db) {
  const {all,one,run}=statements(db)
  return {
    deputySeat:one('SELECT 1 FROM team_deputies WHERE team_id=? AND account_id=?'),
    membership:one(`
      SELECT m.team_id,m.role,t.name AS team_name FROM account_memberships m JOIN account_teams t ON t.id=m.team_id WHERE m.account_id=?
    `),
    managerOf:one("SELECT account_id FROM account_memberships WHERE team_id=? AND role='manager'"),
    active:one('SELECT id FROM account_teams WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives)'),
    logMembership:run('INSERT INTO account_membership_history(account_id,actor_id,from_team,to_team,from_role,to_role) VALUES (?,?,?,?,?,?)'),
    clearPermissions:run('DELETE FROM team_permissions WHERE team_id=?'),
    leave:run('DELETE FROM account_memberships WHERE account_id=?'),
    lastJoined:all(`SELECT account_id,to_team,max(created_at) AS at FROM account_membership_history
      WHERE to_team IS NOT from_team GROUP BY account_id`),
    makeEmployee:run("UPDATE account_memberships SET role='employee' WHERE account_id=?"),
    makeManager:run("UPDATE account_memberships SET role='manager' WHERE account_id=?"),
    addManager:run("INSERT INTO account_memberships VALUES (?,?,'manager')"),
    removeDeputy:run('DELETE FROM team_deputies WHERE team_id=?'),
    setDeputy:run('INSERT INTO team_deputies VALUES (?,?) ON CONFLICT(team_id) DO UPDATE SET account_id=excluded.account_id'),
    ledByOwner:all(`SELECT m.team_id AS led_team,a.id,a.first_name,a.last_name,'owner' AS role,d.photo IS NOT NULL AS has_photo
      FROM account_memberships m JOIN workspace_owner o ON o.account_id=m.account_id JOIN accounts a ON a.id=m.account_id
      LEFT JOIN account_profile_details d ON d.account_id=a.id`),
    all:all('SELECT id,name FROM account_teams WHERE id NOT IN (SELECT team_id FROM account_team_archives) ORDER BY name'),
    archived:all(`SELECT t.id,t.name,a.archived_at FROM account_team_archives a
      JOIN account_teams t ON t.id=a.team_id ORDER BY a.archived_at DESC,t.name`),
    historyOf:all(`SELECT h.from_role,h.to_role,h.created_at,previous.name AS from_name,destination.name AS to_name,
      actor.first_name,actor.last_name FROM account_membership_history h
      LEFT JOIN account_teams previous ON previous.id=h.from_team JOIN account_teams destination ON destination.id=h.to_team
      JOIN accounts actor ON actor.id=h.actor_id WHERE h.account_id=? ORDER BY h.id DESC`),
    create:one('INSERT INTO account_teams (name) VALUES (?) ON CONFLICT(name) DO NOTHING RETURNING id'),
    rename:run(`UPDATE account_teams SET name=? WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives)
      AND NOT EXISTS (SELECT 1 FROM account_teams WHERE name=? AND id<>?)`),
    hasOthers:one('SELECT 1 FROM account_memberships WHERE team_id=? AND account_id<>?'),
    archive:run(`INSERT INTO account_team_archives(team_id,actor_id) SELECT id,? FROM account_teams t
      WHERE id=? AND NOT EXISTS(SELECT 1 FROM account_memberships WHERE team_id=t.id)
      ON CONFLICT(team_id) DO NOTHING`),
    restore:run('DELETE FROM account_team_archives WHERE team_id=?'),
    move:run(`INSERT INTO account_memberships VALUES (?,?,?) ON CONFLICT(account_id)
      DO UPDATE SET team_id=excluded.team_id,role=excluded.role`),
    employees:all("SELECT account_id FROM account_memberships WHERE team_id=? AND role='employee'")
  }
}
