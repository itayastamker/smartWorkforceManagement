// The saved schedule, what it was planned from, and who changed it.
import { statements } from './statements.mjs'

export function plansStore(db) {
  const {all,one,run}=statements(db)
  return {
    dropInputs:run('DELETE FROM team_plan_inputs'),
    logChange:run('INSERT INTO shift_changes(actor_id,action,team_id,task_id,starts,stops,before,after) VALUES (?,?,?,?,?,?,?,?)'),
    unreadNotice:one('SELECT * FROM shift_notices WHERE account_id=? AND read_at IS NULL'),
    tell:run(`INSERT INTO shift_notices(account_id,message,added,removed,event_date) VALUES (?,?,?,?,?)
      ON CONFLICT(account_id) WHERE read_at IS NULL DO UPDATE SET message=excluded.message,added=excluded.added,
      removed=excluded.removed,event_date=excluded.event_date,created_at=CURRENT_TIMESTAMP`),
    ofTeam:all('SELECT * FROM saved_shifts WHERE team_id=? ORDER BY starts,task_id'),
    inputs:all('SELECT * FROM team_plan_inputs'),
    after:all('SELECT * FROM saved_shifts WHERE starts>?'),
    saveInput:run('INSERT INTO team_plan_inputs VALUES (?,?)'),
    until:all('SELECT * FROM saved_shifts WHERE starts<=?'),
    lastMoves:all('SELECT account_id,max(created_at) AS at FROM account_membership_history GROUP BY account_id'),
    slotsAfter:all('SELECT task_id,date,starts,stops FROM saved_shifts WHERE starts>? ORDER BY starts'),
    openByTeam:all(`SELECT s.team_id,t.name AS team_name,sum(s.missing) AS missing FROM saved_shifts s
      JOIN account_teams t ON t.id=s.team_id WHERE s.starts>? AND s.missing>0 GROUP BY s.team_id ORDER BY s.team_id`),
    openIn:all('SELECT * FROM saved_shifts WHERE starts>? AND missing>0 AND team_id=? ORDER BY starts,task_id'),
    openPlaces:one('SELECT sum(missing) AS places FROM saved_shifts WHERE starts>? AND team_id=? AND date<=?'),
    around:all('SELECT * FROM saved_shifts WHERE starts<? AND stops>?'),
    ofTeamAfter:all('SELECT * FROM saved_shifts WHERE team_id=? AND starts>? ORDER BY starts,task_id,stops'),
    dropOldTrials:run('DELETE FROM leave_plans WHERE request_id IN (SELECT id FROM account_requests WHERE end_date<?)'),
    saveTrial:run('INSERT OR REPLACE INTO leave_plans VALUES (?,?,?,?,?)'),
    trial:one('SELECT * FROM leave_plans WHERE request_id=?'),
    ofTeamUntil:all('SELECT * FROM saved_shifts WHERE starts<=? AND team_id=?'),
    lastChange:one('SELECT COALESCE(max(id),0) AS id FROM shift_changes'),
    dropTrial:run('DELETE FROM leave_plans WHERE request_id=?'),
    changesSince:one('SELECT count(*) AS n FROM shift_changes WHERE id>?'),
    between:all('SELECT * FROM saved_shifts WHERE stops>? AND starts<?'),
    dropAfter:run('DELETE FROM saved_shifts WHERE starts>?'),
    add:run('INSERT INTO saved_shifts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'),
    afterInOrder:all('SELECT * FROM saved_shifts WHERE starts>? ORDER BY starts,task_id'),
    accounts:all(`SELECT a.id,a.first_name,a.last_name,m.role FROM accounts a
      LEFT JOIN account_memberships m ON m.account_id=a.id`),
    shown:all(`SELECT s.*,t.name AS team_name,w.task_id IS NOT NULL AS standby,z.task_id IS NOT NULL AS sleep FROM saved_shifts s JOIN account_teams t ON t.id=s.team_id
      LEFT JOIN account_task_standby w ON w.task_id=s.task_id
      LEFT JOIN account_task_sleep z ON z.task_id=s.task_id AND w.task_id IS NOT NULL
      WHERE s.date>=? AND s.date<=? AND (? IS NULL OR s.team_id=?) AND CASE WHEN ? IS NULL
        THEN (?='owner' OR s.team_id=?) AND s.team_id NOT IN (SELECT team_id FROM account_team_archives)
        ELSE EXISTS(SELECT 1 FROM json_each(s.people) j WHERE j.value=?) END
      ORDER BY s.starts,s.all_present DESC,s.task_id`),
    peopleAt:all('SELECT people FROM saved_shifts WHERE starts<? AND stops>? AND NOT (task_id=? AND starts=? AND stops=?)'),
    correct:run('UPDATE saved_shifts SET people=?,missing=?,manual=1 WHERE task_id=? AND starts=? AND stops=?'),
    unpin:run('DELETE FROM account_shift_overrides WHERE task_id=? AND starts=? AND stops=?'),
    dropInput:run('DELETE FROM team_plan_inputs WHERE team_id=?'),
    names:all("SELECT id,trim(first_name||' '||last_name) AS name FROM accounts"),
    changesOfShift:all('SELECT * FROM shift_changes WHERE task_id=? AND starts=? AND stops=? ORDER BY id DESC LIMIT 20'),
    fullNames:all('SELECT id,first_name,last_name FROM accounts'),
    changesBetween:all('SELECT * FROM shift_changes WHERE starts>=? AND starts<=? ORDER BY id'),
    any:one('SELECT 1 FROM saved_shifts LIMIT 1'),
    knowsInputs:one("SELECT 1 FROM team_plan_inputs WHERE digest LIKE '%:%' LIMIT 1")
  }
}
