# Current workspace

Use the latest main branch and preserve uncommitted work. Fetch and compare origin/main before editing. If it has advanced, integrate those changes without discarding local changes.

The only UI is served by src/account-server.mjs. Start from /login on port 3014. Use synthetic data only. Test with node --test tests/*.test.mjs. Never publish the database, serve the repository root, or create a separate static demo.

node demo.mjs starts the same server on a temporary database with made-up data. Keep src/demo-accounts.mjs, the accounts table in README.md and tests/demo.test.mjs in step.
