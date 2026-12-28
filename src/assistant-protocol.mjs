// The Model Context Protocol, as far as a server with tools needs it. Current clients describe themselves in every request
// (2026-07-28), and earlier ones start with "initialize". Both are answered without keeping anything between requests.
const modern=['2026-07-28'],legacy=['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
const field=name=>'io.modelcontextprotocol/'+name
const server={name:'smart-workforce',title:'מערכת ניהול כוח אדם',version:'1.0.0'}
const failure=(id,code,message,data)=>({jsonrpc:'2.0',id:id??null,error:{code,message,...data?{data}:{}}})
const decoded=value=>{
  const match=/^=\?base64\?(.*)\?=$/.exec(value||'')
  return match?Buffer.from(match[1],'base64').toString('utf8'):value
}

// Returns {status, body} for one message. "tools" has list() and call(name, arguments).
export async function answerMessage(message,headers,{instructions,tools}) {
  if(!message||typeof message!=='object'||Array.isArray(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string')
    return {status:400,body:failure(null,-32600,'Invalid request')}
  const {id,method}=message,params=message.params&&typeof message.params==='object'?message.params:{}
  if(id===undefined)return {status:202}
  if(typeof id!=='string'&&typeof id!=='number')return {status:400,body:failure(null,-32600,'Invalid request id')}
  const meta=params._meta&&typeof params._meta==='object'?params._meta:{},version=meta[field('protocolVersion')],current=version!==undefined
  if(current){
    if(headers['mcp-protocol-version']!==version||headers['mcp-method']!==method||method==='tools/call'&&decoded(headers['mcp-name'])!==params.name)
      return {status:400,body:failure(id,-32020,'Header mismatch: the headers do not match the body')}
    if(!modern.includes(version))return {status:400,body:failure(id,-32022,'Unsupported protocol version',{supported:[...modern,...legacy],requested:version})}
  }
  // What a key may do can change at any time, so nothing is cached by anyone.
  const cached={ttlMs:0,cacheScope:'private'}
  const complete=(result,more={})=>({status:200,body:{jsonrpc:'2.0',id,result:current?{resultType:'complete',...result,...more,_meta:{[field('serverInfo')]:server}}:result}})
  if(method==='server/discover'&&current)return complete({supportedVersions:[...modern,...legacy],capabilities:{tools:{}},instructions},cached)
  if(method==='initialize'&&!current)return complete({protocolVersion:legacy.includes(params.protocolVersion)?params.protocolVersion:legacy[0],capabilities:{tools:{}},serverInfo:server,instructions})
  if(method==='ping'&&!current)return complete({})
  if(method==='tools/list')return complete({tools:tools.list()},cached)
  if(method==='tools/call'){
    const result=await tools.call(params.name,params.arguments)
    return result?complete(result):{status:current?400:200,body:failure(id,-32602,'Unknown tool')}
  }
  return {status:current?404:200,body:failure(id,-32601,'Method not found')}
}
