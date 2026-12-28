import { answerMessage } from '../assistant-protocol.mjs'
import { instructions } from '../assistant-tools.mjs'

// The address that an AI assistant uses.
export function assistantEndpoint({origin, assistantKey, assistant}) {
  // One message from an assistant that holds a key of this workspace.
  const calls=new Map()

  async function serveAssistant(req,res,key) {
    const holder=assistantKey?.use(key.hash)
    if(!holder)return res.writeHead(401,{'WWW-Authenticate':'Bearer'}).end()
    const minute=Math.floor(Date.now()/60000),used=calls.get(holder.id)
    calls.set(holder.id,used?.minute===minute?{minute,count:used.count+1}:{minute,count:1})
    if(calls.get(holder.id).count>120)return res.writeHead(429,{'Retry-After':'60'}).end()
    const chunks=[]
    let size=0
    for await(const chunk of req){size+=chunk.length;if(size>64*1024)return res.writeHead(413).end();chunks.push(chunk)}
    let message
    try{message=JSON.parse(Buffer.concat(chunks).toString('utf8'))}
    catch{message=null}
    const site=`${origin?'https':'http'}://${req.headers.host}`,mayPrepare=holder.may_prepare===1
    const {status,body}=await answerMessage(message,req.headers,{instructions,tools:{list:()=>assistant.list(mayPrepare),call:(name,args)=>assistant.call(holder.account_id,mayPrepare,site,name,args)}})
    if(!body)return res.writeHead(status).end()
    res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(body))
  }

  return {serveAssistant}
}
