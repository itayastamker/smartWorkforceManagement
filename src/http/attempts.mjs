// Limits attempts to sign in within a minute: 12 for one name, and "most" for everyone together.
export function attemptLimit(most,clock=Date.now) {
  const attempts=new Map(),now=()=>Math.floor(clock()/1000)
  let windowStart=now(),total=0
  return {
    rateLimited(key) {
      if(now()-windowStart>=60){attempts.clear();windowStart=now();total=0}
      if(++total>most)return true
      const count=(attempts.get(key)||0)+1
      attempts.set(key,count)
      return count>12
    },
    // Only failures count. A whole team may sign in or join within a minute.
    forgetAttempt(key) {
      if(!attempts.has(key))return
      total--
      attempts.set(key,attempts.get(key)-1)
    }
  }
}
