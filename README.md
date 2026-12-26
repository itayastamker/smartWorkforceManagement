# Smart Workforce Management

The Hebrew authenticated workspace is the only application. Use Node.js 24 and synthetic data.

1. Run `node src/account-server.mjs` from the repository root.
2. Open http://127.0.0.1:3014/login and register or sign in.
3. For a new database only, run `node src/bootstrap-owner.mjs W-<account ID>` for an existing unassigned account.

The default database is `workforce-accounts.sqlite`. Set `ACCOUNT_DB` consistently for a separate installation. Never commit databases or credentials.

Run `node --test tests/*.test.mjs` for the workspace and HTTP tests.

The browser tests submit real forms in Chromium. Run `npm install --no-save --no-package-lock playwright@1.63.0` and `npx playwright install chromium` once, then `node --test tests/browser/*.test.mjs`.

The server handles authentication, team access, requests, shifts and workload reports. It requires a Node.js runtime and persistent SQLite storage. GitHub Pages cannot run it.

## Isolated pilot

See the [release review and trial checklist](docs/PILOT_READINESS.md). The pilot uses the same server and pages. It creates a fresh directory and separate workspaces with synthetic data. It never imports the existing account database.

With port 3014 free, open a new PowerShell session in the project and run

```powershell
$env:ACCOUNT_PILOT_DIR = Join-Path $env:LOCALAPPDATA 'SmartWorkforce\pilot-data'
node src/account-server.mjs
```

Start at http://127.0.0.1:3014/login. Create a workspace with a sample name, an address such as `name@example.test`, a unique test password and a team name. The optional sample roster adds four employees and five days of shifts. A colleague can use a one-time invitation from People to create a separate employee login. To return to local single-workspace mode, stop the pilot and start the original command in a fresh shell without pilot variables.

### Email delivery

Address confirmation and password recovery need a mail service. The server uses the HTTPS interface of Brevo, because hosts such as Railway block SMTP on their smaller plans. Set `ACCOUNT_MAIL_KEY` to the API key and `ACCOUNT_MAIL_FROM` to a sender verified in Brevo. Keep both in the host's private variables, never in Git. A sender on a free address such as Gmail works, but Brevo replaces the visible address, so a domain of your own is preferable.

Without these variables the pilot still works. Addresses stay unconfirmed, and an owner can issue a one-time password link from a person's profile. An owner whose own address is unconfirmed has no way to recover a password.

Run `node scripts/pilot-load.mjs` separately for the synthetic read benchmark. It creates a temporary pilot, issues 100 concurrent local requests per round for three rounds and removes only its own temporary directory.

## Interface

All styles are in `src/account.css`. Colours are named roles at the top of the file, with a light theme by default and a dark theme that each browser can switch to from the menu. Shared icons, team colours and date formats are in `src/workspace-ui.mjs`. The typeface is IBM Plex Sans Hebrew, served from `src/fonts` under its included licence.
