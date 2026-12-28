import { DatabaseSync } from './sqlite.mjs'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes, createHash } from 'node:crypto'
import { openAccountDatabase } from './account-db.mjs'
import { accountWorkspace } from './account-workspace.mjs'

const randomId = () => 'W-' + randomBytes(8).toString('hex').toUpperCase()
const codeHash = code => createHash('sha256').update(code.trim()).digest('hex')
const time = () => Math.floor(Date.now() / 1000)
const invalidInvite = 'קוד ההזמנה אינו תקף. בקשו מהמנהל קוד חדש.'

function addSamples(db, owner, today) {
  for (const [first, last] of [['יעל','שקד'],['נועם','גפן'],['מאיה','לביא'],['עומר','אלון']]) {
    const id = randomId()
    // No directory login is issued for a sample employee.
    db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)')
      .run(id, id+'@example.test', first, last, randomBytes(16).toString('hex'), randomBytes(64).toString('hex'))
    db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
  }
  const end = new Date(Date.parse(today) + 4 * 86400000).toISOString().slice(0,10)
  db.prepare(`INSERT INTO account_tasks(team_id,title,start_date,end_date,start_time,end_time,created_by)
              VALUES (1,?,?,?,'08:00','16:00',?)`).run('משמרת קבלה',today,end,owner)
  db.exec('INSERT INTO account_task_staffing VALUES (1,1)')
}

// Only the directory routes sessions. The browser never supplies a database name.
// Keep one connection per active space in this small, single-process pilot.
export function openPilot(directory, limit = 50) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error('Invalid pilot workspace limit')
  mkdirSync(directory, { recursive:true, mode:0o700 })
  const path = join(directory,'directory.sqlite')
  const catalog = new DatabaseSync(path)
  catalog.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS logins (
      account_id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, space TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS login_space ON logins(space);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES logins(account_id), expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invitations (
      space TEXT NOT NULL, team INTEGER NOT NULL, digest TEXT UNIQUE NOT NULL, expires_at INTEGER NOT NULL,
      PRIMARY KEY(space,team)
    );
    -- The last code of each team that a whole team may use. It works only while its digest is in invitations, so a version
    -- from before these tables takes it as a code for one person.
    CREATE TABLE IF NOT EXISTS team_codes (
      space TEXT NOT NULL, team INTEGER NOT NULL, digest TEXT UNIQUE NOT NULL, expires_at INTEGER NOT NULL,
      PRIMARY KEY(space,team)
    );
    CREATE TABLE IF NOT EXISTS team_code_joins (
      account_id TEXT PRIMARY KEY REFERENCES logins(account_id), digest TEXT NOT NULL
    );
  `)
  const spaces = new Map()
  function open(space, create = false) {
    if (spaces.has(space)) return spaces.get(space)
    if (!/^[0-9a-f]{32}$/.test(space)) throw Error('Invalid workspace')
    const file = join(directory, space+'.sqlite')
    if (existsSync(file) === create) throw Error('Unexpected workspace storage state')
    const db = openAccountDatabase(file)
    db.prepare('ATTACH DATABASE ? AS directory').run(path)
    spaces.set(space, db)
    return db
  }
  function active(db, team) {
    return Number.isSafeInteger(team) && db.prepare(`SELECT 1 FROM account_teams
      WHERE id=? AND id NOT IN (SELECT team_id FROM account_team_archives)`).get(team)
  }
  function ownerOf(db, id) {
    return db.prepare('SELECT 1 FROM workspace_owner WHERE account_id=?').get(id)
  }
  return {
    session(hash) {
      if (!hash) return
      const row = catalog.prepare(`SELECT space,l.account_id FROM sessions s JOIN logins l USING(account_id)
        WHERE token_hash=? AND expires_at>?`).get(hash,time())
      if (!row) return
      const db = open(row.space)
      const user = db.prepare('SELECT id,first_name,last_name FROM accounts WHERE id=?').get(row.account_id)
      if (user) return {db, space:row.space, user}
    },
    // The database of a workspace that someone has a login in, for a key that names it.
    space(id) {
      return catalog.prepare('SELECT 1 FROM logins WHERE space=? LIMIT 1').get(id) ? open(id) : null
    },
    startSession(hash, id, expires) {
      catalog.prepare('DELETE FROM sessions WHERE expires_at<=?').run(time())
      catalog.prepare('INSERT INTO sessions VALUES (?,?,?)').run(hash,id,expires)
    },
    logout(hash) {
      catalog.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash)
    },
    lookup(identifier) {
      const row = catalog.prepare('SELECT space,account_id FROM logins WHERE username=? OR account_id=?')
        .get(identifier.toLowerCase(),identifier.toUpperCase())
      if (row) return open(row.space).prepare('SELECT id,salt,verifier FROM accounts WHERE id=?').get(row.account_id)
    },
    register({username, teamName, code, samples, salt, verifier, today}) {
      if (!/^[a-z][a-z0-9_.-]{2,31}$/.test(username) || /^w-[a-f0-9]{16}$/.test(username))
        return {error:'בחרו שם משתמש שמתחיל באות באנגלית וכולל 3 עד 32 אותיות באנגלית, ספרות, נקודות, מקפים או קווים תחתונים.'}
      if (code === null && (!teamName || teamName.length > 80)) return {error:'יש לבחור שם לצוות הראשון, עד 80 תווים.'}
      if (catalog.prepare('SELECT 1 FROM logins WHERE username=?').get(username))
        return {error:'שם המשתמש כבר תפוס. בחרו כינוי אחר.'}
      const digest = code === null ? null : codeHash(code)
      const invitation = digest && catalog.prepare(`SELECT space,team,digest IN (SELECT digest FROM team_codes) AS shared
        FROM invitations WHERE digest=? AND expires_at>?`).get(digest,time())
      if (digest && !invitation) return {error:invalidInvite}
      if (!invitation && catalog.prepare('SELECT count(DISTINCT space) AS n FROM logins').get().n >= limit)
        return {error:'כל מקומות הניסיון תפוסים כרגע. עדיין אפשר להצטרף לצוות קיים בהזמנה.'}
      const space = invitation?.space ?? randomBytes(16).toString('hex')
      const db = open(space,!invitation)
      const id = randomId()
      // Consume the invitation unless it is for a whole team, register the login and assign membership together.
      db.exec('BEGIN IMMEDIATE')
      try {
        if (invitation && (!active(db,invitation.team) || !invitation.shared && !db.prepare(`DELETE FROM directory.invitations
            WHERE digest=? AND space=? AND team=? AND expires_at>?`).run(digest,space,invitation.team,time()).changes)) {
          db.exec('ROLLBACK')
          return {error:invalidInvite}
        }
        db.prepare('INSERT INTO directory.logins VALUES (?,?,?)').run(id,username,space)
        db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,username+'@example.test',username,'',salt,verifier)
        if (invitation) {
          db.prepare("INSERT INTO account_memberships VALUES (?,?,'employee')").run(id,invitation.team)
          db.prepare(`INSERT INTO account_membership_history(account_id,actor_id,to_team,to_role)
            SELECT ?,account_id,?,'employee' FROM workspace_owner`).run(id,invitation.team)
          if (invitation.shared) db.prepare('INSERT INTO directory.team_code_joins VALUES (?,?)').run(id,digest)
        } else {
          db.prepare('INSERT INTO workspace_owner VALUES (1,?)').run(id)
          db.prepare('INSERT INTO account_teams VALUES (1,?)').run(teamName)
          if (samples) addSamples(db,id,today)
          accountWorkspace(db).syncShifts(id,'roster')
        }
        db.exec('COMMIT')
        // Whoever joins a team gets shifts from a plan that the caller starts, one for everyone who joins at the same time.
        return {id,joined:invitation?db:null}
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    },
    // A shared code lets any number of people join until it expires. Any other code is for one person.
    invite(space, actor, team, shared = false) {
      const db = open(space)
      if (!ownerOf(db,actor) || !active(db,team)) return
      const code = randomBytes(16).toString('base64url')
      catalog.exec('BEGIN IMMEDIATE')
      try {
        for (const table of shared ? ['invitations','team_codes'] : ['invitations'])
          catalog.prepare(`INSERT INTO ${table} VALUES (?,?,?,?) ON CONFLICT(space,team)
            DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at`).run(space,team,codeHash(code),time()+86400)
        catalog.exec('DELETE FROM team_code_joins WHERE digest NOT IN (SELECT digest FROM team_codes)')
        catalog.exec('COMMIT')
      } catch (err) {
        catalog.exec('ROLLBACK')
        throw err
      }
      return code
    },
    // The codes of a workspace by team. A team code that was cancelled stays for a day, to show who had joined with it.
    codes(space) {
      const result = new Map(catalog.prepare('SELECT team,expires_at FROM invitations WHERE space=? AND expires_at>?')
        .all(space,time()).map(({team,expires_at})=>[team,{expires:expires_at}]))
      const joins = catalog.prepare('SELECT account_id AS id,username FROM team_code_joins JOIN logins USING(account_id) WHERE digest=? ORDER BY team_code_joins.rowid')
      for (const {team,digest,expires_at,active} of catalog.prepare(`SELECT *,digest IN (SELECT digest FROM invitations) AS active
        FROM team_codes WHERE space=? AND expires_at>?`).all(space,time())) {
        const joined = joins.all(digest)
        if (active || joined.length) result.set(team,{...result.get(team),shared:{active:Boolean(active),joined}})
      }
      return result
    },
    revoke(space, actor, team) {
      if (ownerOf(open(space),actor) && Number.isSafeInteger(team))
        catalog.prepare('DELETE FROM invitations WHERE space=? AND team=?').run(space,team)
    },
    // Throws when the directory cannot be read.
    check() {
      catalog.prepare('SELECT 1 FROM logins LIMIT 1').get()
    },
    close() {
      for (const db of spaces.values()) db.close()
      catalog.close()
    }
  }
}
