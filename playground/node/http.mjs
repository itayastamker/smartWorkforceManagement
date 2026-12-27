// There is no network here. The page hands each request to the handler of the server and gets the whole answer back.
let handler
export const authority='127.0.0.1:3014'

export default {
  createServer(given) {
    handler=given
    return {listening:true,address:()=>({port:3014}),on(){return this},listen(port,host,ready){ready?.();return this}}
  }
}

export function send({method='GET',url,headers={},body=new Uint8Array()}) {
  return new Promise((resolve,reject)=>{
    const answer={status:200,headers:new Map()}
    const set=(name,value)=>answer.headers.set(name.toLowerCase(),value)
    const req={method,url,headers:{host:authority,...method==='POST'?{origin:'http://'+authority}:{},...headers},
      async *[Symbol.asyncIterator](){if(body.length)yield body}}
    const closed=[]
    const res={
      headersSent:false,
      setHeader:set,
      once(event,listener){if(event==='close')closed.push(listener);return res},
      writeHead(status,more={}){
        answer.status=status
        for(const [name,value] of Object.entries(more))set(name,value)
        res.headersSent=true
        return res
      },
      end(content=''){
        res.headersSent=true
        resolve({...answer,body:typeof content==='string'?new TextEncoder().encode(content):new Uint8Array(content)})
        for(const listener of closed)setTimeout(listener,0)
        return res
      }
    }
    Promise.resolve(handler(req,res)).catch(reject)
  })
}
