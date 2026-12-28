// The people of a single workspace and their sessions. A person who was removed cannot sign in.
const present='NOT IN (SELECT account_id FROM account_removals WHERE restored_at IS NULL)'

export function accountStore(db) {
  const byName=db.prepare(`SELECT id,email,first_name,last_name,salt,verifier FROM accounts WHERE (email=? OR id=?) AND id ${present}`)
  const bySession=db.prepare(`SELECT a.id,a.email,a.first_name,a.last_name FROM account_sessions s JOIN accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.expires_at>? AND a.id ${present}`)
  const samples=db.prepare(`SELECT id,email,first_name,last_name FROM accounts
    WHERE lower(substr(email,instr(email,'@')+1))='example.test' AND id<>? AND id ${present} ORDER BY first_name,last_name,id`)
  return {
    find:name=>byName.get(name.toLowerCase(),name.toUpperCase()),
    signedIn:(hash,now)=>bySession.get(hash,now),
    // Accounts with made-up addresses, which the main manager may look at.
    samples:except=>samples.all(except),
    // Says whether the address was free.
    add:({id,email,first,last,salt,verifier})=>
      db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING').run(id,email,first,last,salt,verifier).changes===1,
    startSession(hash,id,now,expires) {
      db.prepare('DELETE FROM account_sessions WHERE expires_at<=?').run(now)
      db.prepare('INSERT INTO account_sessions VALUES (?,?,?)').run(hash,id,expires)
    },
    endSession:hash=>db.prepare('DELETE FROM account_sessions WHERE token_hash=?').run(hash)
  }
}
