import http from 'node:http'
import {openStore,transitions} from './store.mjs'

const store=openStore(process.env.DEMO_DB || 'workforce-demo.sqlite')
const port=Number(process.env.PORT || 3000)
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const hidden=(name,value)=>`<input type="hidden" name="${name}" value="${esc(value)}">`
const fmt=s=>esc(s.replace('T',' · '))
const css=`*{box-sizing:border-box}body{margin:0;background:#f4f6f4;color:#193630;font:16px/1.5 system-ui}main{max-width:980px;margin:auto;padding:28px 20px}header,nav,.bar,article{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}header{border-bottom:1px solid #c7d4cc;padding-bottom:18px}h1{font:clamp(2.3rem,6vw,4rem)/1 Georgia;margin:28px 0 12px}h2{font-size:1.25rem}section{background:white;border:1px solid #d6dfd9;border-radius:14px;padding:18px 22px;margin:18px 0}article{padding:14px 0;border-top:1px solid #d6dfd9}small{display:block;color:#486259}button,select,input,textarea{font:inherit;border:1px solid #92a79a;border-radius:6px;padding:7px;max-width:100%}button{cursor:pointer;background:#205b4b;color:white;padding:7px 13px}a{color:#205b4b}label{display:grid;gap:4px}form{display:flex;align-items:end;gap:9px;flex-wrap:wrap}details{width:100%}summary{cursor:pointer}li{overflow-wrap:anywhere}strong,p{overflow-wrap:anywhere}`
function render(actor,week,mine) {
  const people=store.people(), user=people.find(p=>p.id===actor)
  const day=new Date(week+'T00:00:00Z')
  if(!Number.isFinite(+day)) throw Error('Invalid week.')
  day.setUTCDate(day.getUTCDate()-(day.getUTCDay()+6)%7)
  const offset=n=>new Date(+day+n*86400000).toISOString().slice(0,10)
  const link=(n,scope=mine)=>`/?week=${offset(n)}&amp;view=${scope?'mine':'team'}`
  const shifts=store.shifts(offset(0)+'T00:00',offset(7)+'T00:00').filter(s=>!mine||s.person===actor)
  const mgr=people.some(p=>p.manager===actor)
  const options=(list,selected)=>list.map(p=>`<option value="${p.id}" ${p.id===selected?'selected':''}>${esc(p.name)}</option>`).join('')
  const context=hidden('week',offset(0))+hidden('view',mine?'mine':'team')
  function approvalImpact(request) {
    if (!transitions(actor,request).Approve) return ''
    const conflicts=store.shifts(request.start,request.end).filter(shift=>shift.person===request.person)
    if (!conflicts.length) return '<p><strong>Approval check</strong> · No overlapping assigned shifts.</p>'
    return '<p><strong>Approval blocked</strong> · Reassign the overlapping shifts before approving.</p><ul>'+conflicts.map(shift=>'<li>'+esc(shift.label)+' · '+fmt(shift.start)+' → '+fmt(shift.end)+'</li>').join('')+'</ul>'
  }
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Workforce · Weekly schedule</title><style>${css}</style><main><header><b>Workforce / Community Centre</b><form method="post" action="/persona"><label>Demo account<select name="person">${options(people,actor)}</select></label><button>Switch</button></form></header><h1>Weekly schedule</h1><p>${esc(user.name)} · ${mgr?'Manager':'Employee'}</p><section><div class="bar"><h2>Week of ${offset(0)}</h2><nav><a href="${link(-7)}">Previous</a><a href="${link(7)}">Next</a></nav></div><nav><a href="${link(0,true)}">My shifts</a><a href="${link(0,false)}">Team schedule</a></nav><h2>${mine?'My shifts':'Team shifts'}</h2>${shifts.map(s=>`<article><div><b>${esc(s.label)}</b><small>${fmt(s.start)}–${esc(s.end.slice(11))} · ${esc(s.name)}</small></div>${mgr?`<form method="post" action="/assign">${context+hidden('id',s.id)+hidden('previous',s.person)}<label>Assigned to<select name="person">${options(people.filter(p=>p.manager===2),s.person)}</select></label><button>Save</button></form>`:''}</article>`).join('')||'<p>No shifts this week.</p>'}</section>
  ${!mgr?`<section><h2>Request time off</h2><form method="post" action="/submit">${context}<label>From<input type="datetime-local" name="start" required></label><label>Until<input type="datetime-local" name="end" required></label><label>Reason<input name="reason" required maxlength="1000"></label><button>Submit request</button></form></section>`:''}
  <section><h2>${mgr?'Approval inbox':'My requests'}</h2>${store.requests(actor).map(r=>`<article><div><b>${esc(r.name)} · ${esc(r.state)}</b><small>${fmt(r.start)} → ${fmt(r.end)}</small><p>${esc(r.reason)}</p>${approvalImpact(r)}</div>${Object.keys(transitions(actor,r)).length?`<form method="post" action="/decision">${context+hidden('id',r.id)+hidden('version',r.version)}<label>Decision note<input name="note" maxlength="1000"></label>${Object.keys(transitions(actor,r)).map(a=>`<button name="action" value="${a}">${a}</button>`).join('')}</form>`:''}<details><summary>Decision history</summary><ol>${store.history(r.id).map(h=>`<li>${esc(h.name)} · ${esc(h.action)} · ${esc(h.at)} UTC ${esc(h.note)}</li>`).join('')}</ol></details></article>`).join('')||'<p>No requests to display.</p>'}</section><small>Local demo with fictional accounts. Account switching is enabled for testing.</small></main></html>`
}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost')
  if(!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host)){res.writeHead(403).end();return}
  res.setHeader('Cache-Control','no-store')
  const actor=Number(/(?:^|; *)demo=([1-4])(?:;|$)/.exec(req.headers.cookie||'')?.[1]||3)
  try {
    if(req.method==='GET' && url.pathname==='/'){
      res.setHeader('Content-Type','text/html; charset=utf-8')
      res.end(render(actor,url.searchParams.get('week')||new Date().toISOString().slice(0,10),url.searchParams.get('view')==='mine'));return
    }
    if(req.method!=='POST'){res.writeHead(404).end();return}
    if(req.headers.origin!=='http://'+req.headers.host){res.writeHead(403).end();return}
    let body=''
    for await(const chunk of req){body+=chunk;if(body.length>16384)throw Error('Form too large.')}
    const d=Object.fromEntries(new URLSearchParams(body))
    switch(url.pathname){
      case '/persona':
        if(!store.people().some(p=>p.id===Number(d.person))) throw Error('Unknown demo account.')
        res.setHeader('Set-Cookie','demo='+Number(d.person)+'; HttpOnly; SameSite=Strict; Path=/');break
      case '/submit': store.submit(actor,d.start,d.end,d.reason);break
      case '/decision': store.decide(actor,Number(d.id),Number(d.version),d.action,d.note);break
      case '/assign': store.assign(actor,Number(d.id),Number(d.previous),Number(d.person));break
      default: res.writeHead(404).end();return
    }
    res.writeHead(303,{Location:'/?'+new URLSearchParams({week:d.week||new Date().toISOString().slice(0,10),view:d.view==='mine'?'mine':'team'})}).end()
  } catch(e){res.writeHead(400,{'Content-Type':'text/html; charset=utf-8'}).end('<title>Action unavailable</title><main><p>'+esc(e.message)+'</p><a href="/">Return to schedule</a></main>')}
})
server.listen(port,'127.0.0.1',()=>console.log('Workforce demo: http://localhost:'+port))
