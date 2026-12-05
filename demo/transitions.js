export function transitions(actor,r) {
  if (r.person===actor) return ['Review','Final review','Approved'].includes(r.state) ? {Cancel:'Cancelled'} : {}
  if (actor===r.manager && r.state==='Review') return {Forward:'Final review',Reject:'Rejected'}
  if (actor===r.final && r.state==='Final review') return {Approve:'Approved',Reject:'Rejected'}
  return {}
}
