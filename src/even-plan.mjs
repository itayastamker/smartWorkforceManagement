// Searches for the most even way to divide a team's shifts, by thousands of small exchanges between two people. An exchange
// that makes the plan a little worse is taken now and then, less often as the search goes on, because in a tight rotation
// every single step to a better plan can lead through a worse one. The same input always gives the same plan.
// The planner builds a plan that keeps the rules, and this only rearranges it. An open place counts as a person without
// rules who holds the shift, so an exchange with that person fills it.
import { nightMs } from './schedule.mjs'

const hour=3600000,rest=8*hour,longestActive=8*hour
// What one squared hour away from a person's share counts, for each measure. Active work and its nights come first.
const weightOf={active:10,night:10,all:4,task:2,standby:2.5,sleepNight:.5}
// What the gap between the two people furthest apart counts, beside the squares.
const gapWeight=6
// How much being behind the others still counts for someone who was on leave, up to the work that fell in the leave.
const slack=.8
// A person who does not go on from a task to the next one of the rotation, a break of less than eight hours, a stretch on
// duty over the usual limit, and an open hour. The last two stand above everything else.
const brokenStandby=40,shortBreak=.05,overLimit=4000,shortOfAim=60,openHour={active:20000,standby:3000}

export function evenOut({shifts,candidates,normalPool,reservations,rules,isAbsent,loadOf},{steps,heat=8,cold=.4,known=new Map(),price=()=>0,share=()=>1,lastResort=Infinity,from=-Infinity,until=Infinity,alone=false,brokenActive=300,seed=1}) {
  const {limits,links}=rules
  // What comes after this part of the plan. With "alone" it is planned later, so its people do not matter yet.
  const later=new Set(shifts.filter(shift=>shift.start>=until))
  const team=[...candidates.values()].flat().filter(({person})=>normalPool.has(person.id)).sort((a,b)=>a.person.id<b.person.id?-1:1)
  const movable=shifts.filter(shift=>!shift.pinned&&!shift.task.all_present&&shift.start>=from&&shift.start<until).sort((a,b)=>a.start-b.start||a.task.id-b.task.id)
  const nobodies=movable.reduce((most,shift)=>Math.max(most,shift.required-shift.people.length),0)
  if(team.length<2||movable.length<2)return null
  const P=team.length,all=P+nobodies

  // Everything a person can be booked for, once: the shifts that may move and what stays where it is.
  const items=[],indexOf=new Map(),taskIndex=new Map([...new Set(shifts.map(shift=>shift.task.id))].map((id,i)=>[id,i]))
  const M=4+taskIndex.size
  const add=(item,free)=>{
    if(indexOf.has(item))return indexOf.get(item)
    const sleeps=rules.resting(item),index=items.length
    items.push({start:item.start,stop:item.stop,task:item.task?.id,sleeps,free,item})
    indexOf.set(item,index)
    return index
  }
  for(const shift of movable)add(shift,true)
  const N=movable.length,first=movable[0].start-3*24*hour,last=movable.at(-1).stop+3*24*hour
  const lists=Array.from({length:all},()=>[])
  for(const shift of movable)shift.people.forEach(({id})=>{
    const who=team.findIndex(({person})=>person.id===id)
    if(who<0)return
    lists[who].push(indexOf.get(shift))
  })
  for(const shift of movable)for(let i=shift.people.length;i<shift.required;i++)lists[P+i-shift.people.length].push(indexOf.get(shift))
  const isFree=new Set(movable)
  team.forEach(({person},i)=>{
    // Started shifts, activities, manual choices and shifts outside this part of the plan.
    for(const item of reservations.get(person.id)||[])if(!isFree.has(item)&&!(alone&&later.has(item))&&item.stop>first&&item.start<last)lists[i].push(add(item,false))
    for(const shift of shifts)if(!isFree.has(shift)&&!(alone&&later.has(shift))&&!lists[i].includes(indexOf.get(shift))&&shift.stop>first&&shift.start<last&&shift.people.some(({id})=>id===person.id))lists[i].push(add(shift,false))
    lists[i].sort((a,b)=>items[a].start-items[b].start||a-b)
  })
  const total=items.length,start=new Float64Array(total),stop=new Float64Array(total),sleeps=new Uint8Array(total),free=new Uint8Array(total),before=new Int32Array(total).fill(-1),task=new Int32Array(total)
  items.forEach((item,i)=>{
    start[i]=item.start/hour;stop[i]=item.stop/hour;sleeps[i]=item.sleeps?1:0;free[i]=item.free?1:0
    task[i]=item.task??-2
    if(links.has(item.task))before[i]=links.get(item.task)
  })
  // Whether the next task of the rotation has a shift that starts when this one ends.
  const opens=new Set(shifts.filter(shift=>!later.has(shift)).map(shift=>(links.get(shift.task.id)??'')+':'+shift.start)),goesOn=new Uint8Array(total)
  items.forEach((item,i)=>{if(item.task!==undefined&&opens.has(item.task+':'+item.stop))goesOn[i]=item.sleeps?1:2})
  const load=new Float64Array(N*M)
  movable.forEach((shift,i)=>{
    const {minutes,hard,night,sleepNight}=loadOf(shift)
    load.set([hard/60,night/60,minutes/60,sleepNight/60],i*M)
    load[i*M+4+taskIndex.get(shift.task.id)]=minutes/60
  })
  const weights=[weightOf.active,weightOf.night,weightOf.all,weightOf.sleepNight,...[...taskIndex.keys()].map(id=>rules.resting({task:{id}})?weightOf.standby:weightOf.task)]
  const away=new Uint8Array(P*N),cost=new Float32Array(all*N)
  for(let p=0;p<P;p++)for(let i=0;i<N;i++){
    if(isAbsent(team[p].person,movable[i]))away[p*N+i]=1
    // What it costs to give a known shift to someone else.
    if(!known.get(`${movable[i].task.id}:${movable[i].start}:${movable[i].stop}`)?.includes(team[p].person.id))cost[p*N+i]=price(movable[i])
  }
  for(let p=P;p<all;p++)for(let i=0;i<N;i++)cost[p*N+i]=(stop[i]-start[i])*(movable[i].task.standby?openHour.standby:openHour.active)

  // The hours of everyone, history and joining late included.
  const base=new Float64Array(P*M),position=new Map(team.map(({person},p)=>[person.id,p]))
  team.forEach(({load:own},p)=>{
    base.set([own.hard/60,own.night/60,own.minutes/60,own.sleepNight/60],p*M)
    for(const [id,i] of taskIndex)base[p*M+4+i]=(own.tasks.get(id)||0)/60
  })
  for(const shift of shifts)if(isFree.has(shift)||later.has(shift))for(const {id} of shift.people){
    const p=position.get(id),{minutes,hard,night,sleepNight}=loadOf(shift)
    if(p===undefined)continue
    ;[hard,night,minutes,sleepNight].forEach((value,k)=>{base[p*M+k]-=value/60})
    base[p*M+4+taskIndex.get(shift.task.id)]-=minutes/60
  }
  const sums=new Float64Array(P*M)
  function addUp() {
    sums.set(base)
    for(let p=0;p<P;p++)for(const i of lists[p])if(i<N)for(let k=0;k<M;k++)sums[p*M+k]+=load[i*M+k]
  }
  addUp()
  // Someone on leave may carry as much as the others, or only their share of the rest of the time.
  const shares=team.map(({person})=>share(person.id)),whole=shares.reduce((sum,value)=>sum+value,0),least=new Float64Array(P*M),most=new Float64Array(M)
  for(let k=0;k<M;k++){
    let sum=0
    for(let p=0;p<P;p++)sum+=sums[p*M+k]
    for(let i=0;i<N;i++)sum+=load[i*M+k]*(movable[i].required-movable[i].people.length)
    most[k]=sum/whole
    for(let p=0;p<P;p++)least[p*M+k]=sum*shares[p]/whole
  }
  const off=(k,p,value)=>{
    const from=value-most[k],low=least[p*M+k]-most[k]
    return from>=0||low>=0?from:from<low?from-low*(1-slack):from*slack
  }
  const leastOff=limits?limits.least/hour:0,aim=limits?limits.off/hour:0,longest=limits?limits.longest/hour:Infinity,resort=lastResort/hour
  const leaves=i=>goesOn[i]===2?brokenActive:goesOn[i]?brokenStandby:0
  let broken=0
  // The rules of one person's list. "broken" counts what may not be, and the result is the price of what is only unwanted.
  // It stops as soon as more is broken than "allowed".
  function judge(list,p,allowed=Infinity) {
    broken=0
    if(p>=P){
      let sum=0
      for(let n=0;n<list.length;n++)sum+=cost[p*N+list[n]]
      return sum
    }
    let sum=0,until=-Infinity,begun=0,last=-1,active=-1,length=0,over=false
    const close=()=>{if(over)sum+=overLimit*(1+(until-begun-longest)/100)}
    for(let n=0;n<list.length;n++){
      const i=list[n],s=start[i],e=stop[i]
      if(i<N){
        if(away[p*N+i])broken++
        sum+=cost[p*N+i]
      }
      if(s<until)broken++
      const gap=s-until
      if(last<0||gap>=(leastOff||.01)){
        if(limits){
          close()
          if(last>=0&&gap<8)sum+=shortBreak*(8-gap)**2+(gap<aim?shortOfAim:0)
        }
        begun=s
        over=false
      }
      if(last>=0&&!(s===stop[last]&&before[i]===task[last]))sum+=leaves(last)
      if(!sleeps[i]){
        if(active>=0){
          if(s===stop[active]&&before[i]===task[active])length+=e-s
          else{
            if(s-stop[active]<8)broken++
            length=e-s
          }
        }else length=e-s
        if(length>8&&task[i]!==-2)broken++
        active=i
      }
      if(e>until)until=e
      if(until-begun>longest){over=true;if(until-begun>resort)broken++}
      if(broken>allowed)return Infinity
      last=i
    }
    if(last>=0)sum+=leaves(last)
    close()
    return sum
  }
  const judged=new Float64Array(all),faults=new Int32Array(all)
  for(let p=0;p<all;p++){judged[p]=judge(lists[p],p);faults[p]=broken}
  const gaps=new Float64Array(M)
  function gapOf(k) {
    let high=-Infinity,low=Infinity
    for(let p=0;p<P;p++){
      const value=off(k,p,sums[p*M+k])
      if(value>high)high=value
      if(value<low)low=value
    }
    return high-low
  }
  function uneven() {
    let sum=0
    for(let k=0;k<M;k++){
      gaps[k]=gapOf(k)
      sum+=gaps[k]*weights[k]*gapWeight/4
      for(let p=0;p<P;p++)sum+=weights[k]*off(k,p,sums[p*M+k])**2
    }
    return sum
  }
  let state=(seed*2654435761)>>>0||1
  const random=()=>{state^=state<<13;state>>>=0;state^=state>>>17;state^=state<<5;state>>>=0;return state/4294967296}
  let now=uneven()+judged.reduce((sum,value)=>sum+value,0),best=now,bestLists=lists.map(list=>[...list])
  const change=new Float64Array(M),nextGaps=new Float64Array(M)
  const times=[...new Set(movable.map(shift=>shift.start/hour))].sort((a,b)=>a-b)
  // Whether one person can do the second right after the first, as far as these two alone can tell.
  const goesWith=(x,y)=>x<0||y<0||stop[x]<=start[y]&&(sleeps[x]||sleeps[y]||start[y]-stop[x]>=8||start[y]===stop[x]&&before[y]===task[x])
  // The place of the first item of a list that starts at this time or later.
  function placeOf(list,time) {
    let low=0,high=list.length
    while(low<high){
      const middle=(low+high)>>1
      if(start[list[middle]]<time)low=middle+1
      else high=middle
    }
    return low
  }
  // Fills "na" and "nb" with what two people have after they trade everything inside the window. What cannot move stays.
  // "change" is how many hours the first person gets more than before. Returns false when there is nothing to trade, or when
  // the edges of the window already show that a rule would break.
  function exchange(p,q,from,until,na,nb) {
    const a=lists[p],b=lists[q],ai=placeOf(a,from),aj=placeOf(a,until),bi=placeOf(b,from),bj=placeOf(b,until)
    if(ai===aj&&bi===bj)return false
    let same=aj-ai===bj-bi,fixed=false
    for(let i=ai;i<aj;i++){
      if(!free[a[i]])fixed=true
      if(same&&a[i]!==b[bi+i-ai])same=false
    }
    if(same)return false
    for(let i=bi;i<bj&&!fixed;i++)if(!free[b[i]])fixed=true
    if(!fixed){
      const edges=(own,i,j,other,k,l)=>{
        const left=i?own[i-1]:-1,right=j<own.length?own[j]:-1
        return k===l?goesWith(left,right):goesWith(left,other[k])&&goesWith(other[l-1],right)
      }
      if(p<P&&!faults[p]&&!edges(a,ai,aj,b,bi,bj)||q<P&&!faults[q]&&!edges(b,bi,bj,a,ai,aj))return false
    }
    change.fill(0)
    na.length=nb.length=0
    for(let i=0;i<ai;i++)na.push(a[i])
    for(let i=0;i<bi;i++)nb.push(b[i])
    const count=(i,sign)=>{for(let k=0,at=i*M;k<M;k++)change[k]+=sign*load[at+k]}
    if(fixed){
      for(let i=ai,j=bi;i<aj||j<bj;){
        const first=j===bj||i<aj&&(start[a[i]]<start[b[j]]||start[a[i]]===start[b[j]]&&a[i]<=b[j]),item=first?a[i++]:b[j++]
        // Shifts that both have stay with both.
        if(first&&item===b[j]){na.push(item);nb.push(item);j++}
        else if(free[item]){(first?nb:na).push(item);count(item,first?-1:1)}
        else (first?na:nb).push(item)
      }
    }else{
      for(let i=bi;i<bj;i++){na.push(b[i]);count(b[i],1)}
      for(let i=ai;i<aj;i++){nb.push(a[i]);count(a[i],-1)}
    }
    for(let i=aj;i<a.length;i++)na.push(a[i])
    for(let i=bj;i<b.length;i++)nb.push(b[i])
    return true
  }
  let na=[],nb=[]
  for(let step=0;step<steps;step++){
    // Three times from hot to cold, each time from the best plan so far.
    const part=step*3/steps%1,degree=heat*(cold/heat)**part
    if(step&&part<3/steps){
      bestLists.forEach((list,p)=>{lists[p]=[...list]})
      restore()
    }
    const p=Math.floor(random()*all)
    let q=Math.floor(random()*(all-1))
    if(q>=p)q++
    if(p>=P&&q>=P)continue
    const at=Math.floor(random()*times.length),from=times[at]
    const width=random()<.3?Infinity:1+Math.floor(random()*6),until=at+width<times.length?times[at+width]:Infinity
    if(!exchange(p,q,from,until,na,nb))continue
    const x=judge(na,p,faults[p])
    if(broken>faults[p])continue
    const fx=broken,y=judge(nb,q,faults[q])
    if(broken>faults[q])continue
    const fy=broken
    let next=now+x+y-judged[p]-judged[q]
    for(let k=0;k<M;k++){
      nextGaps[k]=gaps[k]
      if(Math.abs(change[k])<1e-9)continue
      if(p<P){const i=p*M+k;next+=weights[k]*(off(k,p,sums[i]+change[k])**2-off(k,p,sums[i])**2);sums[i]+=change[k]}
      if(q<P){const i=q*M+k;next+=weights[k]*(off(k,q,sums[i]-change[k])**2-off(k,q,sums[i])**2);sums[i]-=change[k]}
      nextGaps[k]=gapOf(k)
      next+=(nextGaps[k]-gaps[k])*weights[k]*gapWeight/4
    }
    if(next<=now||random()<Math.exp((now-next)/degree)){
      now=next
      judged[p]=x;judged[q]=y;faults[p]=fx;faults[q]=fy
      gaps.set(nextGaps)
      const old=lists[p],older=lists[q]
      lists[p]=na;lists[q]=nb;na=old;nb=older
      if(now<best-1e-6){best=now;bestLists=lists.map(list=>[...list])}
    }else for(let k=0;k<M;k++)if(Math.abs(change[k])>=1e-9){
      if(p<P)sums[p*M+k]-=change[k]
      if(q<P)sums[q*M+k]+=change[k]
    }
  }
  function restore() {
    addUp()
    for(let p=0;p<all;p++){judged[p]=judge(lists[p],p);faults[p]=broken}
    now=uneven()+judged.reduce((sum,value)=>sum+value,0)
  }
  for(const shift of movable)shift.people=[]
  for(let p=0;p<P;p++)for(const i of bestLists[p])if(i<N)movable[i].people.push(team[p].person)
  for(const shift of movable){
    shift.missing=shift.required-shift.people.length
    shift.people.sort((a,b)=>a.id.localeCompare(b.id))
  }
  bestLists.forEach((list,p)=>{lists[p]=list})
  restore()
  return {cost:best,uneven:uneven()}
}

// How even the active work of a rotation can get with these shifts, as if nobody needed rest. It takes a moment, so many
// shift lengths can be compared before the promising ones are tried for real. "work" is [hours, night hours] of every
// place, "past" the same of every person so far, and "shares" the part of the work that is theirs.
export function roughly(work,past,shares) {
  const P=past.length,sums=past.map(own=>[...own]),order=work.map((_,i)=>i).sort((a,b)=>work[b][1]-work[a][1]||work[b][0]-work[a][0]||a-b)
  const weights=[weightOf.active,weightOf.night],whole=shares.reduce((sum,value)=>sum+value,0)
  const all=weights.map((_,k)=>past.reduce((sum,own)=>sum+own[k],0)+work.reduce((sum,item)=>sum+item[k],0))
  const priceOf=(p,a,b)=>weights[0]*away(p,0,a)**2+weights[1]*away(p,1,b)**2
  const away=(p,k,value)=>value>all[k]/whole?value-all[k]/whole:Math.min(0,value-all[k]*shares[p]/whole)
  const holder=new Array(work.length)
  for(const i of order){
    let best=0,least=Infinity
    for(let p=0;p<P;p++){
      const value=(sums[p][1]+work[i][1]-all[1]*shares[p]/whole)*(work[i][1]?4:0)+sums[p][0]+work[i][0]-all[0]*shares[p]/whole
      if(value<least){least=value;best=p}
    }
    holder[i]=best
    work[i].forEach((value,k)=>{sums[best][k]+=value})
  }
  let state=2654435761
  const random=n=>{state^=state<<13;state>>>=0;state^=state>>>17;state^=state<<5;state>>>=0;return state%n}
  for(let step=0;step<3000&&work.length>1;step++){
    const i=random(work.length),p=holder[i],j=random(3)?random(work.length):-1,q=j<0?random(P):holder[j]
    if(p===q)continue
    const [a,b]=work[i].map((value,k)=>value-(j<0?0:work[j][k]))
    if(!a&&!b)continue
    const was=priceOf(p,...sums[p])+priceOf(q,...sums[q]),now=priceOf(p,sums[p][0]-a,sums[p][1]-b)+priceOf(q,sums[q][0]+a,sums[q][1]+b)
    if(now>was)continue
    sums[p][0]-=a;sums[p][1]-=b;sums[q][0]+=a;sums[q][1]+=b
    holder[i]=q
    if(j>=0)holder[j]=p
  }
  return weights.reduce((sum,weight,k)=>{
    const off=sums.map((own,p)=>away(p,k,own[k]))
    return sum+weight*(off.reduce((total,value)=>total+value**2,0)+gapWeight/4*(Math.max(...off)-Math.min(...off)))
  },0)
}
