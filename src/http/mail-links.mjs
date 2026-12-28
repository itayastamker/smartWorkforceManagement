// Links for confirming an address and choosing a new password, sent by email.
import { messages } from '../mailer.mjs'

export function mailLinks({origin,pilot,mailer}) {
  const linkUrl=(req,token)=>`${origin?.origin||'http://'+req.headers.host}/link?token=${token}`
  // Too many links to one address are skipped silently, so the reply does not reveal who has an account.
  async function mailLink(req,purpose,details) {
    const token=pilot.createLink(purpose,details)
    if(!token)return
    try{await mailer(details.address,...messages[purpose],purpose==='exists'?null:linkUrl(req,token))}
    catch(error){pilot.dropLink(token);throw error}
  }
  return {linkUrl,mailLink}
}
