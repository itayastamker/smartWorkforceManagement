// The first message to a worker brings what it needs to start: the compiled SQLite, and the code of the leave checks.
// The next ones can come before it is ready, so they are kept until someone listens.
const early=[]
let start,listener=message=>early.push(message)
export const given=new Promise(resolve=>{start=resolve})
export function listen(next) {
  listener=next
  for(const message of early.splice(0))next(message)
}
globalThis.addEventListener('message',({data})=>{
  if(!start)return listener(data)
  start(data)
  start=null
})
