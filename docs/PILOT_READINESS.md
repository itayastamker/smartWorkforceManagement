# Pilot release review

24 December 2026 · Local working tree based on `c367207` · Node.js 24.22.3 on Windows

**Decision.** Ready for a local walkthrough with synthetic civilian examples. Public distribution and use with real staff data are pending. This review applies to the working tree. It does not certify a running hosted service.

> Update, 26 December 2026. Accounts now have a name and email address, optional email confirmation and password recovery, removal of people, and several owners. See "Accounts and access" in the [checkpoint](PROJECT_CHECKPOINT.md). Sending through the real mail service has not been tested.

## Evidence

`node --test tests/*.test.mjs` passed 40 of 40 tests. The suite exercises the original local workspace and the optional multi-workspace pilot.

| Area | Observed locally | Limits |
| --- | --- | --- |
| Onboarding | A new owner creates an empty or prefilled team. An invitee joins the selected team as an employee. | Pilot logins use unique synthetic aliases or account IDs. There is no email verification or password recovery. |
| Isolation | Two owners using identical team IDs cannot see each other's profiles or change each other's tasks in the tested cases. | Each workspace has a separate SQLite file. The directory maps accounts and sessions. One workspace per account. |
| Profile pictures | Each person can add or remove their own picture. It is visible to the main manager and their team. | Pictures are real personal data if people upload their own. Agree on consent and deletion before any hosted use. |
| Invitations | A code expires in 24 hours, is superseded by a new code for that team and can be revoked. A code for one person works once, also when two people use it at the same moment. A code for a whole team works for everyone who has it, and the main manager sees who joined with it. | Codes are distributed manually. The pilot disables account impersonation, ID collection and photo uploads. |
| Permissions and requests | Appointments, revocation, forwarding, approval and cancellation work in tested workflows. Simultaneous approval and rejection result in one committed decision. | A team manager is needed to receive employee requests. Owner, manager and employee accounts are distinct. |
| Scheduling | A confirmed event reserves the participant's time and eight hours of rest. Conflicting leave and event approvals are blocked in both tested orders. Cancellation releases the slot. | The roster can be recalculated from present membership. Historical assignments do not have an immutable ledger. The planner can show unfilled positions. |
| Recovery | Restart preserved the test session. A separate restore recovered both test workspaces and discarded old sessions and unused codes. | Off-host backup automation, alerting and a hosted restore drill remain open. |
| Presentation | Hebrew page direction and the text of the new forms were checked locally. | A browser reached the prior server at port 3014. Desktop, phone and tablet interaction with the new build remain unverified. |

## Local performance check

`node scripts/pilot-load.mjs` creates ten fresh workspaces with 100 accounts each. Each workspace has one team, two daily tasks for seven days, and ten pre-authenticated sessions. Each round requests overview, requests, calendar, workload and people pages concurrently using 100 different sessions. Timing includes reading the HTML response. It excludes login, browser rendering, assets and remote network latency.

| Round after read optimization | Median | 95th percentile | Slowest | Errors |
| --- | ---: | ---: | ---: | ---: |
| 1 | 534 ms | 947 ms | 979 ms | 0 |
| 2 | 339 ms | 652 ms | 688 ms | 0 |
| 3 | 374 ms | 680 ms | 711 ms | 0 |

Before optimization 120 of 300 requests exceeded one second. In this repeat run none exceeded one second. Performance varies by host and workload. Repeat with sustained writes, logins and larger rosters before assessing the full Q-04 target.

## Walkthrough before a pilot

1. Follow the [local startup instructions](DEVELOPMENT.md). On a phone-sized screen and desktop, create a workspace with samples. Inspect the calendar, assigned names and hours. Check Hebrew direction, dates, narrow-screen navigation, zoom and keyboard operation.
2. From People, issue a code. In a separate browser profile, join with a synthetic alias. Confirm the owner can appoint that account as manager. Repeat with a fresh code for an employee. Check copying, expired codes and error recovery.
3. Create a shift and submit an absence. Forward it as manager and approve as owner. Verify calendar, workload and notices. Cancel and verify recalculation. Try the same approval again in a stale tab.
4. Schedule a one-off event and answer from the invited account. Check both personal and shared calendars. Try a conflicting manual assignment, cancel the event and verify the released time.
5. Create a different workspace and verify separation across directory, calendar, tasks, workload, requests and notifications. Sign out and confirm the session cannot reopen a private page.

## Hosting checklist

- Keep all databases, backup directories, credentials and local environment files outside Git. Review the exact file list and run the tests on the proposed branch before release. Use only the existing account server.
- Run a Linux Docker build and smoke test. The image copies server modules and styles. The initializer prepares the dedicated data mount and drops privileges to the Node user. The Linux runtime and filesystem permissions have yet to be exercised.
- For a future Railway trial, recheck the workspace plan, remaining credit and spend controls before provisioning. Use one process, one dedicated writable volume at `/data`, a generated HTTPS domain and `/healthz`. The server reads `PORT` and `RAILWAY_PUBLIC_DOMAIN`. Set `ACCOUNT_PUBLIC_ORIGIN` only for an exact alternative HTTPS origin. Leave `ACCOUNT_DB` unset. The default pilot limit is 50 workspaces, configurable from 1 through 100 via `ACCOUNT_PILOT_LIMIT`.
- Verify the domain, secure cookies, form origin checks, a restart with the volume attached and rollback to a known working image. Monitor errors, response latency, storage and credit use. Do not invite users until the hosted checks pass.
- Confirm a contact for feedback, privacy notice, deletion procedure, support path and abuse limits. The local throttle is in memory. It is not distributed. The pilot cap is a capacity bound and does not protect against scripted account creation.

## Backup and restore

With `ACCOUNT_PILOT_DIR` set, run `node src/backup-pilot.mjs <new-private-directory>` during a maintenance window. The parent directory must exist and the output directory must be new. The tool locks the source databases against writes, copies them and checks integrity and foreign keys. Only use the completed `verified` subdirectory. Treat it as confidential. Store backups separately from the live volume.

Restore to a fresh private location. Start a single pilot process with that copy, sign in again, verify several teams and compare assignments. Replace the active mount only after the restored copy passes verification. Preserve the previous volume for rollback. Restores invalidate sessions and outstanding invitation codes.

## Full product gaps

The [requirements baseline](requirements/SRS_EN.md) describes a broader product. For real organizations address account recovery, revocation and deletion, privacy and retention, permission auditing, protected history, explicit conflict resolution and tested recovery. The pilot does not cover arbitrary hierarchy depth, acting-manager windows, temporary transfers, full manager request routing, request replacements and alternatives, attachments, email delivery or English localization. Weekly templates, shared drafts, version restoration and the AI assistant belong to later milestones.
