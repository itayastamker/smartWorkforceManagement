// The unbroken stretches on duty of one person, standby included. A break shorter than "off" does not end a stretch.
// The planner and the workload page use this. The check before saving has its own version on purpose.
export function stretchesOf(items,off) {
  const found=[]
  for(const {start,stop} of [...items].sort((a,b)=>a.start-b.start)){
    const last=found.at(-1)
    if(last&&start-last.stop<off)last.stop=Math.max(last.stop,stop)
    else found.push({start,stop})
  }
  return found
}
