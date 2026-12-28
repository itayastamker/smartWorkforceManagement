# Engineering principles

What this project holds itself to, where to see it, and what is not there yet.

| Principle | State | Where to see it |
| --- | --- | --- |
| Layers with one responsibility each | Done | [Requests, pages, rules, planner and queries](ARCHITECTURE.md), and [a test](../tests/layers.test.mjs) that fails when a file mixes them |
| A README that gets someone started | Done | [README](../README.md), [examples with curl](API.md) |
| Tests | Done | [Below](#tests) |
| Logs | Done | [Levels, failure numbers, and nothing personal](LOGGING.md) |
| Configuration outside the code | Done | [One list, checked at the start](CONFIGURATION.md) |
| Error handling | Done | Several writes are one transaction, so a failure leaves nothing half saved. Visitors get a clear text and a number |
| Git | Done | A branch and a pull request for each subject, with a reason and the checks that were run |
| The same everywhere (Docker) | Done | [Dockerfile](../Dockerfile), and [a check](../scripts/container-check.mjs) that builds, uses, stops and restarts it |
| Authentication and authorization | Done | Passwords with scrypt, session tokens and keys stored as hashes, rights checked on the server for each action |
| Limits on attempts | Done | Sign-in, registration and the assistant. In memory, for one process |
| Long lists in pages | Done | [`people-lists`](../src/people-lists.mjs), tested with 1,000 people |
| ACID transactions | Done | SQLite. Tests break a write in the middle and check that everything is undone |
| Caching | Not needed | [Plans are saved, not cached](ARCHITECTURE.md#decisions) |
| Monitoring and alerts | Partly | Health check, traffic summary, and a daily check of the public demo. Nothing is hosted yet, so nothing else is watched |
| Cloud | Prepared | The image and [`railway.json`](../railway.json) are ready. Only the demo is public |

## Tests

| Kind | Where | What it answers |
| --- | --- | --- |
| Unit | `parts`, `load-reasons`, `log`, parts of `saved-shifts` and `workload-exceptions` | Does one rule give the right answer? |
| Structure | `layers` | Did a page get SQL, or a rule HTML? |
| Integration | `account-workspace`, `leave-and-activities`, `saved-shifts` | Do the rules, the planner and a real database agree? |
| HTTP | `account-http`, `pilot-http`, `assistant` | Does a running server accept and refuse the right requests? |
| Every form | `every-action` | What if saving fails in the middle, the wrong person sends it, or it is sent twice at once? A new form without a line there fails |
| End to end | `tests/browser` | Can a person do it in a browser, on a computer and a phone? |
| Load and pressure | `under-pressure`, `planning-ahead`, `large-team`, [`pilot-load`](../scripts/pilot-load.mjs) | What happens with many people at once? |
| Security | In the HTTP tests | Other people's data, forms from other sites, codes that expired, too many attempts |
| Smoke | `demo`, `playground`, [`container-check`](../scripts/container-check.mjs) | Does it start from nothing on Linux, Windows, macOS, in a browser and in Docker? |

All but `pilot-load` run on every push.

## A change, from start to end

1. A branch from the latest `main`, for one subject.
2. The change with its tests, and the page in `docs/` that it affects.
3. A pull request that says why, what changes for people, and what was checked.
4. A merge only after the checks passed.
