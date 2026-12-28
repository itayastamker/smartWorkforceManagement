// Who is signed in. A session is a random cookie, and only its hash is kept.
import { createHash, randomBytes } from 'node:crypto'

export const lifetime=8*60*60
const now=()=>Math.floor(Date.now()/1000)
const tokenHash=token=>createHash('sha256').update(token).digest('hex')
// The hash of the session cookie of a request, if it has one.
export function sessionHashOf(req) {
  const token=/(?:^|;\s*)workforce_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'')?.[1]
  return token&&tokenHash(token)
}
export const previewIdOf=req=>/(?:^|;\s*)workforce_preview=(W-[A-F0-9]{16})(?:;|$)/.exec(req.headers.cookie||'')?.[1]
export const previewCookie=(id,age)=>`workforce_preview=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}`

// "accounts" holds the people of a single workspace. A pilot keeps its sessions in a directory of all workspaces.
export function sessions({origin,pilot,accounts}) {
  const cookie=(token,age)=>`workforce_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${origin?'; Secure':''}`
  return {
    person(hash,session) {
      return pilot?session&&{...session.user,space:session.space}:hash&&accounts.signedIn(hash,now())
    },
    // Opens a session for this person and sends them on.
    start(res,id,location='/overview') {
      const token=randomBytes(32).toString('base64url')
      if(pilot){
        pilot.startSession(tokenHash(token),id,now()+lifetime)
        res.setHeader('Set-Cookie',cookie(token,lifetime))
      }else{
        accounts.startSession(tokenHash(token),id,now(),now()+lifetime)
        res.setHeader('Set-Cookie',[cookie(token,lifetime),previewCookie('',0)])
      }
      redirect(res,location)
    },
    end(res,hash) {
      if(hash)pilot?pilot.logout(hash):accounts.endSession(hash)
      res.setHeader('Set-Cookie',pilot?cookie('',0):[cookie('',0),previewCookie('',0)])
      redirect(res,'/login')
    }
  }
}
export function redirect(res,location) {
  res.writeHead(303,{Location:location}).end()
}
