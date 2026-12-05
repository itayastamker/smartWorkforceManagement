# Smart Workforce Management

A web-based workforce management system for civilian organizations with dynamic organizational hierarchies.

**Project status:** Public browser prototype UI 0.9.2 passed automated tests and the Pages deployment in CI run 75; the public UI version was not independently checked. A newer local Work session was reported by the user, but its source has not been recovered; see the checkpoint before continuing. The earlier local Node/SQLite prototype is separate. The full V1 specification remains in progress.

- [Current project checkpoint and requirement status](docs/PROJECT_CHECKPOINT.md)
- [Public demo](https://itayastamker.github.io/smartWorkforceManagement/)

## Run the demo

Install Node.js 24 LTS, clone this repository and run these commands from its root. No npm dependencies are required.

```sh
node --test tests/workflow.test.mjs
node src/server.mjs
```

Open http://localhost:3000. The first run seeds the current week with five community-centre shifts. To try the approval path, submit a request as Alex Lee, switch to Casey Reed to forward it with a note, then switch to Robin Blake for the final decision. If a shift conflicts, reassign it before approving. Switch back to Alex to inspect the decision history or cancel.

The demo runs on loopback and stores changes in `workforce-demo.sqlite` in the working directory. Set `DEMO_DB` to select another database and `PORT` to change the port. The account selector simulates four identities for a single local tester. Authentication, broader organizational permissions, localization and production deployment are pending.

### Implementation

The Node HTTP layer renders the schedule and processes forms. SQLite transactions in the store commit each decision with its audit entry. The employee, direct reviewer and final reviewer have different actions. Version checks reject stale decisions. An approved absence blocks conflicting assignments, and an existing assignment blocks conflicting final approval.

## Problem

Manual workforce planning becomes difficult when availability changes, requests overlap, responsibilities differ, and managers must balance competing constraints. This project aims to centralize the approval process and provide a single authoritative schedule.

## Planned releases

| Release | Scope |
| --- | --- |
| V1 — Core system | Accounts, hierarchy, access control, delegation, requests, configurable approvals, basic schedule and notifications. |
| V2 — Smart management | Constraint-based scheduling, fairness metrics, automated updates, simulations, collaborative drafts, and version history. |
| V3 — AI assistant | Authorized natural-language analysis and draft preparation, with explicit human approval for official changes. |

Hard constraints must always be respected. Privacy, authorization, and data integrity are design priorities from V1.

## Documentation

- [Software Requirements Specification — v1.0 (English)](docs/requirements/SRS_EN.md)
- [Architecture](docs/architecture/)
- [Diagrams](docs/diagrams/)
- [Architecture Decision Records](docs/decisions/)

## Repository structure

```text
docs/
  requirements/
  architecture/
  diagrams/
  decisions/
src/
tests/
```

## Engineering goals

- Traceable requirements and automated tests for critical workflows.
- Server-side access control and concurrency protection.
- A responsive web interface in Hebrew and English.
- Capacity targets: 1,000 registered users and 100 concurrent active users; performance targets are documented in the SRS and have not yet been measured.

## Development roadmap

- [x] Requirements analysis and SRS baseline
- [ ] High-level design and technology selection
- [ ] Low-level design and database modeling
- [ ] Backend implementation and automated tests
- [ ] Frontend implementation
- [ ] Containerization and deployment
- [ ] Advanced scheduling and AI-assisted features

All examples and development data will be synthetic and civilian. No real personal or organizational records belong in this public repository.
