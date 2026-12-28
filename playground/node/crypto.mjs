import { sha256, sha512 } from '@noble/hashes/sha2.js'

const bytes=value=>typeof value==='string'?new TextEncoder().encode(value):value
const urlSafe=text=>text.replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
function encoded(value) {
  const buffer=Buffer.from(value),plain=buffer.toString.bind(buffer)
  buffer.toString=(encoding,...range)=>encoding==='base64url'?urlSafe(plain('base64',...range)):plain(encoding,...range)
  return buffer
}
export const randomBytes=size=>encoded(crypto.getRandomValues(new Uint8Array(size)))
export function createHash(name) {
  if(name!=='sha256')throw Error('Unsupported hash: '+name)
  const hash=sha256.create()
  return {
    update(value){hash.update(bytes(value));return this},
    digest(encoding){const result=encoded(hash.digest());return encoding?result.toString(encoding):result}
  }
}
// The real site uses scrypt, which is slow on purpose. Here the only passwords are the published demo ones, and they
// never leave the visitor's own memory, so a quick hash keeps the opening short.
export const scryptSync=(password,salt)=>Buffer.from(sha512(bytes(password+'\0'+salt)))
export const scrypt=(password,salt,size,done)=>done(null,scryptSync(password,salt))
export const timingSafeEqual=(a,b)=>a.length===b.length&&a.every((value,index)=>value===b[index])
