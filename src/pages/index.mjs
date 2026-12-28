// All the pages of one workspace.
import { limitBreaks } from '../workload-exceptions.mjs'
import { accountPages } from './account.mjs'
import { eventPages } from './events.mjs'
import { pageFrame } from './frame.mjs'
import { gapPages } from './gaps.mjs'
import { overviewPages } from './overview.mjs'
import { peoplePages } from './people.mjs'
import { requestPages } from './requests.mjs'
import { taskPages } from './tasks.mjs'
import { workloadPages } from './workload.mjs'

export function pages(given) {
  const {workspace}=given
  const withApprovals=breaks=>{
    const approvals=workspace.approvalsFor(breaks)
    return breaks.map(item=>({...item,approval:approvals.get(item)||null}))
  }
  const undecided=context=>withApprovals(limitBreaks(workspace,context)).filter(item=>!item.approval)
  const events=eventPages(given),people=peoplePages({...given,...events})
  const {render,actionAlerts}=pageFrame({...given,undecided,...events,...people,...accountPages(given),...gapPages(given),...overviewPages(given),
    ...requestPages(given),...taskPages(given),...workloadPages({...given,withApprovals})})
  return {render,actionAlerts,findPeople:people.findPeople}
}
