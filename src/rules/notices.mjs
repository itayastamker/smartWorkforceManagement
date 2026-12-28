// Notifications, and which of them were read.

export function noticeRules({store,atomic}) {
  return {
    unreadRequests(id,context) {
      const seen=new Map(store.requests.seen(id).map(row=>[row.request_id,row.status]))
      return this.requests(id,context).filter(r=>seen.get(r.id)!==(r.cancelled?'cancelled':r.status)).length
    },
    readRequests(id,context) {
      const visible=this.requests(id,context)
      if(!visible.length)return
      atomic(()=>{
        for(const r of visible)store.requests.markSeen(id,r.id,r.cancelled?'cancelled':r.status)
      })
    },
    unread(id) {
      return store.notices.unread(id).count
    },
    notifications(id) {
      const readable=new Map(this.requests(id,this.context(id)).map(r=>[r.id,r]))
      return store.notices.all(id)
        .map(({request_id,...notice})=>({...notice,request:readable.get(request_id)||null}))
    },
    readNotifications(id) {
      store.notices.readShifts(id)
      store.notices.readAlerts(id)
      store.notices.readEvents(id)
      store.notices.readRequests(id)
    }
  }
}
