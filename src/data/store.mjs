// Everything that the rules of a workspace read and write. The rules know these names and no SQL, so another database
// would need other files here and no change in the rules.
import { assistantStore } from './assistant.mjs'
import { eventsStore } from './events.mjs'
import { noticesStore } from './notices.mjs'
import { peopleStore } from './people.mjs'
import { plansStore } from './plans.mjs'
import { requestsStore } from './requests.mjs'
import { rightsStore } from './rights.mjs'
import { shiftsStore } from './shifts.mjs'
import { tasksStore } from './tasks.mjs'
import { teamsStore } from './teams.mjs'
import { transactions } from './transactions.mjs'

export const openStore=db=>({
  ...transactions(db),
  assistant:assistantStore(db),events:eventsStore(db),notices:noticesStore(db),people:peopleStore(db),plans:plansStore(db),
  requests:requestsStore(db),rights:rightsStore(db),shifts:shiftsStore(db),tasks:tasksStore(db),teams:teamsStore(db)
})
