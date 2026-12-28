// Tasks, and everything that says how each one is staffed.
import { statements } from './statements.mjs'

export function tasksStore(db) {
  const {all,one,run}=statements(db)
  return {
    addMissingCeilings:run(`INSERT INTO account_task_ceilings SELECT s.task_id,? FROM account_task_staffing s
      WHERE s.task_id NOT IN (SELECT task_id FROM account_task_ceilings) AND s.task_id NOT IN (SELECT task_id FROM account_task_coverage)
        AND s.task_id NOT IN (SELECT task_id FROM account_task_full_attendance)`),
    visibleTo:all(`SELECT q.*,t.name AS team_name,i.start_at,i.end_at,s.headcount,c.max_shift_minutes,l.minutes AS ceiling_minutes,w.task_id IS NOT NULL AS standby,z.task_id IS NOT NULL AS sleep,b.id AS follows_task_id,b.title AS follows_title,f.task_id IS NOT NULL AS all_present,x.longest_minutes AS stretch_minutes,x.off_minutes FROM account_tasks q JOIN account_teams t ON t.id=q.team_id
      LEFT JOIN account_task_intervals i ON i.task_id=q.id
      LEFT JOIN account_task_staffing s ON s.task_id=q.id
      LEFT JOIN account_task_coverage c ON c.task_id=q.id
      LEFT JOIN account_task_ceilings l ON l.task_id=q.id
      LEFT JOIN account_task_standby w ON w.task_id=q.id
      LEFT JOIN account_task_sleep z ON z.task_id=q.id AND w.task_id IS NOT NULL
      LEFT JOIN account_tasks b ON b.id=w.follows_task_id AND b.cancelled_at IS NULL AND b.team_id=q.team_id
        AND b.id NOT IN (SELECT task_id FROM account_task_full_attendance)
      LEFT JOIN account_task_full_attendance f ON f.task_id=q.id
      LEFT JOIN account_task_stretch x ON x.task_id=q.id
      WHERE q.cancelled_at IS NULL AND q.team_id NOT IN (SELECT team_id FROM account_team_archives)
        AND q.start_date<=? AND q.end_date>=? AND (i.end_at IS NULL OR i.end_at>?) AND (?='owner' OR q.team_id=?)
      ORDER BY q.start_date,COALESCE(substr(i.start_at,12),q.start_time),q.id`),
    create:one(`INSERT INTO account_tasks(team_id,title,start_date,end_date,start_time,end_time,created_by)
      SELECT id,?,?,?,?,?,? FROM account_teams WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives)
      RETURNING id`),
    update:one(`UPDATE account_tasks SET team_id=?,title=?,start_date=?,end_date=?,start_time=?,end_time=?
      WHERE id=? AND cancelled_at IS NULL AND (?='owner' OR team_id=?)
      AND team_id NOT IN (SELECT team_id FROM account_team_archives)
      AND EXISTS(SELECT 1 FROM account_teams WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives))
      RETURNING id`),
    saveInterval:run(`INSERT INTO account_task_intervals VALUES (?,?,?)
      ON CONFLICT(task_id) DO UPDATE SET start_at=excluded.start_at,end_at=excluded.end_at`),
    clearInterval:run('DELETE FROM account_task_intervals WHERE task_id=?'),
    saveHeadcount:run(`INSERT INTO account_task_staffing VALUES (?,?)
      ON CONFLICT(task_id) DO UPDATE SET headcount=excluded.headcount`),
    saveShiftLength:run(`INSERT INTO account_task_coverage(task_id,max_shift_minutes) VALUES (?,?)
      ON CONFLICT(task_id) DO UPDATE SET max_shift_minutes=excluded.max_shift_minutes`),
    clearShiftLength:run('DELETE FROM account_task_coverage WHERE task_id=?'),
    saveCeiling:run(`INSERT INTO account_task_ceilings VALUES (?,?)
      ON CONFLICT(task_id) DO UPDATE SET minutes=excluded.minutes`),
    clearCeiling:run('DELETE FROM account_task_ceilings WHERE task_id=?'),
    saveStandby:run(`INSERT INTO account_task_standby VALUES (?,?)
      ON CONFLICT(task_id) DO UPDATE SET follows_task_id=excluded.follows_task_id`),
    clearStandby:run('DELETE FROM account_task_standby WHERE task_id=?'),
    allowSleep:run('INSERT OR IGNORE INTO account_task_sleep VALUES (?)'),
    forbidSleep:run('DELETE FROM account_task_sleep WHERE task_id=?'),
    saveStretch:run(`INSERT INTO account_task_stretch VALUES (?,?,?)
      ON CONFLICT(task_id) DO UPDATE SET longest_minutes=excluded.longest_minutes,off_minutes=excluded.off_minutes`),
    requireEveryone:run('INSERT OR IGNORE INTO account_task_full_attendance VALUES (?)'),
    releaseEveryone:run('DELETE FROM account_task_full_attendance WHERE task_id=?'),
    detachFollowers:run('UPDATE account_task_standby SET follows_task_id=NULL WHERE follows_task_id=?'),
    changeHeadcount:run(`INSERT INTO account_task_staffing(task_id,headcount)
      SELECT id,? FROM account_tasks WHERE id=? AND cancelled_at IS NULL
        AND (?='owner' OR team_id=?) AND team_id NOT IN (SELECT team_id FROM account_team_archives)
        AND julianday(end_date)-julianday(start_date)<=365
      ON CONFLICT(task_id) DO UPDATE SET headcount=excluded.headcount`),
    cancel:run(`UPDATE account_tasks SET cancelled_at=CURRENT_TIMESTAMP
      WHERE id=? AND cancelled_at IS NULL AND (?='owner' OR team_id=?)`)
  }
}
