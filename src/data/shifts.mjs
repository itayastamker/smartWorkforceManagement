// Choices about shifts: people chosen by hand, refusals, approved exceptions and urgent absences.
import { statements } from './statements.mjs'

export function shiftsStore(db) {
  const {all,run}=statements(db)
  return {
    savedRows:all('SELECT team_id,task_id,title,starts,stops,missing,people FROM saved_shifts ORDER BY starts,task_id,stops'),
    approvalsOf:all(`SELECT p.*,trim(a.first_name||' '||a.last_name) AS by FROM exception_approvals p
      LEFT JOIN accounts a ON a.id=p.actor_id WHERE p.account_id=? ORDER BY p.id DESC`),
    pin:run(`INSERT INTO account_shift_overrides VALUES (?,?,?,?)
      ON CONFLICT(task_id,starts,stops) DO UPDATE SET people=excluded.people`),
    refuse:run('INSERT OR IGNORE INTO shift_refusals(account_id,task_id,starts,stops,actor_id) VALUES (?,?,?,?,?)'),
    unpinTask:run('DELETE FROM account_shift_overrides WHERE task_id=?'),
    pinned:all(`SELECT o.* FROM account_shift_overrides o JOIN account_tasks t ON t.id=o.task_id
      WHERE t.cancelled_at IS NULL AND (?='owner' OR t.team_id=?)`),
    withdrawRefusal:run('DELETE FROM shift_refusals WHERE account_id=? AND task_id=? AND starts=? AND stops=?'),
    unpin:run('DELETE FROM account_shift_overrides WHERE task_id=? AND starts=? AND stops=?'),
    withdrawApproval:run('DELETE FROM exception_approvals WHERE id=?'),
    approve:run('INSERT INTO exception_approvals(account_id,kind,starts,stops,length,actor_id) VALUES (?,?,?,?,?,?)'),
    urgentAbsences:all(`SELECT u.id,u.account_id,u.leaves_at,u.returns_at,u.created_at,a.first_name,a.last_name,t.name AS team_name,m.team_id
      FROM urgent_absences u JOIN accounts a ON a.id=u.account_id JOIN account_memberships m ON m.account_id=u.account_id JOIN account_teams t ON t.id=m.team_id
      WHERE u.cancelled_at IS NULL AND u.returns_at>? AND (?='owner' OR m.team_id=?) ORDER BY u.leaves_at,u.id`),
    addAbsence:run('INSERT INTO urgent_absences(account_id,leaves_at,returns_at,actor_id) VALUES (?,?,?,?)'),
    shortenAbsence:run('UPDATE urgent_absences SET returns_at=? WHERE id=?'),
    cancelAbsence:run('UPDATE urgent_absences SET cancelled_at=CURRENT_TIMESTAMP WHERE id=?'),
    refusals:all(`SELECT r.*,trim(a.first_name||' '||a.last_name) AS name FROM shift_refusals r JOIN accounts a ON a.id=r.account_id`)
  }
}
