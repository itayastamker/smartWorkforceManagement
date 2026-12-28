// One-time activities, their participants and replies.
import { statements } from './statements.mjs'

export function eventsStore(db) {
  const {all,one,run}=statements(db)
  return {
    // Activities of a team, or with anyone in them. Those who declined are free.
    busy:all(`SELECT e.start_at,e.end_at,p.account_id FROM account_events e
      LEFT JOIN event_participants p ON p.event_id=e.id WHERE (e.team_id=? OR p.account_id IS NOT NULL) AND e.cancelled_at IS NULL
      AND e.team_id NOT IN (SELECT team_id FROM account_team_archives)
      AND NOT EXISTS (SELECT 1 FROM event_replies r WHERE r.event_id=e.id AND r.account_id=p.account_id AND r.status='declined')
      AND e.end_at>=? AND e.start_at<=?`),
    acceptFor:run("UPDATE event_replies SET status='accepted' WHERE event_id=? AND account_id=?"),
    declineFor:run("UPDATE event_replies SET status='declined',answered_at=CURRENT_TIMESTAMP WHERE event_id=? AND account_id=?"),
    upcomingOf:all(`SELECT e.* FROM event_participants p JOIN account_events e ON e.id=p.event_id
      LEFT JOIN event_replies r ON r.event_id=e.id AND r.account_id=p.account_id
      WHERE p.account_id=? AND e.cancelled_at IS NULL AND e.start_at>? AND COALESCE(r.status,'')<>'declined'`),
    declineAlways:run(`INSERT INTO event_replies VALUES (?,?,'declined',CURRENT_TIMESTAMP)
      ON CONFLICT(event_id,account_id) DO UPDATE SET status='declined',answered_at=CURRENT_TIMESTAMP`),
    invitesOf:all(`SELECT e.*,a.first_name,a.last_name FROM event_replies r JOIN account_events e ON e.id=r.event_id
      JOIN accounts a ON a.id=e.created_by
      WHERE r.account_id=? AND r.status='pending' AND e.cancelled_at IS NULL
      AND (EXISTS(SELECT 1 FROM workspace_owner o WHERE o.account_id=r.account_id)
        OR EXISTS(SELECT 1 FROM account_memberships m WHERE m.account_id=r.account_id AND m.team_id=e.team_id))
      ORDER BY e.start_at`),
    conflict:one(`SELECT 1 FROM event_participants p JOIN account_events e ON e.id=p.event_id
      LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
      WHERE p.account_id=? AND e.id<>? AND e.cancelled_at IS NULL AND e.start_at<? AND e.end_at>?
        AND COALESCE(r.status,'accepted')='accepted'`),
    reply:run("UPDATE event_replies SET status=?,answered_at=CURRENT_TIMESTAMP WHERE event_id=? AND account_id=? AND status='pending'"),
    people:all(`SELECT a.id,a.first_name,a.last_name,r.status FROM event_participants p JOIN accounts a ON a.id=p.account_id
      LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
      WHERE p.event_id=? ORDER BY COALESCE(r.status,'')='declined' DESC,a.first_name,a.last_name`),
    responses:all(`SELECT a.first_name,a.last_name,r.status FROM event_replies r
      JOIN accounts a ON a.id=r.account_id WHERE r.event_id=? ORDER BY a.first_name,a.last_name`),
    assignments:all(`SELECT a.id,a.first_name,a.last_name,m.role,e.id AS event_id,e.title,e.team_id,t.name AS team_name,e.start_at,e.end_at
      FROM event_participants p JOIN account_events e ON e.id=p.event_id
      JOIN accounts a ON a.id=p.account_id JOIN account_teams t ON t.id=e.team_id
      LEFT JOIN account_memberships m ON m.account_id=a.id AND m.team_id=e.team_id
      LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
      WHERE e.cancelled_at IS NULL AND e.team_id NOT IN (SELECT team_id FROM account_team_archives)
        AND substr(e.start_at,1,10)<=? AND e.end_at>?
        AND CASE WHEN ? IS NULL THEN ?='owner' OR e.team_id=? ELSE p.account_id=? END
        AND COALESCE(r.status,'accepted')='accepted'
      ORDER BY e.start_at,a.first_name,a.last_name`),
    personal:all(`SELECT e.*,t.name AS team_name,r.status AS my_reply FROM account_events e
      JOIN account_teams t ON t.id=e.team_id
      LEFT JOIN event_participants p ON p.event_id=e.id AND p.account_id=?
      LEFT JOIN event_replies r ON r.event_id=e.id AND r.account_id=p.account_id
      WHERE e.cancelled_at IS NULL AND e.team_id NOT IN (SELECT team_id FROM account_team_archives)
        AND substr(e.start_at,1,10)<=? AND e.end_at>? AND CASE WHEN p.account_id IS NULL
          THEN ?='employee' AND e.team_id=? AND NOT EXISTS(SELECT 1 FROM event_participants o WHERE o.event_id=e.id)
          ELSE COALESCE(r.status,'accepted')='accepted' OR r.status='pending' AND (?='owner' OR e.team_id=?) END
      ORDER BY e.start_at,e.id`),
    visibleTo:all(`SELECT e.*,t.name AS team_name,
      (SELECT status FROM event_replies WHERE event_id=e.id AND account_id=?) AS my_reply,
      (SELECT needed FROM event_requirements WHERE event_id=e.id) AS needed,
      CASE WHEN ?<>'employee' THEN (SELECT group_concat(a.first_name||' '||a.last_name, ', ') FROM event_requirements r,json_each(r.mandatory) j JOIN accounts a ON a.id=j.value WHERE r.event_id=e.id) END AS required_names,
      CASE WHEN ?<>'employee' THEN (SELECT group_concat(a.first_name||' '||a.last_name, ', ')
        FROM event_participants p JOIN accounts a ON a.id=p.account_id
        LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
        WHERE p.event_id=e.id AND COALESCE(r.status,'accepted')='accepted') END AS participants
      FROM account_events e JOIN account_teams t ON t.id=e.team_id
      WHERE e.cancelled_at IS NULL AND e.team_id NOT IN (SELECT team_id FROM account_team_archives)
        AND substr(e.start_at,1,10)<=? AND e.end_at>? AND (?='owner' OR e.team_id=?)
        AND (?<>'employee' OR NOT EXISTS (SELECT 1 FROM event_participants p WHERE p.event_id=e.id)
          OR EXISTS (SELECT 1 FROM event_participants p WHERE p.event_id=e.id AND p.account_id=?))
        AND (?<>'employee' OR COALESCE(my_reply,'')<>'declined')
      ORDER BY e.start_at,e.id`),
    staffingQueue:all("SELECT s.*,t.name AS team_name FROM staffing_requests s JOIN account_teams t ON t.id=s.team_id WHERE closed_at IS NULL AND (?='owner' OR s.team_id=?) ORDER BY start_at"),
    dismissStaffing:run('UPDATE staffing_requests SET closed_at=CURRENT_TIMESTAMP WHERE id=? AND closed_at IS NULL'),
    askForStaff:run('INSERT INTO staffing_requests(team_id,title,start_at,end_at,needed,created_by) VALUES (?,?,?,?,?,?)'),
    create:one(`INSERT INTO account_events(team_id,title,start_at,end_at,created_by)
      SELECT id,?,?,?,? FROM account_teams WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives) RETURNING *`),
    addParticipant:run('INSERT INTO event_participants VALUES (?,?)'),
    askParticipant:run('INSERT INTO event_replies(event_id,account_id) VALUES (?,?)'),
    saveNeeds:run('INSERT INTO event_requirements VALUES (?,?,?)'),
    closeStaffing:run('UPDATE staffing_requests SET closed_at=CURRENT_TIMESTAMP WHERE id=?'),
    active:one(`SELECT * FROM account_events WHERE id=? AND cancelled_at IS NULL
      AND team_id NOT IN (SELECT team_id FROM account_team_archives)`),
    answers:all('SELECT p.account_id,r.status FROM event_participants p LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id WHERE p.event_id=?'),
    mandatory:one('SELECT mandatory FROM event_requirements WHERE event_id=?'),
    saveMandatory:run('UPDATE event_requirements SET mandatory=? WHERE event_id=?'),
    endAt:run('UPDATE account_events SET end_at=? WHERE id=?'),
    attending:all(`SELECT p.account_id FROM event_participants p LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id
      WHERE p.event_id=? AND COALESCE(r.status,'accepted')='accepted'`),
    cancel:one(`UPDATE account_events SET cancelled_at=CURRENT_TIMESTAMP
      WHERE id=? AND cancelled_at IS NULL AND (?='owner' OR team_id=?) RETURNING *`),
    dropReply:run('DELETE FROM event_replies WHERE event_id=? AND account_id=?'),
    dropParticipant:run('DELETE FROM event_participants WHERE event_id=? AND account_id=?')
  }
}
