// Signing in, opening an account, joining a team and choosing a new password.
import { randomBytes } from 'node:crypto'
import { log } from '../log.mjs'
import { hashPassword, matches, passwordError } from '../passwords.mjs'
import { validEmail } from '../pilot.mjs'
import { calendarPeriod } from '../workspace-calendar.mjs'
import { redirect } from './sessions.mjs'

export function signInRoutes({pilot,accounts,mailer,mailLink,attempts:{rateLimited,forgetAttempt},turnToSave,planFor,respond,startSession}) {
  // Signs in a new member. A short plan is ready at once. A longer one goes on while the new member looks around.
  async function welcome(res,{id,joined}) {
    if(joined)await Promise.race([planFor(joined),new Promise(resolve=>setTimeout(resolve,700))])
    await turnToSave()
    return startSession(res,id)
  }
  // A link from an email or from the main manager.
  async function followLink(res,view,data,password) {
    const token=data.get('token')||'',link=pilot.findLink(token)
    if(!link)return respond(res,400,view,'',null,null)
    if(link.purpose==='signup'){
      if(!pilot.useLink(token))return respond(res,400,view,'',null,null)
      const {code,...details}=link.payload
      await turnToSave()
      const result=pilot.register({...details,code,verified:true,today:calendarPeriod().current.toISOString().slice(0,10)})
      return result.error?respond(res,400,code===null?'register':'join',result.error):welcome(res,result)
    }
    if(link.purpose==='email'){
      const error=pilot.useLink(token)?pilot.setEmail(link.account_id,link.payload.email,true):'הקישור אינו תקף.'
      return error?respond(res,400,'login',error):redirect(res,'/account?saved=email')
    }
    const error=passwordError(password)
    if(error)return respond(res,400,view,error,null,{...link,token})
    const {salt,verifier}=await hashPassword(password)
    if(!pilot.useLink(token)||!pilot.setPassword(link.account_id,salt,verifier))return respond(res,400,view,'',null,null)
    return startSession(res,link.account_id)
  }
  // A new workspace, or a new member of a team. "retry" fills the form again after a mistake.
  async function joinPilot(req,res,{path,view,data,key,password,retry}) {
    const first=data.get('firstName')?.trim(),last=data.get('lastName')?.trim()
    const invalid=!first||!last||first.length>60||last.length>60||!validEmail(key)?'יש למלא שם פרטי, שם משפחה וכתובת אימייל תקינה.':passwordError(password)
    if(invalid)return respond(res,400,view,invalid,null,retry)
    const details={first,last,email:key,...await hashPassword(password),teamName:data.get('teamName')?.trim(),
      code:path==='/join'?data.get('code')||'':null,samples:data.has('samples')}
    if(mailer){
      const checked=pilot.check(details)
      if(checked.error&&!checked.taken)return respond(res,400,view,checked.error,null,retry)
      try{await mailLink(req,checked.taken?'exists':'signup',{address:key,payload:checked.taken?null:details})}
      catch(error){
        log.failure('Mail failed',error)
        return respond(res,502,view,'לא הצלחנו לשלוח את האימייל. נסו שוב בעוד כמה דקות.',null,retry)
      }
      return respond(res,200,'sent')
    }
    await turnToSave()
    const result=pilot.register({...details,today:calendarPeriod().current.toISOString().slice(0,10)})
    if(result.error)return respond(res,400,view,result.error,null,retry)
    if(path==='/join')forgetAttempt(key)
    return welcome(res,result)
  }
  async function register(res,view,data,password) {
    const first=data.get('firstName')?.trim(),last=data.get('lastName')?.trim(),email=data.get('email')?.trim().toLowerCase()
    if(!first||!last||first.length>60||last.length>60||!email||email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<12||password.length>128)
      return respond(res,400,view,'יש למלא שם, אימייל תקין וסיסמה של 12 תווים לפחות.')
    const id='W-'+randomBytes(8).toString('hex').toUpperCase()
    const {salt,verifier}=await hashPassword(password)
    if(!accounts.add({id,email,first,last,salt,verifier}))return respond(res,409,view,'לא ניתן ליצור חשבון עם האימייל הזה.')
    return startSession(res,id)
  }
  return async function signIn(req,res,{path,view,data}) {
    const password=data.get('password')||''
    if(pilot&&path==='/link')return followLink(res,view,data,password)
    const key=(data.get(path==='/login'?'identifier':'email')||'').trim().toLowerCase()
    // Preserve only non-secret fields, never the password or invitation code.
    const retry=pilot && ['/register','/join'].includes(path) ? {
      firstName:(data.get('firstName')||'').slice(0,60), lastName:(data.get('lastName')||'').slice(0,60),
      email:key.slice(0,254), teamName:(data.get('teamName')||'').slice(0,80), samples:data.has('samples')
    } : null
    if(rateLimited(key)){
      res.setHeader('Retry-After','60')
      return respond(res,429,view,'בוצעו יותר מדי ניסיונות. נסו שוב בעוד דקה.',null,retry)
    }
    if(path==='/forgot'){
      if(!mailer)return respond(res,400,view)
      const id=validEmail(key)&&pilot.recoverable(key)
      // Not awaited, so the response time does not reveal whether the account exists.
      if(id)mailLink(req,'reset',{account:id,address:key}).catch(error=>log.failure('Mail failed',error))
      return respond(res,200,'sent')
    }
    if(pilot&&(path==='/register'||path==='/join'))return joinPilot(req,res,{path,view,data,key,password,retry})
    if(path==='/register')return register(res,view,data,password)
    const identifier=data.get('identifier')?.trim()||''
    const candidate=identifier.length<=254&&(pilot?pilot.lookup(identifier):accounts.find(identifier))
    if(!await matches(password,candidate))return respond(res,401,view,'פרטי ההתחברות שגויים.')
    forgetAttempt(key)
    return startSession(res,candidate.id)
  }
}
