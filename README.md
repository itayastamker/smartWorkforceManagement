# Smart Workforce Management

A web-based workforce management system for civilian organizations with dynamic organizational hierarchies.

**Project status:** Requirements baseline complete; system design is the next phase. Implementation has not started.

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
