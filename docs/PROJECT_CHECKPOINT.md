# Workspace checkpoint

The authenticated workspace on main is the only application. See [startup and testing](DEVELOPMENT.md). Historical requirement reviews describe earlier milestones only. Verify the running server against the current source before reporting changes as live.

## Leave and one-time events

Only the owner may grant or revoke direct leave approval per team manager in People. A role or team change revokes it. Direct approval notifies the owner and requester. Managers may still forward a request instead.

When creating an event, choose the whole employee roster or specific employees within the selected team. Save that selection at creation. Only invitees see the event on their personal calendar and receive invitation and cancellation notices. Employees do not have an event management tab.

## Team structure and event staffing

Each team shows a manager and deputy slot above its members. The owner can assign a deputy without granting approval authority. Changing role or team clears the appointment. Run node src/seed-roster.mjs only for synthetic examples. This adds up to eight preview accounts per team in the first three active teams.

The owner can send a staffing request to a team manager or staff an event directly. Managers select mandatory participants and can fill the remaining seats in order of lowest scheduled hours over the preceding seven days. Bars show a relative score, with approved absences, overlaps and less than eight hours of rest excluded. Invitations are sent only after confirmation. Recheck availability on submission.

## Appointments and delegated leave approval

People offers manager appointment and replacement inside each team, including unassigned accounts. The permissions dialog saves one checklist per person. Team managers default to all 12 team rights. Deputies default to none except previously granted direct approval. The owner controls manager rights and can edit deputy access. A manager can delegate only team rights they hold and only when delegation is enabled. Removing an action from the manager also removes it from the deputy. Forwarding requests remains available for escalation. Appointments and transfers remain owner-only.

## Event notifications and replies

A staffing handoff creates an in-app notice and a persistent action banner for the receiving team manager. The visible page polls for pending actions every 30 seconds. Direct team-manager events request individual responses and can include the owner in the requested headcount. Pending invitations appear on personal calendars. Declined invitations do not count as attendance. Responses notify the organizer. Existing assignments made by the owner or through an owner staffing handoff keep their original behavior.

The invitation changes await the combined test session requested by the user.

## Saved shifts

Planned shifts are stored in `saved_shifts` and every page reads them from there. Any change to tasks, staffing, approved leave, teams or events plans the shifts that have not started again, in the same transaction. A shift is locked once its local start time passes. Its people, title and team then stay as recorded, including after a transfer or a cancelled task. A person with the staffing right can correct who worked a locked shift.

`shift_changes` records who changed the people on an existing shift, when, and the names before and after, including shifts removed from the plan. New shifts are not logged. People with the staffing right see this in the shift window. A database from before this version stores its first plan when the server opens it, so earlier shifts reflect the team at that moment.

Code that changes the roster, tasks, leave or events outside `accountWorkspace` must call `syncShifts` in its transaction.

## Accounts and access

- An owner removes a person from the profile page. In one transaction this ends their sessions, blocks sign-in, closes undecided requests, declines future activities and replans later shifts. History stays. `account_removals` records who removed and restored whom. A restored person has no team until assigned.
- `workspace_owner` holds any number of owners. An owner can appoint another, hand over the role or release an owner, but never the last one. `owner_changes` keeps the log. Existing databases are converted when opened, and earlier server versions cannot write to them afterwards.
- Pilot accounts sign in by email. Older usernames still work, and those accounts can add an address on the account page. `directory.sqlite` stores the address, when it was confirmed, and hashed single-use links in `account_links`.
- With mail configured (`src/mailer.mjs`), an account is created only after the address is confirmed. Replies never reveal whether an address has an account. Each address receives at most three links an hour.
- Without mail, an owner can issue a 24-hour password link for a person whose address is unconfirmed. This is refused for owners and for confirmed addresses.

## A team managed by the main manager

- The main manager can manage one team directly. "פתיחת צוות בניהולי" on the people page creates it, and the manager list of an existing team offers it as well. It is stored as an ordinary `manager` membership of the owner.
- The role stays `owner`, so access to all other teams is unchanged. The roster leaves the owner out, so the planner never assigns them.
- Requests in that team need one decision, by the owner or by a deputy with the right. Other teams keep both steps.
- Handing the team over or archiving it ends the membership. The owner never becomes an employee.

## Exceptions in the workload

- `src/workload-exceptions.mjs` finds what the top of the workload page shows. Only people who stand out are listed.
- Passed limits, from now on: a stretch over the usual limit of the team, standby included, and less than 8 hours of rest between active shifts.
- Far above the team, over one week back and two ahead: at least 1.5 times the middle of the team in active or active night hours, more than one whole shift above it, and at least 4 hours above it for every week the team has shifts in. Standby with sleep is not active work here. People are compared only inside their own team.
- When a change makes someone pass a limit, the team manager gets a notice once. In a team without a manager it goes to the main manager.
- `src/exception-solutions.mjs` offers ways out to whoever may change shifts: hand a shift over, trade shifts, or keep the limit and leave a place open. An answer never makes another person an exception. The commander sees the effect first, and the change is saved only if it is still the one that was shown. It stays as a manual choice.
- A passed limit waits for the decision of whoever may change shifts. Without a decision the schedule stays as planned. People far above their team are information only.
- Approving (`exception_approvals`) changes nothing in the schedule. It covers the same person and hours until the stretch gets longer or the rest gets shorter, and it can be undone.
- Not approving takes the person off as few shifts as possible and leaves the places empty. `shift_refusals` keeps automatic planning from putting them back in those hours, without treating them as on leave. Choosing them by hand for that shift removes the refusal. The empty places are listed first on the workload page, with people who can take them without a new exception.
- One approval covers one exception. Another one of the same person that touches the same hours has to be decided on.
- A shift with a manual choice keeps its hours, with the rest of that task's day, whatever is planned again. Places that a manual choice leaves empty do not make the planner look for other hours or move other people.
- A manual choice in the schedule that causes a new exception, or an open place in another shift, is shown first and saved only after a confirmation.
- A new plan for a rotation tries the same ways to fill its places as a known plan, and then passes shifts on between people to leave fewer stretches over the usual limit. "Plan again" moves people only for a real gain: fewer open places, then fewer such stretches, then a clearly more even division (`worthMoving`). Otherwise the schedule stays as it is.
- Every action that needs a plan runs in `perform` (`src/account-server.mjs`): the plan is made by a worker on a copy of the database, and the action then runs here with it. If the schedule changed on the way the plan is made again, and after three tries it is made on the main thread.
- "Plan again" runs in the background, once at a time for each team. The page shows that it is running and then the result. If the team's schedule changed meanwhile, nothing is saved and the page says so.

## AI assistant and urgent absences

- An assistant only reads and prepares. `assistant_changes` holds each proposal with its effect and a digest of the shifts it changes. The commander approves on the site, and the change is saved only if it does exactly what the digest says. It is marked as approved in the same transaction, so it cannot be made twice. A proposal expires after 12 hours.
- Titles of proposals are written by the site, so the assistant cannot describe a change as something else.
- Reasons of leave requests, contact details and identity numbers never reach the assistant. Real data waits for approval of the organization.
- `assistant_keys` holds only hashes. Up to five for an account, for 90 days, for questions only or for preparing as well. The main manager cannot create one while looking at another account.
- The right `away` lets a commander mark someone as unavailable for up to three days without a leave request (`urgent_absences`). Planning treats it as an approved leave. Managers whose rights were never changed have it. A manager with a chosen list of rights gets it only when the main manager ticks it.
- A shift that has started does not change by itself when someone in it is marked as unavailable.
