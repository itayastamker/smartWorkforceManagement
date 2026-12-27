// Runs the real server inside a worker of the visitor's browser, on a database that exists only there.
import './older.mjs'
import { given } from './given.mjs'
import { send } from './node/http.mjs'
import { openAccountDatabase } from '../src/account-db.mjs'
import { addDemoData } from '../src/demo-data.mjs'
import { demoAccounts } from '../src/demo-accounts.mjs'

await given
Object.assign(process.env,{ACCOUNT_DEMO:'1',ACCOUNT_ASSISTANT:'0',ACCOUNT_DB:'/playground.sqlite',ACCOUNT_PORT:'3014'})
addDemoData(openAccountDatabase())
await import('../src/account-server.mjs')

const form=fields=>({method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new TextEncoder().encode(String(new URLSearchParams(fields)))})
const signedIn=new Map()
let cookies=new Map(),role=null

async function ask(request) {
  // Someone else may be chosen before this answer comes.
  const jar=cookies
  const answer=await send({...request,headers:{...request.headers,cookie:[...jar].map(pair=>pair.join('=')).join('; ')}})
  for(const line of [answer.headers.get('set-cookie')||[]].flat()){
    const [,name,value]=/^([^=]+)=([^;]*)/.exec(line)
    if(/max-age=0\b/i.test(line))jar.delete(name)
    else jar.set(name,value)
  }
  return answer
}
async function enter(key) {
  cookies=signedIn.get(key)||new Map()
  signedIn.set(key,cookies)
  // The main manager may have been looking at someone else's account.
  cookies.delete('workforce_preview')
  role=key
  if(cookies.has('workforce_session'))return
  const {email,password}=demoAccounts.find(account=>account.key===key)
  await ask({url:'/login',...form({identifier:email,password})})
}
// Follows redirects like a browser, and says where it arrived.
async function open(request) {
  let {url}=request,answer=await ask(request),redirected=false
  if(request.method==='POST'&&url==='/login'&&answer.status===303){
    const identifier=new URLSearchParams(new TextDecoder().decode(request.body)).get('identifier')
    role=demoAccounts.find(account=>account.email===identifier)?.key||null
    if(role)signedIn.set(role,cookies)
  }
  if(url==='/logout'){
    signedIn.delete(role)
    cookies=new Map()
    role=null
  }
  for(let step=0;step<5&&answer.status>=300&&answer.status<400;step++){
    const hash=url.includes('#')?url.slice(url.indexOf('#')):''
    url=answer.headers.get('location')
    if(!url.includes('#'))url+=hash
    redirected=true
    answer=await ask({url:url.replace(/#.*/s,'')})
  }
  const type=answer.headers.get('content-type')||''
  let {body}=answer
  if(type.startsWith('text/html'))body=await withPhotos(new TextDecoder().decode(body))
  return {url,redirected,status:answer.status,headers:[...answer.headers],type,body,role}
}
async function withPhotos(html) {
  const found=new Set(html.match(/\/profile\/photo\?id=[^"&]+/g))
  for(const url of found){
    const {status,headers,body}=await ask({url})
    if(status===200)html=html.replaceAll(url,`data:${headers.get('content-type')};base64,${Buffer.from(body).toString('base64')}`)
  }
  return html
}

globalThis.addEventListener('message',async({data:{id,enter:key,request}})=>{
  try{
    if(key)await enter(key)
    postMessage({id,answer:await open(request)})
  }catch(error){
    postMessage({id,error:String(error?.stack||error)})
  }
})
postMessage({ready:true})
