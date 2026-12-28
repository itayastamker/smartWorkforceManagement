// Follows each request to its end: a line for what matters, and a summary of the traffic every quarter of an hour.
import { randomBytes } from 'node:crypto'

export const slowMs=2000,summaryMs=15*60000
const refusals=new Set([401,403,413,415,429])

export function requestLog(log,{clock=Date.now}={}) {
  let seen=fresh()
  function fresh(){return {requests:0,failed:0,refused:0,slow:0,times:[]}}
  return {
    // Returns {id, failed}. Whoever sees the number of a failure on the page can give it, and it is found in the log.
    follow(req,res) {
      const id=randomBytes(4).toString('hex'),began=clock()
      let failure
      res.setHeader('X-Request-Id',id)
      res.once('close',()=>{
        const ms=clock()-began,status=res.statusCode,cut=!res.writableEnded,reading=req.method==='GET'
        // Only the path. What follows "?" can hold a name, a search or a one-time code. An address that does not exist can hold anything.
        const asked=req.url.split('?')[0],path=status!==404&&/^\/[\w./-]{0,60}$/.test(asked)?asked:'(unknown)'
        const fields={request:id,method:req.method,path,status,ms}
        const refused=refusals.has(status)
        seen.requests++
        seen.times.push(ms)
        if(status>=500||failure)seen.failed++
        if(refused)seen.refused++
        if(ms>=slowMs)seen.slow++
        if(failure)return log.failure('Request failed',failure,fields)
        if(status>=500)return log.error('Request failed',fields)
        if(cut)return log.info('Request cut off by the visitor',fields)
        if(refused&&!(reading&&status===401))return log.warn('Request refused',fields)
        if(ms>=slowMs)return log.warn('Slow request',fields)
        if(reading||status===404)return log.debug('Request',fields)
        log.info('Request',fields)
      })
      return {id,failed(error){failure=error}}
    },
    summarize() {
      const {times,...counts}=seen
      if(!counts.requests)return
      seen=fresh()
      times.sort((a,b)=>a-b)
      log.info('Traffic summary',{...counts,p95Ms:times[Math.ceil(times.length*.95)-1],memoryMb:Math.round(process.memoryUsage().rss/1048576)})
    }
  }
}
