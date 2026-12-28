import { openStore } from './data/store.mjs'
import { permissions } from './permissions.mjs'
import { absenceRules } from './rules/absences.mjs'
import { commonRules } from './rules/common.mjs'
import { eventRules } from './rules/events.mjs'
import { exceptionRules } from './rules/exceptions.mjs'
import { leaveChecks } from './rules/leave-checks.mjs'
import { noticeRules } from './rules/notices.mjs'
import { peopleRules } from './rules/people.mjs'
import { requestRules } from './rules/requests.mjs'
import { savingRules } from './rules/saving.mjs'
import { shiftRules } from './rules/shifts.mjs'
import { taskRules } from './rules/tasks.mjs'
import { teamRules } from './rules/teams.mjs'
import { savedShifts } from './saved-shifts.mjs'

// Everything that can be asked of the system or changed in it, for the pages, the assistant and the scripts.
// Each subject has a file in "rules". They get the same tools here, and reach each other through "workspace".
export function accountWorkspace(db,clock=Date.now) {
  const workspace={},store=openStore(db)
  const tools={workspace,store,clock,rights:permissions(store),shifts:savedShifts(store,workspace,clock)}
  Object.assign(tools,commonRules(tools))
  const {methods:saving,...changes}=savingRules(tools)
  Object.assign(tools,changes)
  const {methods:checks,...effects}=leaveChecks(tools)
  Object.assign(tools,effects)
  const subjects=[saving,checks,...[peopleRules,teamRules,taskRules,shiftRules,exceptionRules,absenceRules,eventRules,requestRules,noticeRules].map(rules=>rules(tools))]
  return Object.assign(workspace,{moment:tools.moment},...subjects)
}
