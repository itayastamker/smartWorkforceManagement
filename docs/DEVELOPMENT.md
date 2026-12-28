# Development

The Hebrew authenticated workspace is the only application. Use Node.js 24 and synthetic data.

1. Run `node src/account-server.mjs` from the repository root.
2. Open http://127.0.0.1:3014/login and register or sign in.
3. For a new database only, run `node src/bootstrap-owner.mjs W-<account ID>` for an existing unassigned account.

The default database is `workforce-accounts.sqlite`. Set `ACCOUNT_DB` consistently for a separate installation. Never commit databases or credentials.

Run `node --test tests/*.test.mjs` for the workspace, HTTP and demo tests.

The browser tests submit real forms in Chromium. Run `npm install --no-save --no-package-lock playwright@1.63.0` and `npx playwright install chromium` once, then `node --test tests/browser/*.test.mjs`.

The server handles authentication, team access, requests, shifts and workload reports. It requires a Node.js runtime and persistent SQLite storage. GitHub Pages cannot run it, and shows the playground below instead.

## Demo

`node demo.mjs` builds a new database in a temporary folder with `src/demo-data.mjs`, starts the regular server on it at port 3020 (or the next free port) and deletes the folder when it stops. It never opens `workforce-accounts.sqlite`. The accounts in `src/demo-accounts.mjs` exist only there, and `ACCOUNT_DEMO` cannot be combined with the pilot or with hosting.

In GitHub Codespaces, `.devcontainer/devcontainer.json` starts the same command. The server then also accepts the address that Codespaces gives to the demo port.

## Playground in the browser

`playground/` packs the server, the demo data and SQLite into one HTML page. The server runs in a worker of the visitor's browser and the database is in its memory, so there is nothing to host and visitors never meet. `src/` is used as it is. `playground/node/` replaces the few parts of Node.js that it needs, `playground/shell.mjs` shows the pages in a frame and passes links and forms to the worker, and `ACCOUNT_ASSISTANT=0` hides the AI assistant, which needs an address to connect to.

```
cd playground
npm ci
npm run build
```

Then open `playground/dist/index.html`. The packages are used only for this build. The page's own policy blocks every request to any address.

With Playwright installed as above, `node --test playground/playground.test.mjs` uses the page as a visitor would. CI does it in the engines of Chrome, Safari and Firefox, and a push to main publishes the page to GitHub Pages.

## Isolated pilot

See the [release review and trial checklist](PILOT_READINESS.md). The pilot uses the same server and pages. It creates a fresh directory and separate workspaces with synthetic data. It never imports the existing account database.

With port 3014 free, open a new PowerShell session in the project and run

```powershell
$env:ACCOUNT_PILOT_DIR = Join-Path $env:LOCALAPPDATA 'SmartWorkforce\pilot-data'
node src/account-server.mjs
```

Start at http://127.0.0.1:3014/login. Create a workspace with a sample name, an address such as `name@example.test`, a unique test password and a team name. The optional sample roster adds four employees and five days of shifts. A colleague can use an invitation code from People to create a separate employee login. A code is for one person or for a whole team. To return to local single-workspace mode, stop the pilot and start the original command in a fresh shell without pilot variables.

### Email delivery

Address confirmation and password recovery need a mail service. The server uses the HTTPS interface of Brevo, because hosts such as Railway block SMTP on their smaller plans. Set `ACCOUNT_MAIL_KEY` to the API key and `ACCOUNT_MAIL_FROM` to a sender verified in Brevo. Keep both in the host's private variables, never in Git. A sender on a free address such as Gmail works, but Brevo replaces the visible address, so a domain of your own is preferable.

Without these variables the pilot still works. Addresses stay unconfirmed, and an owner can issue a one-time password link from a person's profile. An owner whose own address is unconfirmed has no way to recover a password.

Run `node scripts/pilot-load.mjs` separately for the synthetic read benchmark. It creates a temporary pilot, issues 100 concurrent local requests per round for three rounds and removes only its own temporary directory.

## Interface

All styles are in `src/account.css`. Colours are named roles at the top of the file, with a light theme by default and a dark theme that each browser can switch to from the menu. Shared icons, team colours and date formats are in `src/workspace-ui.mjs`. The typeface is IBM Plex Sans Hebrew, served from `src/fonts` under its included licence.

## AI assistant

- `POST /mcp` answers one JSON message at a time and keeps nothing between requests (`src/assistant-protocol.mjs`). It needs a key from the "עוזר AI" page and refuses every request that carries an `Origin`, so no web page can use it.
- `src/assistant-bridge.mjs` is what the desktop app starts. It passes messages between the app and the site. `src/assistant-package.mjs` puts it in the `.mcpb` file that the page offers.
- To add something the assistant can do, add a tool to `src/assistant-tools.mjs`, and a workspace method to the list in `src/assistant-changes.mjs` if it changes data. Permissions belong in the workspace method, as for a form.
- Run `node --test tests/assistant.test.mjs` after a change there.
