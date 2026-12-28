#!/usr/bin/env node
// Connects an AI app on this computer to the site. The app starts this file and talks to it over stdin and stdout, and
// every message goes to the site as it is. It keeps nothing and decides nothing. It runs alone, inside the package that
// the site offers, so it must not import other files of the project.
import { createInterface } from 'node:readline'

const site=(process.env.WORKFORCE_URL||'http://127.0.0.1:3014').replace(/\/+$/,''),key=(process.env.WORKFORCE_KEY||'').trim()
// An app gives up on a server that does not answer at the start, so the first messages wait for a site that is just starting.
const patience=Number(process.env.WORKFORCE_WAIT_MS||40000),first=new Set(['initialize','server/discover','tools/list'])
const field='io.modelcontextprotocol/protocolVersion'
let version='2025-11-25'

const write=message=>process.stdout.write(JSON.stringify(message)+'\n')
const fail=(message,text)=>message.id!==undefined&&write(message.method==='tools/call'?
  {jsonrpc:'2.0',id:message.id,result:{...message.params?._meta?.[field]?{resultType:'complete'}:{},content:[{type:'text',text}],isError:true}}:{jsonrpc:'2.0',id:message.id,error:{code:-32000,message:text}})

async function forward(message) {
  const modern=message.params?._meta?.[field],started=Date.now()
  const headers={'content-type':'application/json',accept:'application/json, text/event-stream',authorization:'Bearer '+key,'mcp-protocol-version':modern||version,
    ...modern?{'mcp-method':message.method}:{},...modern&&message.params.name?{'mcp-name':`=?base64?${Buffer.from(String(message.params.name)).toString('base64')}?=`}:{}}
  for(;;){
    let response
    try{response=await fetch(site+'/mcp',{method:'POST',headers,body:JSON.stringify(message),redirect:'error'})}
    catch{
      if(first.has(message.method)&&Date.now()-started<patience){
        await new Promise(resolve=>setTimeout(resolve,1000))
        continue
      }
      return fail(message,`האתר לא פועל בכתובת ${site}. צריך להפעיל אותו ולנסות שוב.`)
    }
    if(response.status===202)return
    if(response.status===401)return fail(message,'המפתח לא תקף או שפג תוקפו. צריך ליצור מפתח חדש באתר, במסך ״עוזר AI״, ולהזין אותו בהגדרות ההרחבה.')
    const answer=await response.json().catch(()=>null)
    if(answer?.jsonrpc!=='2.0')return fail(message,response.status===429?'יותר מדי פניות. אפשר לנסות שוב בעוד דקה.':`האתר החזיר תשובה לא צפויה (${response.status}).`)
    if(message.method==='initialize'&&answer.result?.protocolVersion)version=answer.result.protocolVersion
    if(message.id!==undefined)write(answer)
    return
  }
}

createInterface({input:process.stdin}).on('line',line=>{
  if(!line.trim())return
  let message
  try{message=JSON.parse(line)}
  catch{return write({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})}
  forward(message).catch(error=>fail(message,'החיבור לאתר נכשל: '+error.message))
})
