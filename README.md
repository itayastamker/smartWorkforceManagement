# Smart Workforce Management

A web application that plans the shifts of several teams, shares the work evenly and handles leave requests. The interface is in Hebrew. The data in the demo is made up.

### ▶ [Try it now](https://itayastamker.github.io/smartWorkforceManagement/) &nbsp;·&nbsp; [לנסות עכשיו](https://itayastamker.github.io/smartWorkforceManagement/)

One press opens the whole system with made-up data, on a computer or a phone. No sign-in, no account and nothing to install. Switch between the main manager, a team manager and a soldier at the top, and change whatever you like: it all happens in your own browser, and refreshing the page starts again.

![The week of three teams, with today's shifts by the hour](docs/images/calendar.png)

## The problem

Someone who runs round-the-clock duties has to fill every shift, keep people rested, be fair about nights and weekends, and redo the plan whenever a person asks for leave. Here the plan is made automatically, and a manager sees what an absence would do to the schedule before approving it.

## Try it

**In the browser.** [Open the demo](https://itayastamker.github.io/smartWorkforceManagement/). It is the same server code, running inside the page on a database of its own, so nobody else sees what you do. It opens in a few seconds. Only the connection of an [AI assistant](#an-ai-assistant-for-commanders) is missing, because it needs a site on a computer.

**On your computer.** You need [Node.js 24](https://nodejs.org) or newer. There are no packages to install.

```
git clone https://github.com/itayastamker/smartworkforcemanagement.git
cd smartworkforcemanagement
node demo.mjs
```

Then open http://localhost:3020/login. The terminal shows the address if that port was taken.

Sign in with a button on the page, or with one of these accounts. They exist only in the demo.

| Role | Email | Password | Sees |
| --- | --- | --- | --- |
| Main manager | `owner@example.test` | `demo-main-manager` | All three teams, and the final decision on leave |
| Team manager | `manager@example.test` | `demo-team-manager` | One team, its tasks and its requests |
| Soldier | `soldier@example.test` | `demo-soldier` | A personal schedule and leave requests |

Every start builds a new database around today's date, so you can change anything. `Ctrl+C` stops the demo and deletes it.

**In GitHub Codespaces.** [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/itayastamker/smartworkforcemanagement?quickstart=1) Opens the code and the running site together, after a minute or two. It needs a free GitHub account, and the time counts against your own monthly quota. If the site doesn't open by itself, open the **Ports** tab and press the globe icon next to "Demo site".

## A five minute tour

1. **Main manager, "לוח זמנים" (calendar).** The week of all teams. Press a shift to see who is on it and to change them. A small dot marks approved leave in that team at that time, and says who, when and why.
2. **"בקשות ואישורים" (requests).** The page counts the requests that wait for a decision and shows each as a card, by team. Approved ones are folded below. Hila's was recommended by the team manager, but the page warns that three evening shifts would stay open. Approving it anyway takes a second confirmation. An approved leave can still be cancelled, or ended early once it began, and the schedule follows: the person gets a fair share of the freed time, with as few changes for everyone else as possible.
3. **"חלוקת עומסים" (workload).** Average, lowest and highest hours in each team. Open a team to see each person.
4. **Team manager, "בקשות ואישורים".** Tamar asks for leave. The page works out what would happen to the schedule and names the replacements. Recommend it, and it moves to the main manager.
5. **Soldier, on a phone-sized window.** The next shifts, an invitation that waits for an answer, and a form for a new request.

The main manager can also switch to any other person from the account menu at the top.

| A leave request with a warning | Workload by team |
| --- | --- |
| ![A leave request with the shifts it would leave open](docs/images/requests.png) | ![Average, lowest and highest hours in each team](docs/images/workload.png) |

<img src="docs/images/phone.png" width="260" alt="A soldier's next shifts on a phone">

## An AI assistant for commanders

A commander can connect the Claude desktop app to the site and ask, in Hebrew, what needs attention, who can replace someone, or what happens if a soldier falls ill. The connection uses the [Model Context Protocol](https://modelcontextprotocol.io).

- **The assistant never changes the schedule.** It prepares a change, tried on a copy of the data. The commander sees the whole effect under "עוזר AI" and approves or rejects it there. If the schedule moved on meanwhile, nothing is saved and the effect is worked out again.
- **It sees and prepares only what its commander may.** A key belongs to one account, can be limited to questions, expires after 90 days and can be cut off at any time.
- **Use it only with made-up data for now.** Names, teams and shifts pass through the AI company. Reasons of leave requests, identity numbers and email are not sent.
- To connect: sign in as a manager and open "עוזר AI". The page leads through three steps: open the extension in Claude on the same computer, create a key and paste it there, and ask a first question. The conversation is in the Claude app. The site only shows what waits for approval.

## How the scheduling works

- A manager describes a task: dates, hours, how many people at a time, and how long a shift may be. The planner splits it into shifts and assigns people.
- **Rules that are never broken:** no overlaps, no shifts during approved leave, and at least 8 hours of rest between shifts. The exception is a crew that goes straight from a task into a linked standby task in which people may sleep. There, time on duty has a limit, 18 hours unless the manager sets another. It is passed only when a place would otherwise stay open, and never beyond 20 hours unless the manager's own limit is higher. If that is not enough, the place stays open and the manager decides.
- **Then, in this order:** as few open places as possible, active tasks before standby, and an even share of hours and nights. A place that cannot be filled is shown as open, with the reason.
- **Changes stay small.** Leave, a new task or an activity plans the shifts ahead again. People keep the shifts they know unless a change fills a place or corrects a real difference. Shifts that already started are never rewritten.
- **A second opinion.** [`plan-check.mjs`](src/plan-check.mjs) checks every plan against the rules before it is saved. It shares no code with the [planner](src/shift-optimizer.mjs), so a mistake in one is caught by the other.
- It is a heuristic search with a fixed number of steps. It gives good plans quickly, but does not prove that a plan is the best possible.

## The code

Node.js with its built-in HTTP server and SQLite, HTML rendered on the server, and a little browser JavaScript. No runtime dependencies.

| File | What it does |
| --- | --- |
| [`account-server.mjs`](src/account-server.mjs), [`site.mjs`](src/site.mjs) | Starts the server and puts its parts together |
| [`src/http`](src/http) | Sign-in, sessions, addresses and forms |
| [`src/pages`](src/pages) | The HTML of each page |
| [`src/rules`](src/rules) | Teams, tasks, leave, activities and notices, one file for each |
| [`src/data`](src/data) | The SQL, and nothing else |
| [`permissions.mjs`](src/permissions.mjs) | What each role may do, and delegation |
| [`shift-optimizer.mjs`](src/shift-optimizer.mjs), [`even-plan.mjs`](src/even-plan.mjs), [`schedule-balance.mjs`](src/schedule-balance.mjs) | The planner |
| [`saved-shifts.mjs`](src/saved-shifts.mjs) | Saves plans, locks past shifts and records changes |
| [`assistant-tools.mjs`](src/assistant-tools.mjs), [`assistant-changes.mjs`](src/assistant-changes.mjs) | What the AI assistant can ask, and the changes it prepares for approval |
| [`account-config.mjs`](src/account-config.mjs), [`log.mjs`](src/log.mjs) | Settings, checked at the start, and the log |

Passwords are hashed with scrypt, session tokens are stored hashed, permissions are checked on the server, and forms are accepted only from the site itself.

More about it:

- [Architecture](docs/ARCHITECTURE.md): the parts, how an approval travels through them, and the decisions behind them
- [Engineering principles](docs/ENGINEERING.md): what the project holds itself to, with the evidence and what is missing
- [Configuration](docs/CONFIGURATION.md) and [logs, health and monitoring](docs/LOGGING.md)
- [Examples with curl](docs/API.md)

## Tests

```
node --test tests/*.test.mjs
```

More than 100 tests cover the planner, permissions, leave and the HTTP pages. Browser tests fill in the real forms in Chromium. On every push, CI also starts this demo on Linux, Windows and macOS and signs in with each account above, and builds and uses the Docker image. See [development](docs/DEVELOPMENT.md) for the browser tests and for running the site without demo data.

## Known limits

- A team without spare people has no slack. When two or more are away at once, some of the others can reach 20 hours in a row, standby with sleep included, and places can still stay open. The site warns about it before the leave is approved.
- Not in use by a real organization. The public demo runs only in the visitor's browser. There is no shared hosted version.
- Hebrew only, and all times are in the Israel time zone.
- Notices appear only inside the site. Email is used only to confirm an address and recover a password, and only after a [mail service](docs/DEVELOPMENT.md#email-delivery) is set up.
- Two levels of approval, team manager and main manager. The [requirements](docs/requirements/SRS_EN.md) describe a deeper hierarchy, attachments and templates, which are not built.
- One server process with one SQLite file. That suits one organization, not many servers.

<div dir="rtl">

## בעברית, בקצרה

מערכת לתכנון משמרות של כמה צוותים, לחלוקה הוגנת של העומס ולטיפול בבקשות יציאה. לפני שמנהל מאשר יציאה, הוא רואה אם יחסרו אנשים ומי יחליף.

- **בלחיצה אחת:** [פותחים את ההדגמה](https://itayastamker.github.io/smartWorkforceManagement/) במחשב או בטלפון. אין הרשמה, אין סיסמה ואין מה להתקין. למעלה עוברים בין מנהל ראשי, מנהל צוות וחייל. השינויים נשמרים רק בדפדפן שלך, ורענון מחזיר הכול להתחלה.
- **על המחשב:** מתקינים Node.js 24, מורידים את הפרויקט ומריצים `node demo.mjs`. האתר נפתח בכתובת `http://localhost:3020/login`.
- **כניסה באתר שעל המחשב:** במסך ההתחברות יש כפתור למנהל ראשי, למנהל צוות ולחייל. כל הנתונים בדויים ונבנים מחדש בכל הפעלה.
- **עוזר AI:** מפקד יכול לחבר את Claude, לשאול על הלוח ולבקש ממנו להכין שינוי. רק אישור של המפקד באתר מבצע אותו.

</div>
