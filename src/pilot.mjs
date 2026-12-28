import { DatabaseSync } from './sqlite.mjs'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes, createHash } from 'node:crypto'
import { openAccountDatabase } from './account-db.mjs'
import { accountWorkspace } from './account-workspace.mjs'

const randomId = () => 'W-' + randomBytes(8).toString('hex').toUpperCase()
export const validEmail = email => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
const lifetimes = {signup:86400, email:86400, exists:3600, reset:1800, issued:86400}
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
    CREATE TABLE IF NOT EXISTS account_links (
      digest TEXT PRIMARY KEY, purpose TEXT NOT NULL, account_id TEXT, address TEXT, payload TEXT,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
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
  // Accounts from before email sign-in have a username only.
  const columns = catalog.prepare('PRAGMA table_info(logins)').all().map(column=>column.name)
  for (const [name,type] of [['email','TEXT'],['verified_at','INTEGER'],['removed_at','INTEGER']])
    if (!columns.includes(name)) catalog.exec(`ALTER TABLE logins ADD COLUMN ${name} ${type}`)
  // A removed person may open an account elsewhere with the same address.
  catalog.exec('CREATE UNIQUE INDEX IF NOT EXISTS login_email ON logins(email) WHERE removed_at IS NULL')
  const emailOwner = catalog.prepare('SELECT account_id FROM logins WHERE email=? AND removed_at IS NULL')
  const loginFor = catalog.prepare('SELECT account_id,username,email,verified_at,space FROM logins WHERE account_id=? AND removed_at IS NULL')
  function transaction(db, callback) {
    db.exec('BEGIN IMMEDIATE')
    try { const result = callback(); db.exec('COMMIT'); return result }
    catch (err) { db.exec('ROLLBACK'); throw err }
  }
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
  // Checks everything that can be checked before the address is confirmed.
  function check({email, teamName, code}) {
    if (code === null && (!teamName || teamName.length > 80)) return {error:'יש לבחור שם לצוות הראשון, עד 80 תווים.'}
    const digest = code === null ? null : codeHash(code)
    const invitation = digest && catalog.prepare(`SELECT space,team,digest IN (SELECT digest FROM team_codes) AS shared
      FROM invitations WHERE digest=? AND expires_at>?`).get(digest,time())
    if (digest && !invitation) return {error:invalidInvite}
    if (!invitation && catalog.prepare('SELECT count(DISTINCT space) AS n FROM logins').get().n >= limit)
      return {error:'כל מקומות הניסיון תפוסים כרגע. עדיין אפשר להצטרף לצוות קיים בהזמנה.'}
    if (emailOwner.get(email)) return {taken:true,error:'כבר קיים חשבון עם כתובת האימייל הזאת.'}
    if (invitation && open(invitation.space).prepare('SELECT 1 FROM accounts WHERE email=?').get(email))
      return {error:'היה לך חשבון בארגון הזה והוא הוסר. בקשו מהמנהל הראשי לשחזר אותו.'}
    return {digest, invitation}
  }
  return {
    check,
    session(hash) {
      if (!hash) return
      const row = catalog.prepare(`SELECT space,l.account_id FROM sessions s JOIN logins l USING(account_id)
        WHERE token_hash=? AND expires_at>? AND removed_at IS NULL`).get(hash,time())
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
      const row = catalog.prepare(`SELECT space,account_id FROM logins
        WHERE (username=? OR email=? OR account_id=?) AND removed_at IS NULL`)
        .get(identifier.toLowerCase(),identifier.toLowerCase(),identifier.toUpperCase())
      if (row) return open(row.space).prepare('SELECT id,salt,verifier FROM accounts WHERE id=?').get(row.account_id)
    },
    login: id => loginFor.get(id),
    // Returns nothing when one address has already received several links in the last hour.
    createLink(purpose, {account=null, address=null, payload=null}) {
      catalog.prepare('DELETE FROM account_links WHERE expires_at<=?').run(time())
      if (address && catalog.prepare('SELECT count(*) AS n FROM account_links WHERE address=? AND created_at>?')
        .get(address,time()-3600).n >= 3) return
      if (purpose === 'issued') catalog.prepare("DELETE FROM account_links WHERE account_id=? AND purpose='issued'").run(account)
      const token = randomBytes(32).toString('base64url')
      catalog.prepare('INSERT INTO account_links VALUES (?,?,?,?,?,?,?)')
        .run(codeHash(token),purpose,account,address,payload && JSON.stringify(payload),time(),time()+lifetimes[purpose])
      return token
    },
    findLink(token) {
      const row = catalog.prepare("SELECT * FROM account_links WHERE digest=? AND expires_at>? AND purpose<>'exists'").get(codeHash(token),time())
      return row && {...row, payload:JSON.parse(row.payload)}
    },
    // Only one caller can use a link.
    useLink(token) {
      const link = this.findLink(token)
      if (link && catalog.prepare('DELETE FROM account_links WHERE digest=?').run(link.digest).changes) return link
    },
    dropLink(token) {
      catalog.prepare('DELETE FROM account_links WHERE digest=?').run(codeHash(token))
    },
    recoverable: email => catalog.prepare('SELECT account_id FROM logins WHERE email=? AND verified_at IS NOT NULL AND removed_at IS NULL')
      .get(email)?.account_id,
    // A new password ends every session, disconnects AI assistants and cancels other links for the account.
    setPassword(id, salt, verifier) {
      const login = loginFor.get(id)
      if (!login) return false
      const db = open(login.space)
      transaction(db,()=>{
        db.prepare('UPDATE accounts SET salt=?,verifier=? WHERE id=?').run(salt,verifier,id)
        db.prepare('DELETE FROM assistant_keys WHERE account_id=?').run(id)
        db.prepare('DELETE FROM directory.sessions WHERE account_id=?').run(id)
        db.prepare('DELETE FROM directory.account_links WHERE account_id=?').run(id)
      })
      return true
    },
    setEmail(id, email, verified) {
      const login = loginFor.get(id), owner = emailOwner.get(email)
      if (!login) return 'החשבון אינו פעיל.'
      const db = open(login.space)
      if (owner && owner.account_id !== id || db.prepare('SELECT 1 FROM accounts WHERE email=? AND id<>?').get(email,id))
        return 'כבר קיים חשבון עם כתובת האימייל הזאת.'
      transaction(db,()=>{
        db.prepare('UPDATE accounts SET email=? WHERE id=?').run(email,id)
        db.prepare('UPDATE directory.logins SET email=?,verified_at=? WHERE account_id=?').run(email,verified?time():null,id)
        db.prepare('DELETE FROM directory.account_links WHERE account_id=?').run(id)
      })
    },
    // These two run inside the workspace transaction that removes or restores the person.
    removeLogin: space => id => {
      const db = open(space)
      db.prepare('DELETE FROM directory.sessions WHERE account_id=?').run(id)
      db.prepare('DELETE FROM directory.account_links WHERE account_id=?').run(id)
      db.prepare('UPDATE directory.logins SET removed_at=? WHERE account_id=?').run(time(),id)
    },
    restoreLogin: space => id => {
      const db = open(space)
      if (db.prepare(`SELECT 1 FROM directory.logins mine JOIN directory.logins other ON other.email=mine.email
          WHERE mine.account_id=? AND other.account_id<>mine.account_id AND other.removed_at IS NULL`).get(id))
        return 'כתובת האימייל של האדם כבר משמשת חשבון אחר, ולכן אי אפשר לשחזר את החשבון הזה.'
      db.prepare('UPDATE directory.logins SET removed_at=NULL WHERE account_id=?').run(id)
    },
    register({first, last, email, verified=false, teamName, code, samples, salt, verifier, today}) {
      const checked = check({email,teamName,code})
      if (checked.error) return checked
      const {digest, invitation} = checked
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
        // Usernames remain for older accounts. New accounts sign in by email, so theirs repeats the account ID.
        db.prepare('INSERT INTO directory.logins(account_id,username,space,email,verified_at) VALUES (?,?,?,?,?)')
          .run(id,id.toLowerCase(),space,email,verified?time():null)
        db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(id,email,first,last,salt,verifier)
        if (invitation) {
          db.prepare("INSERT INTO account_memberships VALUES (?,?,'employee')").run(id,invitation.team)
          db.prepare(`INSERT INTO account_membership_history(account_id,actor_id,to_team,to_role)
            SELECT ?,account_id,?,'employee' FROM workspace_owner ORDER BY position LIMIT 1`).run(id,invitation.team)
          if (invitation.shared) db.prepare('INSERT INTO directory.team_code_joins VALUES (?,?)').run(id,digest)
        } else {
          db.prepare('INSERT INTO workspace_owner(account_id) VALUES (?)').run(id)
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
      const joins = open(space).prepare(`SELECT a.id,trim(a.first_name||' '||a.last_name) AS name FROM directory.team_code_joins j
        JOIN accounts a ON a.id=j.account_id JOIN directory.logins l ON l.account_id=a.id
        WHERE digest=? AND removed_at IS NULL ORDER BY j.rowid`)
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
    assertReadable() {
      catalog.prepare('SELECT 1 FROM logins LIMIT 1').get()
    },
    close() {
      for (const db of spaces.values()) db.close()
      catalog.close()
    }
  }
}
