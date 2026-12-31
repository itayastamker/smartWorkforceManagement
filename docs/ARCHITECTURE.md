# Architecture

One Node.js process, one SQLite file for each workspace, HTML made on the server, and no runtime packages.

```mermaid
flowchart TD
  person[Browser] -->|pages and forms| http
  program[AI assistant] -->|JSON at /mcp| http
  subgraph process[One Node.js process]
    http[Requests<br/>src/http] --> rules[Rules<br/>account-workspace<br/>src/rules]
    http --> pages[Pages<br/>src/pages<br/>workspace-*]
    pages -->|read| rules
    rules --> planner[Planner<br/>saved-shifts, shift-optimizer<br/>even-plan, schedule-balance]
    planner --> check[Second opinion<br/>plan-check]
    rules --> data[Queries<br/>src/data]
    http -.->|long work| threads[Worker threads<br/>leave-check]
    threads -.->|on a copy of the data| rules
  end
  data --> db[(SQLite)]
```

Each arrow points at what a part knows. Nothing points back: the rules know no pages and no requests, the queries know no rules, and the planner knows only tasks and people. [`layers.test.mjs`](../tests/layers.test.mjs) checks this in every file, so a change that mixes them fails.

## Who does what

| Part | Files | Responsibility |
| --- | --- | --- |
| Start | [`account-server`](../src/account-server.mjs), [`site`](../src/site.mjs) | Opens the server and gives each part what it uses |
| Settings | [`account-config`](../src/account-config.mjs) | Reads and checks every setting once. See [configuration](CONFIGURATION.md) |
| Requests | [`src/http`](../src/http) | Addresses, sessions, forms, limits on attempts and answers |
| Pages | [`src/pages`](../src/pages), [`workspace-calendar`](../src/workspace-calendar.mjs), [`workspace-layout`](../src/workspace-layout.mjs) | HTML |
| Rules | [`src/rules`](../src/rules), joined in [`account-workspace`](../src/account-workspace.mjs) | One file for each subject: people, teams, tasks, shifts, exceptions, absences, requests, activities and notices. [`permissions`](../src/permissions.mjs) says who may do what |
| Queries | [`src/data`](../src/data) | All the SQL of a workspace, by subject, with a name for each query |
| Planner | [`shift-optimizer`](../src/shift-optimizer.mjs), [`even-plan`](../src/even-plan.mjs), [`schedule-balance`](../src/schedule-balance.mjs), [`schedule`](../src/schedule.mjs) | Turns tasks and people into shifts |
| Saved plans | [`saved-shifts`](../src/saved-shifts.mjs) | Plans again when something changes, locks what has passed and records the difference |
| Second opinion | [`plan-check`](../src/plan-check.mjs) | Checks each plan before it is saved. Shares no code with the planner |
| Files on disk | [`account-db`](../src/account-db.mjs), [`pilot`](../src/pilot.mjs) | The tables, and a directory of separate workspaces with their sign-ins |
| Long work | [`change-runner`](../src/change-runner.mjs), [`leave-check`](../src/leave-check.mjs) | Plans in other threads, and changes that wait for a plan |
| Assistant | `assistant-*` | The JSON interface, keys, and changes that wait for approval |
| Log | [`log`](../src/log.mjs), [`request-log`](../src/request-log.mjs) | One line for each event. See [logs](LOGGING.md) |

## Where a new thing goes

| To add | Change |
| --- | --- |
| Something people can do | A method in the `src/rules` file of its subject, which checks the permission and saves in one transaction |
| A query | A named query in `src/data` |
| A page or a form | `src/pages` for the HTML, and `src/http/forms.mjs` for what the form sends |
| Something the assistant can do | [`assistant-tools`](../src/assistant-tools.mjs), on top of the same method |

## Approving a leave, step by step

```mermaid
sequenceDiagram
  actor Manager
  participant Server as Requests
  participant Worker as Worker thread
  participant Rules
  participant DB as SQLite
  Manager->>Server: Approve
  Server->>Server: Session, origin, permission
  Server->>Worker: Plan without this person
  Worker->>DB: Copy the data
  Worker-->>Server: A plan
  Server->>Rules: Approve with this plan
  Rules->>Rules: Check the plan again
  alt Places would stay open
    Rules-->>Manager: A warning that needs a second confirmation
  else
    Rules->>DB: Decision, shifts, history and notices in one transaction
    Rules-->>Manager: The updated page
  end
```

The plan is made on a copy so that everyone else's pages keep opening. If the schedule changed meanwhile, the plan is made again.

## Decisions

| Decision | Why | What it costs |
| --- | --- | --- |
| SQLite and not a database server | Real transactions (ACID) with nothing to install or run. One organization fits in one file | One server process. Many servers would need another database |
| A saved plan and not a cache | A page reads shifts that were already worked out. They change only together with the data they came from, in the same transaction, so there is nothing to expire or evict | Every change has to plan again |
| Planning in worker threads | It can take seconds, and other visitors do not wait | Work on a copy, and a check that nothing changed |
| HTML from the server | Works on any phone, with little code in the browser | Programs use `/mcp` and not the pages |
| No runtime packages | Nothing to update for security, and a quick start | A little more code of our own |

No Kubernetes, Redis or message queue: each solves a problem of many servers, and this is one.

## What is not separated

- [`pilot`](../src/pilot.mjs) holds both the queries and the few rules of its directory. It is storage for the server and not part of a workspace.
- Commands that fill a database ([`demo-data`](../src/demo-data.mjs), [`seed-roster`](../src/seed-roster.mjs), [`bootstrap-owner`](../src/bootstrap-owner.mjs)) write some rows themselves.
