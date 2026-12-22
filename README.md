# Smart Workforce Management

The Hebrew authenticated workspace is the only application. Use Node.js 24 and synthetic data.

1. Run `node src/account-server.mjs` from the repository root.
2. Open http://127.0.0.1:3014/login and register or sign in.
3. For a new database only, run `node src/bootstrap-owner.mjs W-<account ID>` for an existing unassigned account.

The default database is `workforce-accounts.sqlite`. Set `ACCOUNT_DB` consistently for a separate installation. Never commit databases or credentials.

Run `node --test tests/*.test.mjs` for the workspace and HTTP tests.
The server handles authentication, team access, requests, shifts and workload reports. It requires a Node.js runtime and persistent SQLite storage. GitHub Pages cannot run it.
