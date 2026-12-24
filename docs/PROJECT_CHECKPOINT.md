# Workspace checkpoint

The authenticated workspace on main is the only application. See [startup and testing](../README.md). Historical requirement reviews describe earlier milestones only. Verify the running server against the current source before reporting changes as live.

## Leave and one-time events

Only the owner may grant or revoke direct leave approval per team manager in People. A role or team change revokes it. Direct approval notifies the owner and requester. Managers may still forward a request instead.

When creating an event, choose the whole employee roster or specific employees within the selected team. Save that selection at creation. Only invitees see the event on their personal calendar and receive invitation and cancellation notices. Employees do not have an event management tab.

## Team structure and event staffing

Each team shows a manager and deputy slot above its members. The owner can assign a deputy without granting approval authority. Changing role or team clears the appointment. Run node src/seed-roster.mjs only for synthetic examples. This adds up to eight preview accounts per team in the first three active teams.

The owner can send a staffing request to a team manager or staff an event directly. Managers select mandatory participants and can fill the remaining seats in order of lowest scheduled hours over the preceding seven days. Bars show a relative score, with approved absences, overlaps and less than eight hours of rest excluded. Invitations are sent only after confirmation. Recheck availability on submission.

## Appointments and delegated leave approval

People offers manager appointment and replacement inside each team, including unassigned accounts. The permissions dialog lets the owner grant or revoke direct leave approval per manager. A manager with that authority can grant the appointed deputy approval of pending teammate requests only. Self-approval, cross-team actions, rejecting and forwarding as deputy are blocked. Changing the deputy or manager or revoking manager approval clears the dependent grant.
