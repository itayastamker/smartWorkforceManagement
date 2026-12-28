# Current workspace

Use the latest main branch and preserve uncommitted work. Fetch and compare origin/main before editing. If it has advanced, integrate those changes without discarding local changes.

The only UI is rendered by the server that src/account-server.mjs starts: HTML in src/pages, requests in src/http, rules in src/rules and SQL in src/data (docs/ARCHITECTURE.md). tests/layers.test.mjs keeps them apart. Start from /login on port 3014. Use synthetic data only. Test with node --test tests/*.test.mjs. Never publish the database, serve the repository root, or write a second version of the pages.

node demo.mjs starts the same server on a temporary database with made-up data. Keep src/demo-accounts.mjs, the accounts table in README.md and tests/demo.test.mjs in step.

playground/ packs the same server into one page for GitHub Pages, where every visitor has a copy in the browser. A push to main publishes it. When src/ starts to use another part of Node.js, add it to playground/node/ and run the playground test (docs/DEVELOPMENT.md).
