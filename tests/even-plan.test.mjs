import assert from 'node:assert/strict'
import test from 'node:test'
import { checkPlan } from '../src/plan-check.mjs'
import { planShifts } from '../src/shift-optimizer.mjs'

const hour=3600000,day=24*hour,at=(date,hours=0)=>Date.parse(date+'T00:00Z')+hours*hour
const crew=(count,team=1)=>Array.from({length:count},(_,i)=>({id:`${team}-${String(i+1).padStart(2,'0')}`,first_name:'Person',last_name:String(i+1),role:'employee',team_id:team}))
const task=(id,title,headcount,start,end,more={})=>({id,team_id:1,title,headcount,start_date:start,end_date:end,start_time:'00:00',end_time:'24:00',...more})
const rotation=(start,end,first=1)=>[task(first,'Patrol',3,start,end,{ceiling_minutes:480}),
  task(first+1,'Standby A',4,start,end,{standby:1,sleep:1,follows_task_id:first}),
  task(first+2,'Standby B',4,start,end,{standby:1,sleep:1,follows_task_id:first+1})]
const make=(tasks,people,end,{absences=[],overrides=[],events=[],locked=[],previous=[],...settings}={})=>
  planShifts(tasks,people,absences,end,overrides,events,locked,previous,settings)
const rows=shifts=>shifts.map(shift=>({task_id:shift.task.id,team_id:1,starts:shift.start,stops:shift.stop,date:shift.date,people:shift.people.map(({id})=>id)}))
const away=(id,starts,stops)=>({account_id:id,starts,stops,start_date:new Date(starts).toISOString().slice(0,10),end_date:new Date(stops-1).toISOString().slice(0,10)})
const nights=(start,stop)=>{let hours=0;for(let moment=start;moment<stop;moment+=hour/2)if([23,0,1,2,3,4,5].includes(new Date(moment).getUTCHours()))hours+=0.5;return hours}
// The most hours of one person less the fewest of another.
const gap=(list,people,count=(start,stop)=>(stop-start)/hour)=>{
  const hours=new Map(people.map(({id})=>[id,0]))
  for(const row of list)for(const id of row.people)if(hours.has(id))hours.set(id,hours.get(id)+count(row.starts,row.stops))
  return Math.max(...hours.values())-Math.min(...hours.values())
}
const patrol=list=>list.filter(row=>row.task_id%10===1)
const sound=(shifts,tasks,people,{absences=[],locked=[],events=[]}={})=>{
  assert.deepEqual(checkPlan({planned:shifts,started:locked,tasks,people,absences,activities:events}),[])
  assert.equal(shifts.reduce((sum,shift)=>sum+shift.missing,0),0)
}
const lost=(before,after)=>{
  const now=new Map(after.map(row=>[[row.task_id,row.starts,row.stops].join(),row.people]))
  return before.reduce((sum,row)=>sum+row.people.filter(id=>!now.get([row.task_id,row.starts,row.stops].join())?.includes(id)).length,0)
}

const people=crew(15),week=rotation('2090-04-02','2090-04-08'),base=make(week,people,'2090-04-08')

test('a new week of a rotation is shared evenly, and the same week is always planned the same way',()=>{
  sound(base,week,people)
  const list=rows(base)
  assert.ok(gap(patrol(list),people)<=2,`patrol ${gap(patrol(list),people)}`)
  assert.ok(gap(patrol(list),people,nights)<=3,`nights ${gap(patrol(list),people,nights)}`)
  assert.ok(gap(list,people)<=16,`all ${gap(list,people)}`)
  assert.deepEqual(rows(make(week,people,'2090-04-08')),list)
})

test('a longer rotation leaves the known week alone and evens out both weeks together',()=>{
  const known=rows(base),now=at('2090-04-05'),both=week.map(item=>({...item,end_date:'2090-04-15'}))
  const locked=known.filter(row=>row.starts<=now),previous=known.filter(row=>row.starts>now)
  const longer=make(both,people,'2090-04-15',{locked,previous,settled:at('2090-04-09'),soon:now+day,retasked:new Set([1])})
  sound(longer,both,people,{locked})
  assert.equal(lost(previous,rows(longer)),0)
  assert.ok(gap(patrol([...locked,...rows(longer)]),people)<=6)
})

test('a leave in a known week is filled, moves few people and keeps the patrol even',()=>{
  const known=rows(base),now=at('2090-04-02',30),locked=known.filter(row=>row.starts<=now),previous=known.filter(row=>row.starts>now)
  for(const [from,to] of [['2090-04-05','2090-04-06'],['2090-04-04','2090-04-07']]){
    const absences=[away(people[6].id,at(from),at(to))]
    const after=make(week,people,'2090-04-08',{absences,locked,previous,settled:at('2090-04-09'),soon:now+day})
    sound(after,week,people,{absences,locked})
    const list=[...locked,...rows(after)],others=people.filter(person=>person!==people[6])
    assert.ok(gap(patrol(list),others)<=8,`patrol ${gap(patrol(list),others)}`)
    assert.ok(lost(previous,rows(after))<=previous.reduce((sum,row)=>sum+row.people.length,0)*0.4,`moved ${lost(previous,rows(after))}`)
  }
})

test('a week in which nothing changed keeps every shift',()=>{
  const known=rows(base),now=at('2090-04-03',5),locked=known.filter(row=>row.starts<=now),previous=known.filter(row=>row.starts>now)
  assert.equal(lost(previous,rows(make(week,people,'2090-04-08',{locked,previous,settled:at('2090-04-09'),soon:now+day}))),0)
})

test('a manual choice, a planned activity and a leave all hold while a known week is evened out',()=>{
  const known=rows(base),now=at('2090-04-03',5),locked=known.filter(row=>row.starts<=now),previous=known.filter(row=>row.starts>now)
  // Someone who is off for a long time around a patrol takes the place of a person who had it.
  const free=(id,row)=>known.every(other=>!other.people.includes(id)||other.stops<=row.starts-8*hour||other.starts>=row.stops+8*hour)
  const chosen=patrol(previous).flatMap(row=>people.filter(({id})=>free(id,row)).map(({id})=>({row,id})))[0]
  const pinned=chosen?[chosen.id,...chosen.row.people.slice(1)]:patrol(previous)[0].people,row=chosen?.row??patrol(previous)[0]
  const busy=people.find(({id})=>!pinned.includes(id)).id,resting=people.findLast(({id})=>!pinned.includes(id)).id
  const events=[{id:busy,start_at:'2090-04-07T09:00',end_at:'2090-04-07T12:00'}]
  const absences=[away(resting,at('2090-04-05'),at('2090-04-05',12))]
  const after=make(week,people,'2090-04-08',{absences,events,locked,previous,overrides:[{task_id:row.task_id,starts:row.starts,stops:row.stops,people:pinned}],
    settled:at('2090-04-09'),soon:now+day})
  assert.equal(after.reduce((sum,shift)=>sum+shift.missing,0),0)
  assert.deepEqual(after.find(shift=>shift.task.id===row.task_id&&shift.start===row.starts).people.map(({id})=>id).sort(),pinned.toSorted())
  const works=(id,from,to)=>after.some(shift=>shift.start<to&&shift.stop>from&&shift.people.some(person=>person.id===id))
  assert.equal(works(busy,at('2090-04-07',9),at('2090-04-07',12)),false)
  assert.equal(works(resting,at('2090-04-05'),at('2090-04-05',12)),false)
})

test('teams with single tasks, few people or nobody at all still get a plan',()=>{
  const gate=[task(1,'Gate',2,'2090-04-02','2090-04-08')],seven=crew(7)
  const plain=make(gate,seven,'2090-04-08')
  sound(plain,gate,seven)
  assert.ok(gap(rows(plain),seven)<=5,`gate ${gap(rows(plain),seven)}`)
  assert.ok(make(gate,[],'2090-04-08').every(shift=>shift.missing===2))
  // Eleven places and eight people: as many as possible are filled, and nobody is booked twice.
  const short=make(week.map(item=>({...item,end_date:'2090-04-04'})),crew(8),'2090-04-04')
  assert.ok(short.some(shift=>shift.missing))
  assert.deepEqual(checkPlan({planned:short,started:[],tasks:week,people:crew(8),absences:[],activities:[]}).filter(problem=>problem.kind==='double'),[])
})
