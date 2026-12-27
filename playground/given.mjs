// The first message to a worker brings what it needs to start: the compiled SQLite, and the code of the leave checks.
export const given=new Promise(resolve=>globalThis.addEventListener('message',({data})=>resolve(data),{once:true}))
