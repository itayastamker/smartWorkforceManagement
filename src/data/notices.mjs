// Notices of every kind, and what was read.
import { statements } from './statements.mjs'

export function noticesStore(db) {
  const {all,one,run}=statements(db)
  return {
    aboutRequest:run('INSERT INTO account_notifications(account_id,request_id,message) VALUES (?,?,?)'),
    alert:run('INSERT INTO activity_alerts(account_id,team_id,message) VALUES (?,?,?)'),
    tellInvitedOwners:run(`INSERT INTO event_notices(account_id,event_id,message)
      SELECT r.account_id,r.event_id,? FROM event_replies r JOIN workspace_owner o ON o.account_id=r.account_id
      WHERE r.event_id=? AND r.status<>'declined'`),
    tellInvitedMembers:run("INSERT INTO event_notices(account_id,event_id,message) SELECT m.account_id,?,? FROM account_memberships m JOIN event_participants p ON p.account_id=m.account_id LEFT JOIN event_replies r ON r.event_id=p.event_id AND r.account_id=p.account_id WHERE m.account_id NOT IN (SELECT account_id FROM workspace_owner) AND p.event_id=? AND (COALESCE(r.status,'accepted')='accepted' OR r.status='pending' AND m.team_id=?)"),
    readUnreadEvent:run('UPDATE event_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND event_id=? AND read_at IS NULL'),
    readEvent:run('UPDATE event_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND event_id=?'),
    aboutEvent:run('INSERT INTO event_notices(account_id,event_id,message) VALUES (?,?,?)'),
    unread:one('SELECT COUNT(*) AS count FROM all_workspace_notices WHERE account_id=? AND read_at IS NULL'),
    all:all(`SELECT v.message,v.created_at,v.read_at,v.event_date,(SELECT n.request_id FROM account_notifications n
        WHERE n.id=v.id AND n.account_id=v.account_id AND n.message=v.message AND n.created_at=v.created_at) AS request_id
      FROM all_workspace_notices v WHERE v.account_id=? ORDER BY v.created_at DESC,v.id DESC LIMIT 100`),
    readShifts:run('UPDATE shift_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL'),
    readAlerts:run('UPDATE activity_alerts SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL'),
    readEvents:run('UPDATE event_notices SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL'),
    readRequests:run('UPDATE account_notifications SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL')
  }
}
