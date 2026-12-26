// One score for how evenly a team shares its work over the whole period, history included.
// Unequal shares cost more the further apart they are, because every share counts squared.
// An active hour counts in its task, in the active hours and in all hours, so together it weighs the most (13).
// After it come active hours at night, standby, its nights, and last the time off between active shifts.
const hour=3600000
const weightOf={hard:6,night:12,sleepNight:3,task:6,standby:2,all:1,spacing:0.05}
// Time off beyond a day is as good as it gets. Shorter breaks cost more the shorter they are.
const fullBreak=24
// How far apart, in periods, the two halves of a trade may be.
const periodsApart=30
// Changes that hardly matter are left out, so the search ends.
export const smallestGain=1

const breakCost=(from,to)=>from===null||to===null?0:Math.max(0,fullBreak-(to-from)/hour)**2

export function balance({items,loadOf,rules:{conflicts,follows,resting,limits}}) {
  const taskIds=[...new Set(items.map(item=>item.task.id))]
  const weights=[weightOf.all,weightOf.hard,weightOf.night,weightOf.sleepNight,...taskIds.map(id=>resting({task:{id}})?weightOf.standby:weightOf.task)]
  // The hours these shifts add to each measure.
  const sizes=new Map()
  function sizeOfOne(item) {
    if(!sizes.has(item)){
      const {minutes,hard,night,sleepNight}=loadOf(item)
      sizes.set(item,[minutes/60,hard/60,night/60,sleepNight/60,...taskIds.map(id=>id===item.task?.id?minutes/60:0)])
    }
    return sizes.get(item)
  }
  function sizeOf(shifts) {
    const sum=new Array(weights.length).fill(0)
    for(const item of shifts)sizeOfOne(item).forEach((hours,i)=>{sum[i]+=hours})
    return sum
  }
  const totals=({minutes,hard,night,sleepNight,tasks})=>[minutes/60,hard/60,night/60,sleepNight/60,...taskIds.map(id=>(tasks.get(id)||0)/60)]
  // How much the score improves when the first person gets "change" more and the second that much less.
  const gainOf=(a,b,change)=>weights.reduce((sum,weight,i)=>sum-2*weight*change[i]*(a[i]-b[i]+change[i]),0)

  // Active time of one person inside one period: when it starts, when it ends and the cost of the breaks in it.
  function activeSpan(shifts) {
    let first=null,last=null,cost=0
    for(const item of shifts){
      if(resting(item))continue
      if(first===null)first=item.start
      else cost+=breakCost(last,item.start)
      last=item.stop
    }
    return {first,last,cost}
  }

  // Splits the schedules of two people at the moments when they could take over from each other.
  function periodsOf(mine,theirs) {
    const all=[...mine.map(item=>({item,first:true})),...theirs.map(item=>({item,first:false}))].sort((x,y)=>x.item.start-y.item.start)
    const waiting=[all.filter(entry=>!entry.first).map(entry=>entry.item),all.filter(entry=>entry.first).map(entry=>entry.item)]
    const last=[null,null],worked=[null,null],begun=[null,null],periods=[]
    // Neither is in the middle of a round, and each has enough rest before what the other does next.
    const free=(from,to)=>{
      const own=waiting[from][0],next=waiting[to][0],active=waiting[to].find(item=>!resting(item))
      return !(last[from]&&own&&follows(last[from],own))&&
        !(last[from]&&next&&(last[from].stop>next.start||follows(last[from],next)))&&
        !(worked[from]&&active&&conflicts(worked[from],active))&&
        !(limits&&last[from]&&next&&next.start-last[from].stop<limits.off)
    }
    // Two people who have just done the same shift after the same time on duty can swap everything that follows.
    const alike=()=>limits&&last[0]&&last[0]===last[1]&&begun[0]===begun[1]&&worked[0]?.stop===worked[1]?.stop&&
      [0,1].every(side=>!waiting[side][0]||waiting[side][0].start>=last[0].stop)
    let period=[]
    for(const entry of all){
      const own=Number(entry.first)
      if(period.length&&(alike()||free(0,1)&&free(1,0))){periods.push(period);period=[]}
      period.push(entry)
      waiting[own].shift()
      if(limits&&(!last[own]||entry.item.start-last[own].stop>=limits.off))begun[own]=entry.item.start
      if(!last[own]||entry.item.stop>last[own].stop)last[own]=entry.item
      if(!resting(entry.item)&&(!worked[own]||entry.item.stop>worked[own].stop))worked[own]=entry.item
    }
    if(period.length)periods.push(period)
    return periods.map(entries=>{
      const own=entries.filter(entry=>entry.first).map(entry=>entry.item),other=entries.filter(entry=>!entry.first).map(entry=>entry.item)
      const mine=sizeOf(own)
      return {entries,mine:own,theirs:other,change:sizeOf(other).map((hours,i)=>hours-mine[i]),spans:[activeSpan(own),activeSpan(other)]}
    })
  }

  // The best trades between two people. They exchange everything they do in one or two periods, so no place opens
  // and no rest rule breaks. A trade is made when it evens out more than the price of the shifts in it.
  // Two periods together can swap a night for a day and leave the total as it was.
  function trades(first,second,firstTotals,secondTotals,{allowed,price,even=true,spend}) {
    const periods=periodsOf(first,second),used=new Set(),found=[]
    const open=periods.map(({entries})=>entries.every(({item,first:own})=>allowed(item,own)))
    const prices=periods.map(({entries})=>entries.reduce((sum,{item,first:own})=>sum+price(item,own),0))
    const a=[...firstTotals],b=[...secondTotals]
    // The cost of all breaks touched by a trade, before or after it.
    function breaks(i,j,swapped) {
      let sum=0
      for(const side of [0,1]){
        let k=i-1
        while(k>=0&&periods[k].spans[side].last===null)k--
        let last=k>=0?periods[k].spans[side].last:null
        for(k=i;k<periods.length;k++){
          const span=periods[k].spans[swapped&&(k===i||k===j)?1-side:side]
          if(span.first===null)continue
          sum+=breakCost(last,span.first)
          if(k>j)break
          sum+=span.cost
          last=span.last
        }
      }
      return sum
    }
    // The best partner for each period, one after the other. The caller repeats this until no trade helps.
    if(!spend(first.length+second.length))return found
    for(let i=0;i<periods.length;i++){
      if(!open[i]||used.has(i))continue
      let best=null
      const end=Math.min(periods.length,i+periodsApart)
      for(let j=i;j<end;j++){
        if(!open[j]||used.has(j))continue
        const change=i===j?periods[i].change:periods[i].change.map((hours,n)=>hours+periods[j].change[n])
        const gain=even?gainOf(a,b,change)+weightOf.spacing*(breaks(i,j,false)-breaks(i,j,true))-smallestGain:0
        const value=gain-prices[i]-(i===j?0:prices[j])
        if(value>1e-6&&(!best||value>best.value+1e-6))best={value,chosen:i===j?[i]:[i,j],change}
      }
      if(best){
        for(const index of best.chosen){
          used.add(index)
          found.push(periods[index])
          periods[index].spans.reverse()
        }
        best.change.forEach((hours,n)=>{a[n]+=hours;b[n]-=hours})
      }
      if(!spend((end-i)/10))break
    }
    return found
  }
  return {gainOf,sizeOf,totals,trades}
}
