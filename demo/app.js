import {language,t} from './locale.js'
import {render} from './view.js'
import {transitions} from './transitions.js'

const people = [
  {id:1, name:'Robin Blake', manager:null}, {id:2, name:'Casey Reed', manager:1},
  {id:3, name:'Alex Lee', manager:2}, {id:4, name:'Sam Lane', manager:2}
]
const person = id => people.find(p => p.id === id)
const overlaps = (a,b) => a.start < b.end && b.start < a.end
const key = 'workforce.demo.v1'
const today = () => new Date().toISOString().slice(0,10)
function initial() {
  const monday = new Date()
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7)
  const shifts = Array.from({length:5}, (_,i) => {
    const date = new Date(+monday + i*86400000).toISOString().slice(0,10)
    return {id:i+1, person:i%2?4:3, start:date+'T09:00', end:date+'T13:00', label:i%2?'Workshop support':'Visitor desk'}
  })
  return {actor:3,shifts,requests:[]}
}
let data = JSON.parse(sessionStorage.getItem(key) || 'null') || initial()
const store = {
  people:()=>people,
  shifts:(start,end)=>data.shifts.filter(s=>overlaps(s,{start,end})).map(s=>({...s,name:person(s.person).name})),
  requests:actor=>data.requests.filter(r=>r.person===actor || r.manager===actor || (r.final===actor && r.events.some(e=>e.action==='Forward'))).slice().reverse(),
  history:id=>data.requests.find(r=>r.id===id).events
}
function draw(){
  document.documentElement.lang=language
  document.documentElement.dir=language==='he'?'rtl':'ltr'
  document.title=t('Weekly schedule')
  const query=new URLSearchParams(location.search)
  const week=query.get('week')
  const html=render(store,data.actor,week && /^\d{4}-\d\d-\d\d$/.test(week) && Number.isFinite(Date.parse(week)) ? week : today(),query.get('view')==='mine')
  const parsed=new DOMParser().parseFromString(html,'text/html')
  if(!document.querySelector('style')) document.head.append(parsed.querySelector('style'))
  document.body.replaceChildren(parsed.querySelector('main'))
}
function record(r,action,note){
  r.events.push({action,note,name:person(data.actor).name,at:new Date().toISOString().slice(0,19).replace('T',' ')})
}
function apply(action,d){
  const actor=data.actor
  if(action==='persona'){ if(person(Number(d.person))) data.actor=Number(d.person); return }
  if(action==='submit'){
    if(![3,4].includes(actor) || !d.reason.trim() || !d.start || !(d.start<d.end)) throw Error('Choose a valid time interval and enter a reason.')
    if(data.requests.some(r=>r.person===actor && ['Review','Final review','Approved'].includes(r.state) && overlaps(r,d))) throw Error('An active request overlaps these times.')
    const r={id:data.requests.length+1,person:actor,name:person(actor).name,manager:2,final:1,start:d.start,end:d.end,reason:d.reason.trim(),state:'Review',version:1,events:[]}
    record(r,'Submitted',''); data.requests.push(r); return
  }
  if(action==='decision'){
    const r=data.requests.find(r=>r.id===Number(d.id))
    const next=r && transitions(actor,r)[d.action]
    if(!r || r.version!==Number(d.version) || typeof next!=='string') throw Error('Decision unavailable.')
    if(['Forward','Reject','Cancel'].includes(d.action) && !d.note.trim()) throw Error('Add a decision note.')
    if(next==='Approved' && data.shifts.some(s=>s.person===r.person && overlaps(s,r))) throw Error('Reassign the overlapping shift before approving.')
    r.state=next; r.version++; record(r,d.action,d.note.trim()); return
  }
  if(action==='assign'){
    const shift=data.shifts.find(s=>s.id===Number(d.id))
    const id=Number(d.person)
    if(![1,2].includes(actor) || ![3,4].includes(id) || shift?.person!==Number(d.previous)) throw Error('Assignment unavailable.')
    if(data.requests.some(r=>r.person===id && r.state==='Approved' && overlaps(shift,r)) || data.shifts.some(s=>s.id!==shift.id && s.person===id && overlaps(s,shift))) throw Error('This employee is unavailable.')
    shift.person=id
  }
}
document.addEventListener('submit',event=>{
  event.preventDefault()
  const form=event.target
  const d=Object.fromEntries(new FormData(form,event.submitter))
  try {
    apply(form.getAttribute('action').slice(1),d)
    sessionStorage.setItem(key,JSON.stringify(data))
    draw()
  } catch(error){
    let alert=form.querySelector('[role=alert]')
    if(!alert){alert=document.createElement('p');alert.setAttribute('role','alert');form.append(alert)}
    alert.textContent=t(error.message)
  }
})
draw()
