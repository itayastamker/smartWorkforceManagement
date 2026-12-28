// The page around the site. It shows each answer of the server in a frame and turns links and forms into requests to it.
import css from '../src/account.css'
import themeScript from '../src/theme.mjs?text'
import pickerScript from './page.mjs?bundled'

// Only a name, so that addresses inside the pages have the usual form. Nothing is ever sent there.
const site='https://playground.invalid'
const stage=document.getElementById('stage'),notice=document.getElementById('notice'),bar=document.getElementById('progress')
const roles=document.querySelectorAll('[data-role]')
const embedded=id=>document.getElementById(id).textContent
const blob=(content,type)=>URL.createObjectURL(new Blob([content],{type}))
const parts=[
  [/<link rel="preload"[^>]*>/,''],
  [/\/account\.css[^"]*/,blob(css,'text/css')],
  ['/theme.mjs',blob(themeScript,'text/javascript')],
  ['/workspace-pickers.mjs',blob(pickerScript,'text/javascript')]
]

let server,wasm,visit=0,requests=0,frame=null,at=null,step=0
const waiting=new Map(),scrolls=new Map()

function say(text,again=false) {
  notice.hidden=!text
  notice.querySelector('p').textContent=text||''
  notice.querySelector('.wait').hidden=again
  notice.querySelector('button').hidden=!again
}
const tooOld='ההדגמה לא נפתחה בדפדפן הזה. כדאי לעדכן אותו, או לפתוח את הקישור ב־Chrome, ב־Edge או ב־Safari.'

async function start() {
  server?.terminate()
  waiting.clear()
  frame?.remove()
  frame=at=null
  step=0
  scrolls.clear()
  mark(null)
  say('מכינים נתוני הדגמה רק בשבילך. זה לוקח כמה שניות.')
  try{
    wasm??=await WebAssembly.compile(Uint8Array.from(atob(embedded('sqlite')),char=>char.charCodeAt(0)))
    server=new Worker(blob(embedded('server'),'text/javascript'))
    await new Promise((resolve,reject)=>{
      server.onerror=event=>reject(Error(event.message||'The worker did not start'))
      server.onmessage=({data})=>{
        if(data.ready)return resolve()
        const job=waiting.get(data.id)
        waiting.delete(data.id)
        if(data.error)job?.reject(Error(data.error))
        else job?.resolve(data.answer)
      }
      server.postMessage({wasm,checks:embedded('checks')})
    })
    await go({url:'/overview',enter:'owner',replace:true})
    say('')
  }catch(error){
    console.error(error)
    say(tooOld,true)
  }
}
const ask=(request,enter)=>new Promise((resolve,reject)=>{
  waiting.set(++requests,{resolve,reject})
  server.postMessage({id:requests,request,enter})
})
const pathOf=address=>{const {pathname,search,hash}=new URL(address,site+(at||'/'));return pathname+search+hash}
const withoutHash=path=>path.replace(/#.*/s,'')
function mark(role) {
  for(const button of roles)button.setAttribute('aria-pressed',String(button.dataset.role===role))
}

// Opens a page. Only the last one asked for is shown.
async function go({url,method='GET',headers,body,enter,replace=false,scroll=0}) {
  const mine=++visit,path=pathOf(url)
  bar.hidden=false
  try{
    const answer=await ask({url:method==='POST'?path:withoutHash(path),method,headers,body},enter)
    if(mine!==visit)return
    mark(answer.role)
    if(!answer.type.startsWith('text/html'))throw Error(`${method} ${path}: ${answer.status}`)
    const arrived=answer.redirected?answer.url:path
    // The answer to a form has no address of its own, so going back or forward skips it.
    const shown=method==='POST'&&!answer.redirected?at:arrived
    leave(!replace&&shown!==at,shown)
    at=shown
    await show(answer.body,arrived,scroll,()=>mine===visit)
  }catch(error){
    if(mine!==visit)return
    if(!frame)throw error
    console.error(error)
    alertLine('הפעולה לא הצליחה. אפשר לנסות שוב, או להתחיל מחדש.')
  }finally{if(mine===visit)bar.hidden=true}
}
// Notes how far down the old page was, and puts the new one in the history of the browser. Going back or forward has
// already moved there.
function leave(forward,path) {
  if(frame)scrolls.set(step,frame.contentWindow.scrollY)
  step=forward?step+1:history.state?.step||0
  history[forward?'pushState':'replaceState']({step,path},'')
}
let alertTimer
function alertLine(text) {
  const line=document.getElementById('alert')
  line.textContent=text
  line.hidden=false
  clearTimeout(alertTimer)
  alertTimer=setTimeout(()=>{line.hidden=true},6000)
}

function show(html,path,scroll,current) {
  for(const [from,to] of parts)html=html.replace(from,to)
  const next=document.createElement('iframe')
  next.title='האתר'
  next.className='coming'
  next.place=placeOf(path,()=>next.isConnected)
  next.srcdoc=html.replace('<head>',`<head><base href="${site}">`)
  return new Promise(resolve=>{
    next.addEventListener('load',()=>{
      if(!current()){next.remove();return resolve()}
      const view=next.contentWindow,page=view.document
      view.addEventListener('click',onClick)
      view.addEventListener('submit',onSubmit)
      document.title=page.title
      const old=frame
      frame=next
      next.className=''
      old?.remove()
      const spot=path.includes('#')&&page.getElementById(decodeURIComponent(path.slice(path.indexOf('#')+1)))
      if(scroll)view.scrollTo(0,scroll)
      else if(spot&&!view.scrollY)spot.scrollIntoView()
      view.focus()
      resolve()
    },{once:true})
    stage.append(next)
  })
}

// What the script of a page gets instead of the browser's own location, history and fetch.
function placeOf(path,alive) {
  let own=path
  // A page that was already left may still be finishing something.
  const open=request=>{if(alive())go(request)}
  const move=(address,forward)=>{
    if(!alive())return
    own=pathOf(address)
    at=own
    leave(forward,own)
  }
  const url=()=>new URL(own,site)
  return {
    location:{
      get href(){return url().href},get pathname(){return url().pathname},get search(){return url().search},get hash(){return url().hash},
      assign(address){open({url:address})},
      replace(address){open({url:address,replace:true})},
      reload(){open({url:own,replace:true,scroll:frame?.contentWindow.scrollY})}
    },
    history:{
      replaceState(state,title,address){move(address,false)},
      pushState(state,title,address){move(address,true)}
    },
    async fetch(address) {
      const answer=await ask({url:withoutHash(pathOf(address))})
      const response=new Response(answer.body,{status:answer.status,headers:answer.headers})
      Object.defineProperty(response,'redirected',{value:answer.redirected})
      return response
    }
  }
}

function onClick(event) {
  const link=event.target.closest?.('a[href]')
  if(!link||event.defaultPrevented||event.button)return
  const url=new URL(link.href)
  if(url.origin!==site){
    link.target='_blank'
    link.rel='noopener'
    return
  }
  event.preventDefault()
  const path=url.pathname+url.search+url.hash
  if(url.hash&&withoutHash(path)===withoutHash(at))return frame.contentDocument.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView()
  go({url:path})
}
async function onSubmit(event) {
  if(event.defaultPrevented)return
  event.preventDefault()
  const {target:form,submitter}=event
  const url=new URL(submitter?.getAttribute('formaction')||form.getAttribute('action')||at,site+at)
  const fields=new FormData(form,submitter)
  if(form.method==='dialog')return form.closest('dialog')?.close(submitter?.value)
  if(form.method!=='post'){
    url.search=String(new URLSearchParams(fields))
    return go({url:url.href})
  }
  const request=new Response(form.enctype==='multipart/form-data'?fields:new URLSearchParams(fields))
  await go({url:url.href,method:'POST',headers:{'content-type':request.headers.get('content-type')},body:new Uint8Array(await request.arrayBuffer())})
  // Still here after an error, so the form can be sent again.
  delete form.dataset.sent
}

addEventListener('popstate',({state})=>{
  if(state&&frame)go({url:state.path,replace:true,scroll:scrolls.get(state.step)})
})
for(const button of roles)button.addEventListener('click',()=>{if(frame)go({url:'/overview',enter:button.dataset.role})})
for(const button of document.querySelectorAll('[data-reset]'))button.addEventListener('click',start)
start()
