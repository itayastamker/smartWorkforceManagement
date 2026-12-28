# Architecture

One Node.js process, one SQLite file for each workspace, HTML made on the server, and no runtime packages.

```mermaid
flowchart LR
  person[Browser] -->|pages and forms| server
  program[AI assistant] -->|JSON at /mcp| server
  subgraph process[One Node.js process]
    server[Requests<br/>account-server] --> rules[Rules<br/>account-workspace<br/>permissions]
    server --> views[Pages<br/>workspace-calendar<br/>workspace-layout]
    rules --> planner[Planner<br/>shift-optimizer<br/>schedule-balance]
    rules --> saved[Saved shifts<br/>saved-shifts]
    planner --> check[Second opinion<br/>plan-check]
    server -.->|long work| threads[Worker threads<br/>leave-check]
    threads -.->|on a copy of the data| rules
  end
  rules --> db[(SQLite)]
  saved --> db
```

## Who does what

| Part | Files | Responsibility |
| --- | --- | --- |
| Settings | [`account-config`](../src/account-config.mjs) | Reads and checks every setting once. See [configuration](CONFIGURATION.md) |
| Requests | [`account-server`](../src/account-server.mjs) | Sessions, addresses, limits on attempts, form handling and answers |
| Rules | [`account-workspace`](../src/account-workspace.mjs), [`permissions`](../src/permissions.mjs) | Teams, tasks, leave, activities, and who may do what |
| Planner | [`shift-optimizer`](../src/shift-optimizer.mjs), [`schedule-balance`](../src/schedule-balance.mjs) | Turns tasks and people into shifts. Knows nothing of requests or the database |
| Second opinion | [`plan-check`](../src/plan-check.mjs) | Checks each plan before it is saved. Shares no code with the planner |
| Storage | [`account-db`](../src/account-db.mjs), [`saved-shifts`](../src/saved-shifts.mjs), [`pilot`](../src/pilot.mjs) | The tables, the saved plans, and separate workspaces |
| Pages | [`workspace-calendar`](../src/workspace-calendar.mjs), [`workspace-layout`](../src/workspace-layout.mjs), `*-views` | HTML |
| Assistant | `assistant-*` | The JSON interface, keys, and changes that wait for approval |
| Log | [`log`](../src/log.mjs), [`request-log`](../src/request-log.mjs) | One line for each event. See [logs](LOGGING.md) |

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

## Where the layers are still mixed

- `account-server` still makes some of the pages itself.
- `account-workspace` holds both rules and SQL.
- `workspace-calendar` holds both calculations that the planner uses and the HTML of the calendar.

They are being separated in small steps that do not change behaviour: addresses and forms, then rules, then a file of queries for each subject. [Engineering principles](ENGINEERING.md) tracks it.
