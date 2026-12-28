// Passwords are kept only as scrypt hashes with a salt of their own.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive=promisify(scrypt),dummySalt=randomBytes(16).toString('hex')

export const passwordError=password=>password.length<12||password.length>128?'הסיסמה צריכה לכלול 12 עד 128 תווים.':''
export async function hashPassword(password) {
  const salt=randomBytes(16).toString('hex')
  return {salt,verifier:(await derive(password,salt,64)).toString('hex')}
}
// Takes as long for an account that does not exist, so the time does not reveal who has one.
export async function matches(password,candidate) {
  const validLength=password.length>0&&password.length<=128
  const actual=await derive(validLength?password:'',candidate?.salt||dummySalt,64)
  const expected=candidate?Buffer.from(candidate.verifier,'hex'):Buffer.alloc(64)
  return timingSafeEqual(actual,expected)&&Boolean(candidate)&&validLength
}
