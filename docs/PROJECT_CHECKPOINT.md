# Project continuation checkpoint — 2026-12-05

This is the durable project handoff for a synthetic civilian workforce-management portfolio project. It complements, does not replace, [the requirements baseline](requirements/SRS_EN.md). All real personal, organizational and operational data must stay out of the public repository. The public browser demo is not a production or operational system.

## Latest local Work session — 2026-12-05, 19:26 Israel time (unrecovered)

The user identified a newer local browser prototype at `http://127.0.0.1:3012/?sample=clean` as their actual last working version. A screenshot of the previous assistant's report states that Microsoft Edge checks covered opening profiles, navigating back to the organizational tree, and denying access to a profile outside the team; profiles were based on demo accounts. This is user-supplied session evidence, not an independent verification of the implementation. The Work session source files, Git status, exact version and full change list are unavailable in this chat. Do not assume they were pushed, do not label them DONE on main, and do not overwrite or discard a recoverable Work copy.

Recovery priority: recover and compare the original local source or backup before new development; if unavailable, reconstruct the evidenced features for synthetic civilian demo accounts on a separate branch with regression tests and document the differences. Acceptance checks: open a permitted demo profile; return to the organizational tree; reject a direct or UI-based attempt to open an out-of-scope profile; retain prior features and bilingual behavior. Do not expose sensitive data or treat client-side filtering as production authorization. Preserve all existing commits.

## Verified checkpoint

- Repository: `itayastamker/smartWorkforceManagement`, main branch.
- Latest reviewed UI version: 0.9.2, commit `de00772edd17e6997d9dfee15fbd5dd6da99ad2a`.
- [CI run 75](https://github.com/itayastamker/smartWorkforceManagement/actions/runs/47525659477) on commit `6de3f3aefcbf59085455911b2146431e683630a5`: test and deploy jobs both succeeded, including all three test suites and the Pages deployment step. The deployed UI was not independently opened in this chat; this run does not establish recovery of the later local Work changes.
- [CI run 73](https://github.com/itayastamker/smartWorkforceManagement/actions/runs/47525314754): test job passed (Node workflow, legacy browser workflow, integrated public browser suite); deploy job failed, "Deployment failed, try again later."
- [CI run 69](https://github.com/itayastamker/smartWorkforceManagement/actions/runs/47525061119): v0.9.1 tests and deploy passed.
- Public URL: https://itayastamker.github.io/smartWorkforceManagement/ . A query-string version is not proof of deployment.
- `demo/index.html`, `demo/planner.js`, `demo/planner.css`: public RTL/LTR browser demo; simulated account selector and browser localStorage key `company.integrated.demo.v3`. No production authentication, shared database, or server enforcement.
- `src/server.mjs`, `src/store.mjs`: separate earlier Node/SQLite civilian prototype with versioned approvals and manual assignments. Not connected to the current public UI. `demo/requests.html` is another legacy demo.
- Tests: `tests/workflow.test.mjs`, `tests/browser_workflow.py`, `tests/public_demo.py`; deployment workflow `.github/workflows/test.yml`.

## Requirements traceability

Legend: DONE = implemented in demo, not production; PARTIAL = material limitations; TODO = not implemented in current UI.

| ID | Requirement | Status and evidence |
|---|---|---|
| D01 | Responsive, simple Hebrew/English UI, RTL, schedule-centric home, light/dark mode | DONE in demo; language query parameter, per-person local theme, desktop/mobile browser smoke tests. Language preference not fully persistent; actual design/accessibility audit pending. |
| D02 | Hierarchy, top manager, two group managers, 12 fictional members per group; switch to any demo account | DONE for fixed fixture (27 accounts); dynamic hierarchy, deputies, assistants, nested groups, delegations and real login TODO. |
| D03 | Onboarding by invitation or manager; unique ID/email login, password, profile | TODO. Demo role selector is not authentication. |
| D04 | Personal and group calendars, weekly grid/daily agenda | DONE in demo. |
| D05 | Create recurring weekly task definitions; add manual dated definitions | DONE in demo; editing existing individual definitions and flexible recurrence PARTIAL. |
| D06 | Named reusable weekly template with multiple tasks and date-range copies | DONE in demo; per-group, full future Sun–Sat weeks, max 16 at once, duplicate application blocked, copy independence tested. Applying a replacement to an already configured week and arbitrary partial weeks TODO. |
| D07 | Monthly/custom-range calendar and entire configured period | DONE in 0.9.2 tested code; up to 366 days; personal view only saved assignments; group overview shows definitions, not authoritative assignments. Whole-period button derives bounds from dated definitions/templates, not a distinct period record; events-only dates not included. Initial deployment failed; subsequent run 75 succeeded. |
| D08 | Leave request with dates/reason; direct screening/reject or forward with essential/flexible recommendation; senior final approval; approved leave displayed on calendar | DONE in fixed demo workflow; pending request not a commitment. Root request route, configurable approval stages, submission on behalf, attachments TODO. |
| D09 | Visibility: peers within own group see status only; managers see peer-group status, own group's details; top manager sees all | DONE at UI level; tested hidden reasons/search and cross-group access; actual authorization/security TODO. |
| D10 | Modify approved leave via new request, preserve old until replacement approved; cancel and notify | PARTIAL: linked replacement and cancellation exist; manager cancellation, reason requirement, edge cases, historical leave state not complete. |
| D11 | Request impact preview and no change until final decision | PARTIAL: first-week preview and simulated updates only; no batch or saved draft; no atomic official schedule commit; infeasibility not fully blocked. |
| D12 | Create one-off shared event, manual participant count and selection, notifications, agenda optional with dated items and custom labels, multi-day | DONE for fictional civilian events; exact required count and selection cap; agenda changes audited. |
| D13 | Edit name/time, availability buffer before/after, separate original and extended windows | PARTIAL: before/after manager settings in 15-min steps up to 48h; confirmed future details editable by creator/top manager; no editing participant list/count after approval, no invitation list edit; existing RSVPs not reset after time changes; started events locked. |
| D14 | Manager creates own event and invites other managers; accept/decline; selected members notified without RSVP | DONE for demo, tested; manager invitees separate from selected members; only peer/senior managers invited, not arbitrary users; invitation overlap validation incomplete. |
| D15 | Cancel future event, remove from active calendars/tasks, notify, retain history | DONE for cancellation; exact rollback to pre-event schedule TODO, only removing event restriction in current demo. No unsafe overwrite of intervening decisions. |
| D16 | Show approved one-off event in week grid/daily agenda and weekly task list | DONE in demo. Drafts in manager task list, only confirmed calendar items; selected person's personal view. |
| D17 | Preserve started/past weekly plan; archive completed event and correction notes | PARTIAL: local week snapshot freezes started slots; first-visit past estimates are not verified attendance; separate archive, no shared append-only audit DB; historical absence state not immutable. |
| D18 | Civilian demonstration of schedule changes, regular definitions retained, approved constraints and missing assignment warning | PARTIAL: existing prototype with greedy local simulation, no guaranteed complete solution or transactional rejection; no manual assignment override in current public UI; no real-world operational use. |
| D19 | Workload reporting: routine/night/one-off hours with red event segment | DONE for reporting planned civilian demo hours; event duration clipped to displayed week, buffers excluded, historical overlaps may double count, no proof of attendance; cross-week fairness and optimization TODO. |
| D20 | Manager overview with pending approvals, pending events, missing participants, unanswered invites | DONE: clickable attention tiles. Separate incomplete-plan tile and consolidated error resolution TODO. |
| D21 | In-app notifications and read/unread | DONE locally; email, cross-device delivery, retry and reliable notification persistence TODO. |
| D22 | Transfers, deputy coverage, permission grant/revoke, alternative proposals, recurring leave, reminders/expiry, request thread | TODO, SRS requirements R-01–R-05, R-21–R-25. |
| D23 | Version history, collaboration, controlled restore, authorized drafts, manager AI | TODO apart from basic local snapshots and individual preview. AI is later phase; human authorization required for any official action. |
| D24 | Server-side DB, REST API, secure authentication/authorization, concurrency, logging/config, backups, Docker, performance, production deployment | PARTIAL only in legacy prototype: SQLite and version checks; current public UI not integrated; full architecture, testing, security and operational readiness TODO. |
| D25 | Automated testing and publication | Test suite passed for 0.9.2; initial publication failed but run 75 succeeded. Limited browser/unit fixtures do not establish exhaustive correctness; cross-browser/accessibility/load/security tests pending. |

## Known issues and next continuation

1. First recover or reconstruct the newer local Work features described above. Run 75 succeeded; independently confirm the version shown in the public UI and report CI results.
2. Treat demo as prototype. Consolidate a feature/acceptance-test matrix and update this file when changing requirements.
3. Address generic product gaps: editable event participants/count and invite list; proper revision history and conflict/approval revalidation; clear permission messaging; explicit configured period record, range bounds including dated events where authorized; consistent long-view privacy; generic controlled version history/restore with current validation.
4. Next major engineering milestone: architecture and data model, real authentication, server-side role/privacy authorization, transaction/audit history, shared database, integrate frontend with backend, proper REST API and tests; no sensitive or operational examples.
5. Preserve user preference: practical, incremental building first, explanations and learning afterward; clean simple bilingual RTL/LTR UI; portfolio project suitable for explaining architecture, design decisions and tests in interviews. Original learning roadmap: requirements -> system design and SOLID/SRP -> controller/service/repository/database -> data model -> REST and validation -> generic scheduling concepts -> tests/error handling -> logging/config -> frontend -> Docker/deployment. Do not claim complete V1/V2/V3.
6. At the start of a new chat about this project, read this checkpoint, SRS and latest commits/CI. Ask only for genuinely missing decisions; do not recreate or overwrite the repo. Continue updating this checkpoint rather than relying on cross-chat memory.

