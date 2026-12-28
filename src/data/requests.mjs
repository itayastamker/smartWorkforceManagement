// Leave requests, their times, history and decisions.
import { statements } from './statements.mjs'

// The times of request r, whose own row of times is x. Requests without one cover whole days.
const leavesAt="COALESCE(x.leaves_at,r.start_date||'T00:00')",returnsAt="COALESCE(x.returns_at,r.end_date||'T24:00')"

export function requestsStore(db) {
  const {all,one,run}=statements(db)
  return {
    visibleTo:all(`
      SELECT r.*,c.request_id IS NOT NULL AS cancelled,(SELECT reason FROM account_request_rejections n WHERE n.request_id=r.id) AS rejection,${leavesAt} AS leaves_at,${returnsAt} AS returns_at,a.first_name,a.last_name,t.name AS team_name FROM account_requests r
        LEFT JOIN account_request_times x ON x.request_id=r.id
        JOIN accounts a ON a.id=r.account_id JOIN account_teams t ON t.id=r.team_id
        LEFT JOIN account_memberships current ON current.account_id=r.account_id
        LEFT JOIN account_request_cancellations c ON c.request_id=r.id
      WHERE r.account_id=? OR (?='manager' AND r.team_id=? AND current.team_id=r.team_id) OR (?='deputy' AND r.status='review' AND c.request_id IS NULL AND r.team_id=? AND current.team_id=r.team_id AND current.role='employee')
        -- The main manager sees what a team manager passed on, not what was settled or still waits in a team.
        OR (?='owner' AND (r.status IN ('final','rejected') OR (SELECT h.action FROM account_request_history h
          WHERE h.request_id=r.id AND h.action IN ('final','reassigned') ORDER BY h.id DESC LIMIT 1)='final'))
      ORDER BY r.id DESC
    `),
    log:run('INSERT INTO account_request_history(request_id,actor_id,action) VALUES (?,?,?)'),
    saveTimes:run(`INSERT INTO account_request_times VALUES (?,?,?,?,?)
      ON CONFLICT(request_id) DO UPDATE SET leaves_at=excluded.leaves_at,returns_at=excluded.returns_at`),
    closeOpen:all(`INSERT INTO account_request_cancellations(request_id) SELECT id FROM account_requests
      WHERE account_id=? AND status IN ('review','final') ON CONFLICT DO NOTHING RETURNING request_id`),
    approveFrom:run("UPDATE account_requests SET status='approved',start_date=? WHERE id=?"),
    // Requests that wait for a decision, with the team that would have to fill in.
    waiting:all(`SELECT r.id,r.account_id,r.team_id,r.status,r.start_date,r.end_date,${leavesAt} AS leaves_at,${returnsAt} AS returns_at
      FROM account_requests r LEFT JOIN account_request_times x ON x.request_id=r.id
      WHERE r.status IN ('review','final') AND NOT EXISTS (SELECT 1 FROM account_request_cancellations c WHERE c.request_id=r.id) ORDER BY leaves_at,r.id`),
    passOn:all(`UPDATE account_requests SET status='final' WHERE account_id=? AND status='review'
      AND NOT EXISTS(SELECT 1 FROM account_request_cancellations c WHERE c.request_id=account_requests.id) RETURNING id`),
    moveOpen:all(`UPDATE account_requests SET team_id=?,status=? WHERE account_id=? AND status IN ('review','final')
      AND NOT EXISTS (SELECT 1 FROM account_request_cancellations c WHERE c.request_id=account_requests.id) RETURNING id`),
    seen:all('SELECT request_id,status FROM account_request_views WHERE account_id=?'),
    markSeen:run(`INSERT INTO account_request_views VALUES (?,?,?)
      ON CONFLICT(account_id,request_id) DO UPDATE SET status=excluded.status WHERE status<>excluded.status`),
    approved:all(`
      SELECT r.start_date,r.end_date,${leavesAt} AS leaves_at,${returnsAt} AS returns_at,r.account_id,t.id AS team_id,a.first_name,a.last_name,t.name AS team_name,r.id
      FROM account_requests r LEFT JOIN account_request_times x ON x.request_id=r.id JOIN accounts a ON a.id=r.account_id
      LEFT JOIN account_memberships current ON current.account_id=r.account_id
      JOIN account_teams t ON t.id=COALESCE(current.team_id,r.team_id)
      WHERE r.status='approved' AND r.start_date<=? AND r.end_date>=?
        AND NOT EXISTS(SELECT 1 FROM account_request_cancellations c WHERE c.request_id=r.id)
        AND NOT EXISTS(SELECT 1 FROM account_removals x WHERE x.account_id=r.account_id
          AND x.restored_at IS NULL AND r.end_date>=substr(x.removed_at,1,10))
        AND (r.account_id=? OR (?='manager' AND current.team_id=?) OR ?='owner')
      UNION ALL SELECT substr(u.leaves_at,1,10),substr(u.returns_at,1,10),u.leaves_at,u.returns_at,u.account_id,t.id,a.first_name,a.last_name,t.name,'urgent-'||u.id
      FROM urgent_absences u JOIN accounts a ON a.id=u.account_id JOIN account_memberships m ON m.account_id=u.account_id JOIN account_teams t ON t.id=m.team_id
      WHERE u.cancelled_at IS NULL AND substr(u.leaves_at,1,10)<=? AND substr(u.returns_at,1,10)>=?
        AND (u.account_id=? OR (?='manager' AND m.team_id=?) OR ?='owner')
      ORDER BY 1,7,8
    `),
    history:all(`SELECT h.action,h.at,COALESCE(x.asked_from,r.start_date||'T00:00') AS asked_from,COALESCE(x.asked_until,r.end_date||'T24:00') AS asked_until,a.first_name,a.last_name,o.account_id IS NOT NULL AS by_owner FROM account_request_history h
      JOIN account_requests r ON r.id=h.request_id LEFT JOIN account_request_times x ON x.request_id=h.request_id
      LEFT JOIN workspace_owner o ON o.account_id=h.actor_id JOIN accounts a ON a.id=h.actor_id WHERE h.request_id=? ORDER BY h.id`),
    submit:one(`
      INSERT INTO account_requests(account_id,team_id,start_date,end_date,reason,status)
      SELECT m.account_id,m.team_id,?,?,?,'review' FROM account_memberships m
      WHERE m.account_id=? AND m.role='employee'
        AND EXISTS (SELECT 1 FROM account_memberships manager WHERE manager.team_id=m.team_id AND manager.role='manager')
        AND NOT EXISTS (SELECT 1 FROM account_requests r LEFT JOIN account_request_times x ON x.request_id=r.id WHERE r.account_id=m.account_id AND r.status IN ('review','final','approved') AND ${leavesAt}<? AND ${returnsAt}>?
          AND NOT EXISTS (SELECT 1 FROM account_request_cancellations c WHERE c.request_id=r.id))
      RETURNING id,team_id
    `),
    recordTimes:run('INSERT INTO account_request_times VALUES (?,?,?,?,?)'),
    decide:one(`
      UPDATE account_requests SET status=?,start_date=COALESCE(?,start_date) WHERE id=? AND account_id<>?
      AND NOT EXISTS (SELECT 1 FROM account_request_cancellations c WHERE c.request_id=account_requests.id) AND (
        (status='review' AND EXISTS (SELECT 1 FROM account_memberships m WHERE m.account_id=? AND m.team_id=account_requests.team_id AND m.role='manager')) OR
        (status='review' AND team_id=? AND EXISTS (SELECT 1 FROM account_memberships m
          WHERE m.account_id=account_requests.account_id AND m.team_id=account_requests.team_id AND m.role='employee')) OR
        (status='final' AND EXISTS (SELECT 1 FROM workspace_owner WHERE account_id=?))
      ) RETURNING account_id,team_id
    `),
    saveRejection:run('INSERT INTO account_request_rejections VALUES (?,?)'),
    endOn:run('UPDATE account_requests SET end_date=? WHERE id=?'),
    cancel:run('INSERT INTO account_request_cancellations(request_id) VALUES (?)')
  }
}
