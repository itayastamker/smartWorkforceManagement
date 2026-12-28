// One line for each event, on the error stream. What people typed, their names, addresses, codes and keys never get here:
// callers pass short fixed texts and technical fields, and an error is reduced to its kind, a safe reason and its place in the code.
export const levels=['debug','info','warn','error','silent']
export const formats=['text','json']

const secretLike=/[\w.+-]+@[\w.-]+|W-[A-F0-9]{16}|[\w-]{20,}|\d{5,}/g
// Reasons of the database and of this code are in English. A Hebrew one may quote what someone typed, and so does a parsing error.
function reasonOf(error) {
  const text=String(error?.message??'')
  if(!text||error instanceof SyntaxError||/[^\x20-\x7e]/.test(text))return
  return text.replace(/(["'`]).*?\1/g,'"…"').replace(secretLike,'…').slice(0,200)
}
// Up to five places inside this project, without the folder that it is installed in. The folder can hold a user's name.
function placesOf(error) {
  const frames=[...String(error?.stack??'').matchAll(/^\s+at (?:(.+?) \()?(?:file:\/\/)?[^()\n]*?((?:src|playground|scripts)[\\/][\w./\\-]+:\d+):\d+\)?$/gm)]
  return frames.slice(0,5).map(([,name,place])=>(name?name+' ':'')+place.replaceAll('\\','/'))
}
export function describeError(error) {
  const reason=reasonOf(error),at=placesOf(error)
  return {error:String(error?.code||error?.name||'Error'),...reason?{reason}:{},...at.length?{at}:{}}
}

const plain=value=>{
  const text=Array.isArray(value)?value.join(' < '):String(value)
  return /^[\w./:%-]+$/.test(text)?text:JSON.stringify(text)
}
export function createLog({level='info',format='text',write=line=>console.error(line),clock=Date.now}={}) {
  let least=levels.indexOf(level),shape=format
  const line=name=>(event,fields={})=>{
    if(levels.indexOf(name)<least)return
    const time=new Date(clock()).toISOString(),kept=Object.entries(fields).filter(([,value])=>value!==undefined)
    write(shape==='json'?JSON.stringify({time,level:name,event,...Object.fromEntries(kept)})
      :[time,name.toUpperCase().padEnd(5),event,...kept.map(([key,value])=>key+'='+plain(value))].join(' '))
  }
  const log={
    debug:line('debug'),info:line('info'),warn:line('warn'),error:line('error'),
    // Something that broke, with the place in the code.
    failure:(event,error,fields={})=>log.error(event,{...fields,...describeError(error)}),
    configure(given){
      least=levels.indexOf(given.level)
      shape=given.format
    }
  }
  return log
}
// The log of this process. The server sets its level and format when it starts.
export const log=createLog()
