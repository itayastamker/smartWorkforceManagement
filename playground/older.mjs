// Additions of the last years that the site uses, for phones whose browser is a little older.
Map.groupBy??=(items,keyOf)=>{
  const groups=new Map()
  let index=0
  for(const item of items){
    const key=keyOf(item,index++)
    if(groups.has(key))groups.get(key).push(item)
    else groups.set(key,[item])
  }
  return groups
}
Object.groupBy??=(items,keyOf)=>Object.assign(Object.create(null),Object.fromEntries(Map.groupBy(items,(item,index)=>String(keyOf(item,index)))))
Set.prototype.difference??=function(other){return new Set([...this].filter(item=>!other.has(item)))}
