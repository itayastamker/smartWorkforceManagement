# Logs, health and monitoring

The server writes one line for each event to the error stream (`stderr`). Hosting services, Docker and a terminal all collect that by themselves, so there are no log files to rotate. The code is in [`log.mjs`](../src/log.mjs) and [`request-log.mjs`](../src/request-log.mjs).

## What a line looks like

On a computer of your own:

```
2026-01-02T03:04:05.000Z WARN  Request refused request=5b508150 method=POST path=/login status=401 ms=61
```

When hosted, or with `ACCOUNT_LOG_FORMAT=json`, the same line is JSON that can be searched by field:

```json
{"time":"2026-01-02T03:04:05.000Z","level":"warn","event":"Request refused","request":"5b508150","method":"POST","path":"/login","status":401,"ms":61}
```

## Levels

`ACCOUNT_LOG_LEVEL` sets the least important level to write. The usual one is `info`.

| Level | What is written |
| --- | --- |
| `error` | Something broke: a request that failed, planning that failed, a database that does not answer |
| `warn` | Worth a look: a refused sign-in or action, too many attempts, a request of two seconds or more, a setting with a misspelled name |
| `info` | The server started or stopped, every change that someone saved, and a summary of the traffic |
| `debug` | Also every page that was opened |

## Finding a failure

1. The visitor sees a short text with a failure number. Every answer also carries it, in the `X-Request-Id` header.
2. Search the log for that number.
3. The line names the kind of error, a reason when it is safe to show, and up to five places in the code:

```
2026-01-02T03:04:05.000Z ERROR Request failed request=1f0c22aa method=POST path=/login status=500 ms=4 error=ERR_SQLITE_ERROR reason="no such table: accounts" at="handle src/account-server.mjs:1690 < src/account-server.mjs:1745"
```

## What is never written

Names, email addresses, passwords, codes, keys, reasons of leave requests, and anything else that people type.

- Only the path of an address is logged. What follows `?` can hold a search, a name or a one-time link. An address that does not exist is logged as `(unknown)`.
- The text of an error is left out when it may quote what someone typed. Otherwise anything that looks like an address, an account number or a key is removed.
- Places in the code are written without the folder of the installation, which can hold the name of a computer's user.

[`log.test.mjs`](../tests/log.test.mjs) runs the server, signs in with a wrong password, breaks the database and checks that none of this appears.

## Health

`GET /healthz` answers `200 ok` when the server and its database work, and `503 unavailable` when the database does not answer. Docker asks every 30 seconds (`HEALTHCHECK`), and Railway asks before it moves visitors to a new version.

`SIGTERM` and `SIGINT` stop the server in order: no new requests, up to five seconds for the ones being answered, and then the databases are closed.

## Monitoring

Every quarter of an hour with traffic, one line sums it up:

```
2026-01-02T03:15:00.000Z INFO  Traffic summary requests=412 failed=0 refused=3 slow=1 p95Ms=180 memoryMb=142
```

[A daily check](../.github/workflows/watch-demo.yml) opens the public demo in a real browser. When it fails, GitHub sends an email to the owner of the repository.

There is no hosted installation yet, so nothing watches one. When there is, alert on `/healthz` not answering, on any `error` line, and on `failed` above zero in a summary.
