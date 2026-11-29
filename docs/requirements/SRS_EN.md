# Software Requirements Specification
**Smart Workforce Management System**
Version 1.0 | 29 November 2026 | Design baseline

## 1. Purpose, scope and releases
### S-01 | Product objective | V1–V3
A web-based workforce management system for civilian organizations with dynamic
hierarchies. It centralizes users, requests, permissions and schedules to support
consistent, transparent decisions. The problem is manual planning amid changing
availability, overlapping tasks, uneven workloads, rest requirements and unexpected
changes. The schedule is the product centerpiece.

### S-02 | Core system | V1
Accounts, hierarchy, permissions and delegation, requests and approvals, transfers,
history, a basic manually editable personal/shared schedule and basic notifications.
Hebrew and English, a database, and one organization. Integrity, privacy and basic
concurrency protection apply from this release.

### S-03 | Smart management | V2
Task management and templates, scheduling algorithm, fairness metrics, automated
schedule updates, simulations, personal/shared drafts, version history and controlled
restoration, reporting and expanded notifications.

### S-04 | AI assistant | V3
A personal natural-language assistant for managers, for authorized analysis, explanations
and draft preparation. All official changes require human approval.

### S-05 | Boundaries and status | V1–V3
All project data and examples are synthetic and civilian. Each release will be tested and
documented. This document supersedes earlier drafts; release assignments for newly
added features are implementation proposals unless explicitly agreed. Remaining
decisions are identified in the final chapter.

## 2. Organization and authorization
### R-01 | Dynamic hierarchy | V1
*Trace: BR-046–056*

Variable-depth hierarchy; each user has one direct manager, except the root. Permanent
and temporary units can be archived and reactivated. Design proposal: one rooted, acyclic
tree; check active users and child units before archiving.

### R-02 | Roles and delegation | V1
*Trace: BR-021–035; 130–134*

Unit manager, deputy and employee. A manager may delegate all or part of their own
permissions, never permissions they lack. Revocation takes effect immediately even in
active sessions; prior lawful actions remain valid. Server-side authorization for every
protected action; audit permission changes.

### R-03 | Visibility and privacy | V1
*Trace: BR-021–035; 147–152*

Managers and deputies see their own, subordinate and peer units, not higher levels.
Employees see general information within their direct unit only, without others’ personal
reasons; direct reporting to a senior manager grants no managerial authority. Sensitive
reasons are accessible to approval participants and separately authorized users with
justification. Schedule/request visibility does not grant access to reasons or attachments.
Grant/revoke access with audit and server enforcement.

### R-04 | Manager requests and acting roles | V1
*Trace: BR-021–035; 110; 135–140*

Managers and deputies may submit requests; self-approval is prohibited. A manager can
designate an acting manager in advance; temporary permissions activate at the start of an
approved absence and expire at its end without changing permanent permissions. If no
acting manager is designated, notify the superior. Audit coverage changes. Root-manager
request routing and overlapping absences remain to be specified.

### R-05 | Transfers | V1
*Trace: BR-036–045*

Only the common higher-unit manager or an explicitly authorized deputy may transfer a
user. Temporary transfers preserve approvals; permanent transfers require reapproval of
future requests. Retain transfer history. Proposed: record dates and reason and send
notifications. Interim approval validity requires a decision.

## 3. Accounts, onboarding and submission
### R-06 | Onboarding | V1
*Trace: BR-057–062; 095–105*

Personal invitation or manager-created account; registration requires first and last name,
email, unique organizational identifier and password. Users cannot assign their own role,
unit or permissions. Design proposals: phone, email verification, expiring single-use
invitation and account states (pending, active, suspended, archived).

### R-07 | Login and profile | V1
*Trace: BR-057–062; 095–105*

One identifier field accepts email or organizational ID, plus a password field; both routes
identify the same account. Users edit phone, email subject to verification, password,
picture and language. Authorized managers edit name, ID, unit, role and permissions.
Proposed: email password reset and a separate immutable internal ID; Google sign-in is
outside V1.

### R-19 | Request fields and submission on behalf | V1
*Trace: BR-153–159; 182–187*

A detailed reason, departure date/time and return date/time are mandatory; return must
follow departure. Calculate duration and validate on the server. Identify the requester
automatically; a manager may submit for a subordinate without prior confirmation, record
submitter and beneficiary separately, notify the beneficiary and allow cancellation. Normal
approval routing applies; submission grants no additional authority. Avoid unnecessary
sensitive detail.

### R-20 | Attachments | V1
*Trace: BR-195–200*

Attachments are optional by default; the organization may require them by request type.
Required attachments must be present before submission. Documents are sensitive,
access is restricted, and file validity and authorization are checked server-side. Proposed
initial formats: PDF and images; types, size and security checks remain for design.

## 4. Approval routing and decisions
### R-08 | Configurable approval workflow | V1
*Trace: BR-001–020; 106–114*

Default: direct-manager screening followed by final approval by the authorized decision
maker. The organization configures the number of steps and authority at each step. A
manager may reject or forward; screening is not final approval. No self-approval.
Workflows are versioned; a request keeps its submission-time version, and new workflow
versions apply only to new requests. Preserve workflow history.

### R-09 | Recommendations, constraints and rationale | V1
*Trace: BR-001–020; 115–120; 220–226*

The direct manager supplies an essential or flexible recommendation, rationale and impact
assessment. A recommendation is not approval. Final approval creates a hard constraint.
Managers can compare authorized request reasons and their impacts. Show impact, block
hard-constraint violations, and permit soft-constraint exceptions only after warning and
rationale. A human decides. Rationale is optional for ordinary approval and mandatory for
rejection, cancellation of approval, soft-constraint exception and alternative proposal.
Separate visible rationale from internal notes; retain history.

### R-21 | Reminders, expiry and prioritization | V1
*Trace: BR-121–125; 201–206*

Remind approvers. A request undecided at the cutoff becomes Expired without creating a
hard constraint; notify the requester and retain history. Queue priority combines departure
proximity, waiting time and direct-manager recommendation, with manual sorting/filtering.
Priority does not decide approval or bypass hard constraints. Reminder timing, expiry
cutoff and priority weights remain unspecified.

### R-22 | Concurrent decisions | V1
*Trace: BR-126–129*

When multiple authorized actors act at the same step, the first valid successfully
committed operation wins. Reject stale actions, notify the user and refresh data. Decisions
are audited and not overwritten. Proposed implementation: optimistic concurrency control
and atomic updates.

## 5. Request lifecycle and changes
### R-10 | Modification and cancellation | V1
*Trace: BR-001–020; 160–164; 171–181*

Users may cancel their own requests without further approval. Any manager who
participated in approval and retains valid authority may cancel an approved request
without another approval cycle, with mandatory rationale. Cancellation removes its
constraint, updates the schedule according to release capabilities, and notifies the
requester and approvers; identity, time, rationale and original approval are retained.
Modification creates a linked request and full approval cycle; original approval remains
binding until the replacement is approved, and rejection preserves it. Block independent
overlapping active requests for the same user and direct the user to modification.
Proposed: rejected, cancelled or expired requests do not block new submissions.

### R-23 | Alternative proposal | V1
*Trace: BR-165–170*

A manager may propose alternative dates/times with rationale. Notify the requester and
require consent before approval continues. Alternatives remain subject to hard constraints;
consent is not final approval. Retain proposals and responses. Proposed: refusal returns
the original request to review rather than cancelling it. If changed details were approved
earlier, define which steps must be reviewed again.

### R-24 | Recurring requests | V1–V2
*Trace: BR-188–194*

A recurring request includes frequency and an end date. Approve all or a subset of
occurrences; validate each independently and make it a hard constraint only upon final
approval. Individual occurrences can be changed or cancelled. Proposed implementation:
a parent request linking independent occurrences. Complex recurrence is proposed for V2.

### R-25 | Communication and transparency | V1
*Trace: BR-207–219*

Each request has an access-controlled message thread. A manager can request more
information; notify the requester and retain the conversation. Awaiting Information is not
approval; proposed: resume the interrupted step after information is supplied. The
requester sees the full workflow, current step, handler identity, times and decisions, but not
internal notes. Retain the record after closure.

## 6. Request states and integrity
### R-26 | Consolidated state model | V1
*Trace: BR-106–125; 165–181; 207–226*

Functional states: Submitted, Pending Review at a specific workflow step, Pending Final
Approval, Awaiting Information, awaiting response to an alternative, Approved, Rejected,
Cancelled and Expired. Proposed: Superseded for an original replaced after approval of a
modification. Exact internal state names will be decided in detailed design.

### R-27 | Transitions and invariants | V1–V2
*Trace: BR-109; 115–120; 126–129; 141–146*

Early rejection does not advance. Screening, recommendation, waiting for information,
acceptance of an alternative and draft saving are not final approval. Only valid final
approval creates a commitment. An approved request is not automatically overwritten or
cancelled by a new one. Authorized formal cancellation is a separate action removing a
commitment, not permission to violate it. Design proposal: atomically commit approval,
constraint and authoritative update so failure is never presented as success.

### R-28 | Hard-constraint governance | V1–V2
*Trace: BR-115–120; 141–146*

No actor, including a fully authorized manager, may violate a hard constraint. Only
authorized actors can change an organizational hard rule after impact analysis and
validation, recording old/new values and actor identity. Block changes conflicting with
another hard constraint; existing approved commitments are not cancelled by a rule
change. Mandatory legal or safety rules cannot be bypassed through ordinary manager
permissions.

### AC-01 | Acceptance scenarios: requests and permissions | V1
Rejected screening does not advance. A rejected change preserves original approval.
Revocation prevents further action even in an existing session. Conflicting concurrent
approval does not overwrite a decision. An overlapping request is blocked. A requester
sees only authorized information. These are proposed acceptance tests for agreed
requirements, not executed test results.

## 7. Central schedule, tasks and constraints
### R-11 | Tasks and templates | V2
*Trace: BR-063–068*

Support recurring templates and one-off or recurring task instances, including routine work
and unexpected changes. Editing or cancelling one occurrence does not alter the whole
series. Proposed: retained history and states Draft, Scheduled, In Progress, Completed
and Cancelled.

### R-12 | Single source of truth and views | V1
*Trace: BR-075–082; 227–232; NFR-033–035*

One live authoritative schedule; no independent schedules for manual publication by
period. Home displays personal and authorized shared views. Weekly default, daily and
monthly options, simple switching. In V1 an authorized manager edits manually subject to
validation. Drafts are not visible to employees and do not change the authoritative
schedule.

### R-13 | Constraints and fairness | V1–V2
*Trace: BR-075–082; 115–120; 141–146*

Consider approved availability, overlaps, general qualifications, concurrent tasks,
workload, distribution, rest and breaks. Fairness is a weighted soft objective using task
count, hours, difficulty, rest and workload history; avoid concentrated load and display
transparent metrics to managers. Mandatory rest requirements are hard constraints. Task
weights and history window are for algorithm design; organizational settings cannot
bypass mandatory rules.

### R-14 | Schedule update and infeasibility | V1–V2
*Trace: BR-075–082; 174; 227–238*

V1 supports manual editing and basic availability updates; in V2 valid final approval
automatically updates the schedule without another publication step. Cancellation updates
it accordingly. Every update, including manual edits, must satisfy all hard constraints. If no
feasible solution exists, block the update, show conflicting constraints and offer allowed
remedies; the authoritative schedule remains unchanged. No remedy without authorized
approval or autonomous cancellation of commitments. Exact V1 automation boundary is a
design proposal to be detailed.

## 8. Drafts, collaboration and version history
### R-16 | Simulation, batch review and persistence | V2
*Trace: BR-083–094; 227–251*

A manager can select one or multiple requests, add/remove selections and simulate
cumulative effects in a draft. Validate constraints individually and across the group. Only
final approval updates the authoritative schedule. Drafts auto-save to the manager’s
account, are accessible across devices and can be deliberately deleted. Reopening
requires freshness checks.

### R-17 | Draft refresh and collaboration | V2
*Trace: BR-083–094; 239–245; 252–264*

Drafts reference an identified schedule version. A central change refreshes drafts
automatically, preserving valid selections and displaying differences/conflicts. Changed
results require renewed review; revalidate before approval. Owners can share with
authorized managers for view or edit and revoke sharing. Sharing grants no additional
data access or approval authority. Non-conflicting changes merge; conflicts require
authorized human resolution. No approval with unresolved conflicts and no overwrite of
official data. Retain change and resolution history.

### R-29 | Version history and restoration | V2
*Trace: After BR-264*

View previous versions and restore selected changes subject to permissions, preview and
validation against current hard constraints. Restoration creates a new version, never
deletes history or cancels existing approved requests. Audit all authoritative changes.

### AC-02 | Acceptance scenarios: scheduling and drafts | V2
A draft does not alter the official schedule. Central updates refresh drafts; changed
outcomes require renewed review. Non-conflicting changes merge and conflicts block
approval. Restoration preserves approved constraints. An infeasible update leaves the
schedule unchanged and displays an explanation. These are proposed test scenarios.

## 9. Notifications, AI and usability
### R-15 | Notifications and inbox | V1–V2
*Trace: BR-069–074; 121–125; 135–140; 165–187; 207–219*

In-app notification center and email; no push notifications at this stage. Events include
submission on behalf, decisions, changes, cancellations, alternatives,
messages/information requests, expiry, reminders, schedule/organizational changes and
acting coverage. Notify authoritative updates only after successful commit. Proposed:
read/unread state, history and links; no sensitive personal reasons in email. Handle
delivery failure separately from the business action.

### R-18 | Personal manager assistant | V3
*Trace: BR-083–094*

A personal Hebrew/English chat for authorized retrieval, summaries, explanations,
analysis and drafting. The assistant never independently changes official data, publishes
or sends notifications; changes require permissions, business-rule validation and explicit
human approval. Proposed: audit assistant actions and disallow unrestricted direct
database access.

### Q-01 | Usability and localization | V1+
*Trace: NFR-001–035*

Responsive web app for desktop, tablet and phone without installation. A fixed role-aware
home screen centers the schedule, with secondary information on separate screens.
Simplicity, consistent screens and clear messages. Hebrew and English with full text
direction, language selection and persisted preference. Code, component names and
technical documentation are in English.

### Q-03 | Maintainability and scalability | V1+
*Trace: NFR-001–035*

V1 serves one organization with a path toward isolated organizations. Maintainable,
testable code; incremental development, documentation, configuration and logging.
Architecture, technologies, deployment and solution methods will be selected in
subsequent stages.

## 10. Security, performance and acceptance
### Q-02 | Security, privacy and retention | V1+
*Trace: NFR-001–035; BR-130–152*

Server-side authorization for all protected actions; sensitive-data protection, encryption,
secure password hashing, periodic backups and restoration, audit actions and permission
changes, prevent sensitive data in logs, and restrict historical access. Archive departed-
user and old data; retention by data type, controlled deletion or anonymization under the
privacy policy. Proposed: login rate limiting. Retention periods, backup policy and
encryption details remain for design.

### Q-04 | Performance targets | V1–V2
*Trace: Final decision 4*

Capacity target: 1,000 registered users and 100 concurrent active users. Ordinary action
response time: at most 1 second. Schedule computation: at most 15 seconds in V2. These
are targets, not measured results. Define workload, data volume, scheduling problem size,
test environment and response-time measurement before assessing compliance.

### AC-03 | Success metrics and tests | V1+
*Trace: Final decisions 3–4*

Targets: zero hard-constraint violations, zero concurrent decision overwrites, and zero
unauthorized disclosures in test scenarios; automated tests for critical workflows, usable
UI, backup restoration and professional documentation. Test employee, manager and
deputy access including revoked permissions and direct server requests. Load and
recovery tests will demonstrate compliance under defined conditions; this is not a
guarantee of absolute security.

## 11. Traceability, remaining decisions and design gate
### D-01 | Release boundaries and remaining decisions
Basic schedule and notifications were moved to V1; advanced simulations, scheduling
algorithm and shared drafts to V2. Other new feature release assignments are proposals
based on complexity, not separate approval of every feature. Define the basic automatic-
update boundary and recurrence, attachment and notification scope per release. No
additional requirements interview is required before architecture work begins.

### D-02 | Unresolved edge cases
Root-manager request route; overlapping manager/acting-manager absences; action
permissions in peer units; validity pending permanent-transfer reapproval; open
modification whose original is cancelled; re-review after an accepted alternative; whether a
failed batch commits none or a valid subset. No alternative is treated as a final decision.

### D-03 | Design and implementation details
Exact expiry cutoff, reminder cadence, priority/fairness weights, rest and qualification
thresholds, additional account fields, attachment types and sizes, retention/backup policy,
availability metrics and performance test conditions. Transaction strategy, permissions
model, failure handling, database, architecture, technologies, deployment and detailed UI
are for design.

### T-01 | Traceability and source status
Based on Hebrew v0.2, the earlier English document and subsequent conversation
decisions. R-01 through R-18 and Q-01 through Q-03 are retained; new groups receive
new IDs. BR-001 through BR-105 references rely on prior documents’ traceability map, not
a complete verbatim record of each rule. BR-106 through BR-264 are integrated from
recorded decisions; later unnumbered decisions use topic references. Group references
may overlap.

### D-04 | Design gate
Version 1.0 consolidates requirements after the decision round. It is the baseline for
architecture, technology selection, data modeling, detailed design and incremental
development. It does not claim that the system has been built or tested.
