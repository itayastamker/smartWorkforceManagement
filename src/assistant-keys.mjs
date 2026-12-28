// Keys that connect an AI assistant to one account. A key is shown once and only its hash is kept.
import { createHash, randomBytes } from 'node:crypto'

const lifetime=90*86400000,mostKeys=5
const shape=/^wf_(?:([0-9a-f]{32})_)?([A-Za-z0-9_-]{43})$/
const hashOf=token=>createHash('sha256').update(token).digest('hex')

// The key in an Authorization header, with the pilot workspace that it belongs to.
export function readKey(header) {
  const token=/^Bearer (\S+)$/i.exec(header||'')?.[1],match=token&&shape.exec(token)
  return match?{hash:hashOf(token),space:match[1]||null}:null
}

export function assistantKeys(db) {
  return {
    list:account=>db.prepare('SELECT id,label,may_prepare,expires_at,created_at,last_used_at FROM assistant_keys WHERE account_id=? AND expires_at>? ORDER BY id DESC').all(account,Date.now()),
    // Returns {token}, or {error}.
    create(account,label,mayPrepare,space=null) {
      const name=label.trim()||'Claude'
      if(name.length>40)return {error:'שם החיבור יכול לכלול עד 40 תווים.'}
      db.prepare('DELETE FROM assistant_keys WHERE expires_at<=?').run(Date.now())
      if(this.list(account).length>=mostKeys)return {error:`אפשר להחזיק עד ${mostKeys} חיבורים. נתקו חיבור שלא בשימוש.`}
      const token=`wf_${space?space+'_':''}${randomBytes(32).toString('base64url')}`
      db.prepare('INSERT INTO assistant_keys(account_id,token_hash,label,may_prepare,expires_at) VALUES (?,?,?,?,?)').run(account,hashOf(token),name,Number(mayPrepare),Date.now()+lifetime)
      return {token}
    },
    revoke:(account,id)=>db.prepare('DELETE FROM assistant_keys WHERE id=? AND account_id=?').run(Number(id)||0,account).changes===1,
    use(hash) {
      return db.prepare('UPDATE assistant_keys SET last_used_at=CURRENT_TIMESTAMP WHERE token_hash=? AND expires_at>? RETURNING id,account_id,may_prepare').get(hash,Date.now())
    }
  }
}
