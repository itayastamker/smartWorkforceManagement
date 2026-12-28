# Configuration

The code holds no address, folder or limit of a particular installation. They come from environment variables, are read in one place ([`account-config.mjs`](../src/account-config.mjs)) and are checked before the server starts. A wrong combination stops the start with a clear message, and a misspelled `ACCOUNT_` name is reported in the [log](LOGGING.md).

`npm start` also reads a file named `.env`, if there is one. Copy [`.env.example`](../.env.example) to begin. `.env` is excluded from Git.

A test compares this page with the code, so a setting cannot be added without a line here.

## The server

| Setting | Usual value | What it does |
| --- | --- | --- |
| `ACCOUNT_DB` | `workforce-accounts.sqlite` | The database file of a single workspace. Cannot be combined with `ACCOUNT_PILOT_DIR`. |
| `ACCOUNT_PORT` | `3014` | The port. `0` picks a free one. |
| `ACCOUNT_PILOT_DIR` | none | A folder for several separate workspaces, each with a database of its own. Required for hosting. |
| `ACCOUNT_PILOT_LIMIT` | `50` | How many workspaces may be created there, from 1 to 100. |
| `ACCOUNT_PILOT_REVIEW` | none | `1` listens on `[::1]` only, so a review can run beside a regular site on the same port. |
| `ACCOUNT_PUBLIC_ORIGIN` | none | The exact public address, such as `https://workforce.example.test`. Turns on hosting: HTTPS only, secure cookies, and listening on every network interface. |
| `ACCOUNT_MAIL_KEY`, `ACCOUNT_MAIL_FROM` | none | The key of the mail service and the verified sender, for confirming addresses and recovering passwords. Both or neither. See [email delivery](DEVELOPMENT.md#email-delivery). |
| `ACCOUNT_MAIL_ENDPOINT` | Brevo | Another address for the same interface, used by the tests. |
| `ACCOUNT_ASSISTANT` | on | `0` hides the AI assistant and closes `/mcp`. |
| `ACCOUNT_LOG_LEVEL` | `info`, in the demo `warn` | The least important level to write: `debug`, `info`, `warn`, `error` or `silent`. |
| `ACCOUNT_LOG_FORMAT` | `text`, when hosted `json` | How a line of the log looks. |
| `ACCOUNT_DEMO` | none | Set by `node demo.mjs`. Not for other use. |

## Two installations side by side

| | A computer of your own | Hosted |
| --- | --- | --- |
| Storage | `ACCOUNT_DB=workforce-accounts.sqlite` | `ACCOUNT_PILOT_DIR=/data` on a permanent volume |
| Address | `http://127.0.0.1:3014` | `ACCOUNT_PUBLIC_ORIGIN=https://…` |
| Log | `info`, as text | `info` or `warn`, as JSON |
| Cookies | HttpOnly, SameSite | also Secure |

## Set by the hosting service

| Setting | What it does |
| --- | --- |
| `PORT` | The port, when `ACCOUNT_PORT` is not set and the site is hosted. |
| `RAILWAY_ENVIRONMENT_ID` | Says that the server runs on Railway. It then refuses to start without HTTPS and a permanent volume. |
| `RAILWAY_PUBLIC_DOMAIN` | The public address, when `ACCOUNT_PUBLIC_ORIGIN` is not set. |
| `RAILWAY_VOLUME_MOUNT_PATH` | Must be the same folder as `ACCOUNT_PILOT_DIR`. |
| `CODESPACE_NAME`, `GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN` | The address of the demo in GitHub Codespaces. |

## Other programs

| Setting | Program | What it does |
| --- | --- | --- |
| `DEMO_PORT` | `node demo.mjs` | The port of the demo. Without it, the first free one from 3020. |
| `WORKFORCE_URL`, `WORKFORCE_KEY` | The bridge of the AI assistant | The site and the key. The desktop app fills them in. |
| `WORKFORCE_WAIT_MS` | The same | How long to wait for a site that is not running yet. |

Keys never belong in a file of the project. Database files, `.env` and backups are excluded in `.gitignore`.
