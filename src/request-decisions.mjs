// Who may decide on a leave request, and in which step.


// In the team that the main manager manages, requests come straight to them.
export function ownTeamReview(context,r){
  return context.role==='owner'&&r.status==='review'&&r.team_id===context.team?.team_id
}

export function deputyCanReview(context,r){
  return context.deputy && !r.cancelled && r.status==='review' && r.account_id!==context.accountId &&
    context.rights.some(key=>key==='approve'||key==='reject')
}

// In what way a request waits for this person, if at all.
export const decisionRole=(context,r)=>({first:!r.cancelled&&context.role==='manager'&&r.status==='review',final:!r.cancelled&&context.role==='owner'&&r.status==='final',
  own:!r.cancelled&&ownTeamReview(context,r),deputy:deputyCanReview(context,r)})
export const decides=(context,r)=>Object.values(decisionRole(context,r)).some(Boolean)
export const mayDecide=context=>context.role!=='employee'||Boolean(context.deputy)
