# Workspace checkpoint

The authenticated workspace on main is the only application. See [startup and testing](../README.md). Historical requirement reviews describe earlier milestones only. Verify the running server against the current source before reporting changes as live.

## Leave and one-time events

Only the owner may grant or revoke direct leave approval per team manager in People. A role or team change revokes it. Direct approval notifies the owner and requester. Managers may still forward a request instead.

When creating an event, choose the whole employee roster or specific employees within the selected team. Save that selection at creation. Only invitees see the event on their personal calendar and receive invitation and cancellation notices. Employees do not have an event management tab.

## Team structure and event staffing

Each team shows a manager and deputy slot above its members. The owner can assign a deputy without granting approval authority. Changing role or team clears the appointment. Run node src/seed-roster.mjs only for synthetic examples. This adds up to eight preview accounts per team in the first three active teams.

The owner can send a staffing request to a team manager or staff an event directly. Managers select mandatory participants and can fill the remaining seats in order of lowest scheduled hours over the preceding seven days. Bars show a relative score, with approved absences, overlaps and less than eight hours of rest excluded. Invitations are sent only after confirmation. Recheck availability on submission.

## Appointments and delegated leave approval

People offers manager appointment and replacement inside each team, including unassigned accounts. The permissions dialog saves one checklist per person. Team managers default to all 11 team rights. Deputies default to none except previously granted direct approval. The owner controls manager rights and can edit deputy access. A manager can delegate only team rights they hold and only when delegation is enabled. Removing an action from the manager also removes it from the deputy. Forwarding requests remains available for escalation. Appointments and transfers remain owner-only.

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
