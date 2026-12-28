import { DatabaseSync } from './sqlite.mjs'

export function openAccountDatabase(path = process.env.ACCOUNT_DB || 'workforce-accounts.sqlite') {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;')
  // Views that ignore owners list a notice twice for an owner who also manages a team.
  // Earlier views hid activity notices after a promotion or a transfer, and had no shift notices.
  if(db.prepare(`SELECT 1 FROM sqlite_master WHERE name='workspace_notices' AND sql LIKE '%m.role=''employee''%'
    OR name='all_workspace_notices' AND sql NOT LIKE '%shift_notices%'
    OR name='workspace_notices' AND sql NOT LIKE '%workspace_owner%'`).get())
    db.exec('BEGIN IMMEDIATE; DROP VIEW IF EXISTS all_workspace_notices; DROP VIEW IF EXISTS workspace_notices; COMMIT;')
  // Earlier databases allowed a single owner. The views that read the table are created again below.
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_owner' AND sql LIKE '%singleton%'").get())
    db.exec(`
      BEGIN IMMEDIATE;
      DROP VIEW IF EXISTS all_workspace_notices;
      DROP VIEW IF EXISTS workspace_notices;
      ALTER TABLE workspace_owner RENAME TO single_owner;
      CREATE TABLE workspace_owner (
        position INTEGER PRIMARY KEY, account_id TEXT UNIQUE NOT NULL REFERENCES accounts(id)
      );
      INSERT INTO workspace_owner(account_id) SELECT account_id FROM single_owner;
      DROP TABLE single_owner;
      COMMIT;
    `)
  // One commit for the whole structure. On a slow disk, a commit for each table keeps the first start waiting for seconds.
  db.exec(`
    BEGIN;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, first_name TEXT NOT NULL,
      last_name TEXT NOT NULL, salt TEXT NOT NULL, verifier TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_sessions (
      token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_profile_details (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      identity_number TEXT NOT NULL DEFAULT '', personal_number TEXT NOT NULL DEFAULT '',
      photo_type TEXT, photo BLOB
    );
    CREATE TABLE IF NOT EXISTS workspace_owner (
      position INTEGER PRIMARY KEY, account_id TEXT UNIQUE NOT NULL REFERENCES accounts(id)
    );
    CREATE TABLE IF NOT EXISTS owner_changes (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), actor_id TEXT NOT NULL REFERENCES accounts(id),
      action TEXT NOT NULL CHECK(action IN ('appointed','released')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS account_removals (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), actor_id TEXT NOT NULL REFERENCES accounts(id),
      removed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, restored_by TEXT REFERENCES accounts(id), restored_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS account_removed ON account_removals(account_id) WHERE restored_at IS NULL;
    CREATE TABLE IF NOT EXISTS account_teams (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS account_team_archives (
      team_id INTEGER PRIMARY KEY REFERENCES account_teams(id), actor_id TEXT NOT NULL REFERENCES accounts(id),
      archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS account_memberships (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id), team_id INTEGER NOT NULL REFERENCES account_teams(id),
      role TEXT NOT NULL CHECK(role IN ('employee','manager'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS account_team_manager ON account_memberships(team_id) WHERE role='manager';
    CREATE TABLE IF NOT EXISTS account_membership_history (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), actor_id TEXT NOT NULL REFERENCES accounts(id),
      from_team INTEGER REFERENCES account_teams(id), to_team INTEGER NOT NULL REFERENCES account_teams(id),
      from_role TEXT, to_role TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS account_requests (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), team_id INTEGER NOT NULL REFERENCES account_teams(id),
      start_date TEXT NOT NULL, end_date TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL
        CHECK(status IN ('review','final','approved','rejected_initial','rejected')),
      CHECK(start_date<=end_date)
    );
    CREATE INDEX IF NOT EXISTS account_requests_by_owner ON account_requests(account_id,start_date,end_date);
    CREATE INDEX IF NOT EXISTS account_requests_by_team ON account_requests(team_id,status,start_date);
    CREATE TABLE IF NOT EXISTS account_request_views (
      account_id TEXT NOT NULL REFERENCES accounts(id), request_id INTEGER NOT NULL REFERENCES account_requests(id),
      status TEXT NOT NULL, PRIMARY KEY(account_id,request_id)
    );
    CREATE TABLE IF NOT EXISTS account_request_cancellations (
      request_id INTEGER PRIMARY KEY REFERENCES account_requests(id), cancelled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS account_request_history (
      id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES account_requests(id),
      actor_id TEXT NOT NULL REFERENCES accounts(id), action TEXT NOT NULL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    -- Why a request was rejected, or an approved leave cancelled, when the manager chose to say so.
    CREATE TABLE IF NOT EXISTS account_request_rejections (
      request_id INTEGER PRIMARY KEY REFERENCES account_requests(id), reason TEXT NOT NULL
    );
    -- The exact times of a request. Requests from before this table cover whole days.
    -- returns_at says T24:00 for a return at midnight, so its date is always the request's end_date.
    CREATE TABLE IF NOT EXISTS account_request_times (
      request_id INTEGER PRIMARY KEY REFERENCES account_requests(id),
      leaves_at TEXT NOT NULL, returns_at TEXT NOT NULL, asked_from TEXT NOT NULL, asked_until TEXT NOT NULL,
      CHECK(leaves_at<returns_at)
    );
    CREATE TABLE IF NOT EXISTS account_notifications (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
      request_id INTEGER NOT NULL REFERENCES account_requests(id), message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at TEXT
    );
    CREATE INDEX IF NOT EXISTS account_notifications_by_account ON account_notifications(account_id,read_at,id);
    CREATE TABLE IF NOT EXISTS account_tasks (
      id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES account_teams(id), title TEXT NOT NULL,
      start_date TEXT NOT NULL, end_date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES accounts(id), cancelled_at TEXT,
      CHECK(start_date<=end_date), CHECK(start_time<end_time)
    );
    CREATE INDEX IF NOT EXISTS account_tasks_by_team ON account_tasks(team_id,start_date,end_date);
    CREATE TABLE IF NOT EXISTS account_task_staffing (
      task_id INTEGER PRIMARY KEY REFERENCES account_tasks(id) ON DELETE CASCADE,
      headcount INTEGER NOT NULL CHECK(headcount BETWEEN 1 AND 20)
    );
    CREATE TABLE IF NOT EXISTS account_task_coverage (
      task_id INTEGER PRIMARY KEY REFERENCES account_tasks(id) ON DELETE CASCADE,
      rotation_target INTEGER CHECK(rotation_target BETWEEN 1 AND 100),
      max_shift_minutes INTEGER NOT NULL CHECK(max_shift_minutes BETWEEN 60 AND 480)
    );
    CREATE TABLE IF NOT EXISTS account_task_ceilings (
      task_id INTEGER PRIMARY KEY REFERENCES account_tasks(id) ON DELETE CASCADE,
      minutes INTEGER NOT NULL CHECK(minutes BETWEEN 60 AND 480)
    );
    CREATE TABLE IF NOT EXISTS account_task_standby (
      task_id INTEGER PRIMARY KEY REFERENCES account_tasks(id) ON DELETE CASCADE,
      follows_task_id INTEGER REFERENCES account_tasks(id) ON DELETE SET NULL CHECK(follows_task_id<>task_id)
    );
    -- Standby in which people may sleep. Its hours are assigned hours, but not active duty.
    CREATE TABLE IF NOT EXISTS account_task_sleep (
      task_id INTEGER PRIMARY KEY REFERENCES account_tasks(id) ON DELETE CASCADE
    );
    -- What the saved plan of a team was made from. The same input keeps the same plan.
    CREATE TABLE IF NOT EXISTS team_plan_inputs (team_id INTEGER PRIMARY KEY, digest TEXT NOT NULL);
    -- The upcoming shifts of a team right before and right after a leave was approved, with the inputs of the plan after it.
    -- If the leave is cancelled and nothing else changed, the shifts from before the approval are one of the options.
    CREATE TABLE IF NOT EXISTS leave_plans (
      request_id INTEGER PRIMARY KEY REFERENCES account_requests(id), team_id INTEGER NOT NULL,
      digest TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL
    );
    -- How long people may stay on duty through a rotation, standby included, and how long they are fully off after it.
    -- Kept with the first task of the rotation. Without a value the default limit applies.
    CREATE TABLE IF NOT EXISTS account_task_stretch (
      task_id INTEGER PRIMARY KEY REFERENCES account_tasks(id) ON DELETE CASCADE,
      longest_minutes INTEGER CHECK(longest_minutes BETWEEN 60 AND 1440), off_minutes INTEGER CHECK(off_minutes BETWEEN 60 AND 1440)
    );
    CREATE TABLE IF NOT EXISTS account_task_full_attendance (
      task_id INTEGER PRIMARY KEY REFERENCES account_tasks(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS account_shift_overrides (
      task_id INTEGER NOT NULL REFERENCES account_tasks(id) ON DELETE CASCADE,
      starts INTEGER NOT NULL,
      stops INTEGER NOT NULL,
      people TEXT NOT NULL,
      PRIMARY KEY(task_id,starts,stops)
    );
    CREATE TABLE IF NOT EXISTS saved_shifts (
      task_id INTEGER NOT NULL REFERENCES account_tasks(id), date TEXT NOT NULL,
      starts INTEGER NOT NULL, stops INTEGER NOT NULL, team_id INTEGER NOT NULL REFERENCES account_teams(id),
      title TEXT NOT NULL, all_present INTEGER NOT NULL, manual INTEGER NOT NULL,
      required INTEGER NOT NULL, missing INTEGER NOT NULL, excused INTEGER NOT NULL, night INTEGER NOT NULL,
      people TEXT NOT NULL, PRIMARY KEY(task_id,starts,stops), CHECK(starts<stops)
    );
    CREATE INDEX IF NOT EXISTS saved_shifts_by_team ON saved_shifts(team_id,date);
    CREATE TABLE IF NOT EXISTS shift_changes (
      id INTEGER PRIMARY KEY, actor_id TEXT REFERENCES accounts(id), action TEXT NOT NULL,
      team_id INTEGER NOT NULL REFERENCES account_teams(id), task_id INTEGER NOT NULL REFERENCES account_tasks(id),
      starts INTEGER NOT NULL, stops INTEGER NOT NULL, before TEXT NOT NULL, after TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS shift_changes_by_shift ON shift_changes(task_id,starts,stops);
    -- What a commander decided about a limit that the plan had to pass: "exception_approvals" keeps it as planned, and
    -- "shift_refusals" takes the person off a shift, whose place then waits for someone else.
    CREATE TABLE IF NOT EXISTS exception_approvals (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, kind TEXT NOT NULL,
      starts INTEGER NOT NULL, stops INTEGER NOT NULL, length INTEGER NOT NULL,
      actor_id TEXT REFERENCES accounts(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS exception_approvals_person ON exception_approvals(account_id);
    CREATE TABLE IF NOT EXISTS shift_refusals (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      task_id INTEGER NOT NULL REFERENCES account_tasks(id) ON DELETE CASCADE,
      starts INTEGER NOT NULL, stops INTEGER NOT NULL, actor_id TEXT REFERENCES accounts(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(task_id,starts,stops,account_id)
    );
    -- Someone who suddenly cannot come, registered by a commander. For planning it is the same as an approved leave.
    CREATE TABLE IF NOT EXISTS urgent_absences (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      leaves_at TEXT NOT NULL, returns_at TEXT NOT NULL, actor_id TEXT REFERENCES accounts(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, cancelled_at TEXT, CHECK(leaves_at<returns_at)
    );
    CREATE INDEX IF NOT EXISTS urgent_absences_person ON urgent_absences(account_id,returns_at);
    -- Keys that connect an AI assistant to one account. Only their hashes are kept.
    CREATE TABLE IF NOT EXISTS assistant_keys (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, token_hash TEXT UNIQUE NOT NULL,
      label TEXT NOT NULL, may_prepare INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_used_at TEXT
    );
    -- Changes that an assistant prepared. Nothing happens until the same person approves them on the site.
    CREATE TABLE IF NOT EXISTS assistant_changes (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      action TEXT NOT NULL, fields TEXT NOT NULL, title TEXT NOT NULL, effect TEXT NOT NULL, digest TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected','withdrawn')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at INTEGER NOT NULL, decided_at TEXT
    );
    CREATE INDEX IF NOT EXISTS assistant_changes_person ON assistant_changes(account_id,state);
    CREATE TABLE IF NOT EXISTS account_task_intervals (
      task_id INTEGER PRIMARY KEY REFERENCES account_tasks(id) ON DELETE CASCADE,
      start_at TEXT NOT NULL, end_at TEXT NOT NULL, CHECK(start_at<end_at)
    );
    CREATE TABLE IF NOT EXISTS account_events (
      id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES account_teams(id), title TEXT NOT NULL,
      start_at TEXT NOT NULL, end_at TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES accounts(id),
      cancelled_at TEXT, CHECK(start_at<end_at)
    );
    CREATE TABLE IF NOT EXISTS team_deputies (
      team_id INTEGER PRIMARY KEY REFERENCES account_teams(id),
      account_id TEXT UNIQUE NOT NULL REFERENCES account_memberships(account_id) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS clear_deputy AFTER UPDATE OF team_id,role ON account_memberships
      WHEN NEW.team_id<>OLD.team_id OR NEW.role<>OLD.role
      BEGIN DELETE FROM team_deputies WHERE account_id=OLD.account_id; END;
    CREATE TABLE IF NOT EXISTS team_permissions (
      account_id TEXT PRIMARY KEY REFERENCES account_memberships(account_id) ON DELETE CASCADE,
      team_id INTEGER NOT NULL REFERENCES account_teams(id), rights TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS reset_team_rights AFTER UPDATE OF team_id,role ON account_memberships
      WHEN NEW.team_id<>OLD.team_id OR NEW.role<>OLD.role BEGIN
        DELETE FROM team_permissions WHERE account_id=OLD.account_id OR
          (OLD.role='manager' AND team_id=OLD.team_id) OR (NEW.role='manager' AND team_id=NEW.team_id);
      END;
    CREATE TRIGGER IF NOT EXISTS reset_removed_deputy AFTER DELETE ON team_deputies
      BEGIN DELETE FROM team_permissions WHERE account_id=OLD.account_id; END;
    CREATE TRIGGER IF NOT EXISTS reset_replaced_deputy AFTER UPDATE OF account_id ON team_deputies
      WHEN NEW.account_id<>OLD.account_id
      BEGIN DELETE FROM team_permissions WHERE account_id=OLD.account_id; END;
    CREATE TABLE IF NOT EXISTS staffing_requests (
      id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES account_teams(id),
      title TEXT NOT NULL,start_at TEXT NOT NULL,end_at TEXT NOT NULL,needed INTEGER NOT NULL CHECK(needed>0),
      created_by TEXT NOT NULL REFERENCES accounts(id), closed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS event_requirements (
      event_id INTEGER PRIMARY KEY REFERENCES account_events(id),needed INTEGER NOT NULL, mandatory TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS event_participants (
      event_id INTEGER NOT NULL REFERENCES account_events(id), account_id TEXT NOT NULL REFERENCES accounts(id),
      PRIMARY KEY(event_id,account_id)
    );
    CREATE TABLE IF NOT EXISTS event_replies (
      event_id INTEGER NOT NULL, account_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','declined')),
      answered_at TEXT, PRIMARY KEY(event_id,account_id),
      FOREIGN KEY(event_id,account_id) REFERENCES event_participants(event_id,account_id)
    );
    CREATE INDEX IF NOT EXISTS event_replies_account ON event_replies(account_id,status);
    CREATE TABLE IF NOT EXISTS activity_alerts (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
      team_id INTEGER NOT NULL REFERENCES account_teams(id), message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at TEXT
    );
    CREATE TABLE IF NOT EXISTS event_notices (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
      event_id INTEGER NOT NULL REFERENCES account_events(id), message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at TEXT
    );
    CREATE INDEX IF NOT EXISTS event_notices_recipient ON event_notices(account_id,read_at);
    CREATE TABLE IF NOT EXISTS shift_notices (
      id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), message TEXT NOT NULL,
      added TEXT NOT NULL, removed TEXT NOT NULL, event_date TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS shift_notices_unread ON shift_notices(account_id) WHERE read_at IS NULL;
    CREATE VIEW IF NOT EXISTS workspace_notices AS
      SELECT account_id,message,created_at,read_at,id,NULL AS event_date FROM account_notifications
      UNION ALL SELECT n.account_id,n.message,n.created_at,n.read_at,n.id,
        CASE WHEN e.cancelled_at IS NULL THEN substr(e.start_at,1,10) END
        FROM event_notices n JOIN account_events e ON e.id=n.event_id
        JOIN account_memberships m ON m.account_id=n.account_id
        LEFT JOIN event_participants p ON p.event_id=n.event_id AND p.account_id=n.account_id
        LEFT JOIN event_replies r ON r.event_id=n.event_id AND r.account_id=n.account_id
        WHERE m.account_id NOT IN (SELECT account_id FROM workspace_owner)
          AND (m.team_id=e.team_id OR p.account_id IS NOT NULL AND COALESCE(r.status,'accepted')='accepted');
    CREATE VIEW IF NOT EXISTS all_workspace_notices AS
      SELECT * FROM workspace_notices
      UNION ALL SELECT account_id,message,created_at,read_at,id,event_date FROM shift_notices
      UNION ALL SELECT n.account_id,n.message,n.created_at,n.read_at,n.id,NULL FROM activity_alerts n
      WHERE EXISTS(SELECT 1 FROM workspace_owner o WHERE o.account_id=n.account_id)
        OR EXISTS(SELECT 1 FROM account_memberships m WHERE m.account_id=n.account_id AND m.team_id=n.team_id)
      UNION ALL SELECT n.account_id,n.message,n.created_at,n.read_at,n.id,
        CASE WHEN e.cancelled_at IS NULL AND r.status<>'declined' THEN substr(e.start_at,1,10) END
        FROM event_notices n JOIN account_events e ON e.id=n.event_id
        JOIN workspace_owner o ON o.account_id=n.account_id
        JOIN event_replies r ON r.event_id=n.event_id AND r.account_id=n.account_id;
    CREATE INDEX IF NOT EXISTS account_events_by_team ON account_events(team_id,start_at,end_at);
    COMMIT;
  `)
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='leave_approvers'").get()){
    db.exec(`
      BEGIN IMMEDIATE;
      DROP TRIGGER IF EXISTS revoke_leave_on_transfer;
      DROP TRIGGER IF EXISTS clear_deputy_grant;
      INSERT OR IGNORE INTO team_permissions SELECT deputy_id,team_id,'["approve"]' FROM deputy_leave_grants;
      DROP TABLE deputy_leave_grants;
      DROP TABLE leave_approvers;
      COMMIT;
    `)
  }
  return db
}
