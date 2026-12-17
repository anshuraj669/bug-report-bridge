# Bug Report Bridge

A Forge app for **Atlassian Codegeist 2026** that closes the loop between customers and developers:

> **customer pain → developer-ready bug → context for the coding agent (MCP) → fix → every customer told → fix watched**

Support tickets in Jira Service Management become clean bugs in Jira Software. Developers (and their coding agents) see exactly what customers reported. When the bug is Done, every affected customer is told automatically, in plain language. For 30 days afterwards the app watches for signs the fix didn't hold.

No AI model is called by the app itself: the logic is rule-based, Rovo and your coding agent do the writing, and no ticket data leaves Atlassian.

## Features

### For support agents (JSM ticket panel)

| Feature | What you get |
|---|---|
| **Escalate to Dev** | One click drafts a bug: title, steps to reproduce, expected/actual, environment, severity with a reason |
| **Duplicate check** | Open bugs that describe the same problem, with % match and "Link to DEV-12" |
| **Fix that didn't hold** | If the ticket matches a bug fixed in the last 30 days: "This may be a fix that didn't hold" with **Link and reopen** |
| **Ask the customer** | Missing information (browser, steps, error text) is listed, with a ready-to-send question |
| **Who should fix it** | Experts and related work (see below). Pick one and the new bug is assigned to them |
| **Fix progress** | After escalation: the bug's stage in plain words (Fix in review, Released, …) and what the customer was last told |

### For customers (help center)

A **Fix status** panel on the customer's request in the help center shows where the fix is: *Reported → With developers → Being worked on → Being checked → Fixed*, with a plain sentence, "What changed" once it's fixed, and "You're not the only one: 2 other customers have reported this". No issue keys, developer names or dates are shown. Read as the app, so customers don't need access to the dev project.

### For developers (Jira bug panel)

| Feature | What you get |
|---|---|
| **Customer impact** | "3 customers affected", the linked tickets (Waiting / Told: work started / Told: fix being checked / Notified), first/latest report. Priority is raised automatically when enough tickets link (default 3) |
| **Who knows this area** | Experts ranked from similar work they finished and pull requests they wrote or reviewed, with their teams (Teamwork Graph). One-click assign |
| **Knowledge risk** | "Only Kevin Campbell knows this area (77% of the evidence) and they are away until 2026-12-31. Backup: Jennifer Evans." with **Assign to backup**. Anyone can **Mark away** a person with a date |
| **What changed recently** | Likely causes in the 14 days before the first customer report: similar work finished, versions released, pull requests merged, deployments. Closest and most similar first, shown as leads, not proof |
| **What we'll tell customers** | The plain-language fix summary (usually written by a coding agent), checked for jargon, editable before Done |
| **Regression watch** | After Done: "Watching the fix: no new reports in 3 days", "Fix held", or "Fix may not have held" with the customer reports, **Reopen bug and tell these customers** and **Not related** |

### For leads (Customer pain dashboard)

A **Customer pain** page in the project sidebar answers "what should we fix next?":
- Totals: customers waiting, open bugs, longest wait, unassigned bugs, fixes that didn't hold, fixes under watch, key accounts waiting, SLAs breached or at risk.
- **Fix next** table, ranked by pain = customers still waiting (weighted by key account) × how long they've waited × priority × SLA risk, doubled for bugs that already regressed once. Shows the owner (or *Unassigned*), the accounts affected, SLA time left and what customers were last told.
- **Fixes that may not have held** and **Recently fixed, under watch**.
- **What Bug Report Bridge has done:** repeat reports linked instead of re-triaged, customer updates sent automatically, estimated support hours saved (assumptions shown), average days until a customer heard it's fixed, a weekly chart of reports vs. automatic updates, and a chart of fixes that held vs. didn't.

### Key accounts and SLAs

- **Key accounts:** tickets carry their JSM *Organizations*. Admins list important organizations with a weight (e.g. Bancly Inc ×3), so their waiting customers count more. The bug panel warns "Key account affected".
- **SLA awareness:** SLA clocks keep running while a ticket waits on developers. The bug panel and dashboard show the most urgent running clock across waiting tickets ("ITS-6274: Time to resolution breaches in 1h 11m"). Bugs with a breached SLA rank 1.5× higher; under 4 hours left, 1.25×.

### For admins (settings page)

Projects and service desk → dev project mapping, feature switches (including SLA awareness), key accounts with weights, matching rules, and editable customer messages with a live preview. Saved in app storage; only Jira admins can open or change it.

### Automatic

| When | What happens |
|---|---|
| **Work starts on the bug** | Waiting customers get a short public update: "a developer has started working on the problem you reported". Once per ticket, no dates promised |
| **Bug moves to review / testing / QA** (or a fix summary was reported) | "A fix has been made and is now being checked before it's released" |
| **Bug moves to Done** | Every linked ticket gets a friendly public comment ("good news: … has been fixed in version 2.4.1. What changed: …") and moves to *Waiting for customer*. The regression watch starts |
| **New support ticket** | Compared with bugs fixed in the last 30 days. A 60%+ match is flagged on the bug, with an agent-only note on the ticket |
| **Customer replies after the fix notice** | "Still getting a blank page", "same error", "didn't help" → flagged on the bug. A plain "thanks, works now" is not |
| **Bug reopened as a regression** | New tickets are linked, those customers are told the team is on it, the old fix summary is archived, and they get "thanks for your patience: … is now fixed properly" when it's Done again |

Nothing is reopened or reassigned without a person clicking (or confirming in Rovo).

### Rovo agent

The **Bug Report Bridge** agent has 15 actions that other Rovo agents can reuse:

| Action | Type |
|---|---|
| `draft-bug-from-ticket`, `find-duplicate-bugs`, `escalate-ticket` | Triage and escalation (escalate asks for confirmation) |
| `get-customer-pain`, `list-top-customer-bugs` | What to fix next (pain ranking, regressions, fixes under watch) |
| `get-bug-customer-impact`, `get-support-context` | Customer impact and context for one bug |
| `notify-affected-customers` | Tell customers a bug is fixed (confirmation required) |
| `find-experts-and-related-work`, `set-person-away` | Experts, knowledge risk, availability |
| `find-recent-changes`, `get-fix-progress` | Likely causes, where the fix is |
| `report-fix-ready` | Save the customer-facing fix summary |
| `check-regressions`, `reopen-as-regression` | Did the fix hold? Reopen if not (confirmation required) |

Conversation starters include *"Escalate this ticket to the dev team"*, *"Who should fix this?"*, *"What changed recently that could have caused this?"* and *"Which fixes didn't hold?"* and *"What should we fix next?"*.

### MCP server for coding agents (`rovo:mcp`)

10 tools for Claude Code, Cursor and other MCP clients, plus a [`SKILL.md`](skills/bug-report-bridge/SKILL.md) that tells the agent when to use them. All are read-only except `report-fix-ready`, which only saves a summary on the bug. Escalating, notifying and reopening are deliberately not exposed to external agents.

| Tool | Returns |
|---|---|
| `get-customer-pain` | Open bugs ranked by pain (customers waiting × days waited × priority, ×2 for regressions), owners, fixes that didn't hold |
| `list-top-customer-bugs` | Open bugs ranked by linked support tickets / customers |
| `get-support-context` | Linked ticket text + summary: symptoms, environments, repro steps, exact error messages, and `previousFixes` (earlier fixes that didn't hold, and why) |
| `get-bug-customer-impact` | Ticket count, customer count, first/latest report |
| `find-duplicate-bugs` | Open bugs matching a support ticket, with confidence |
| `find-experts-and-related-work` | Similar work, its pull requests, ranked experts, teams and knowledge risk |
| `find-recent-changes` | Likely causes just before the first customer report |
| `get-fix-progress` | PRs, deployments, linked work and a plain fix stage |
| `check-regressions` | Watching / held / regressed, with what customers said after Done; without a key, every bug whose fix may not have held |
| `report-fix-ready` | The agent describes the fix in customer language. Text with code, links, issue keys or jargon is sent back with reasons to rewrite |

**Demo, in Claude Code:** *"Which bug hurts customers most? Fix it."*
1. `get-customer-pain` → the PDF bug: 3 customers waiting for 4 days, top of the list.
2. `get-support-context` → the exact error customers saw; the agent finds it in the code.
3. `find-recent-changes` → top suspect: version 2.4.0 with the PDF library upgrade, released the day of the first report.
4. The agent fixes it, then `report-fix-ready` → "Large monthly reports now export to PDF in a few seconds instead of showing a blank page."
5. Move the bug to Done in Jira → all 3 customers get a message with that sentence.
6. A customer replies "still timing out" → the bug shows "Fix may not have held". After reopening, `get-support-context` returns `previousFixes`, so the next fix covers what the first one missed.

## How it works

### Rule-based, no AI cost

`src/lib/heuristics.js` holds all the logic as pure, unit-tested functions:
- bug drafting (environment, error messages, steps, severity)
- duplicate detection (TF-IDF similarity with synonym groups and title coverage)
- customer report summaries
- progress milestones and messages, and the pain score
- expert ranking and knowledge risk
- recent-change scoring and fix stages
- the jargon check for customer summaries
- the "still broken" reply classifier and regression watch

The language work is done by **Rovo** (it rewrites the draft before escalating) and by the developer's **coding agent** (it writes the customer summary).

### Teamwork Graph (Preview)

Curated GraphQL queries via `requestTeamworkGraph`, always **as the current user**, so people only see what they're allowed to see.

| Feature | Queries |
|---|---|
| Experts and related work | Jira search for similar work, `jiraWorkItemDevelopmentArtifacts` for its pull requests, `atlassianUserInTeams` for teams. Ranking: finished similar work > PR author > open similar work > PR reviewer |
| Knowledge risk backup | The next available expert, else an available member of the top expert's team (`atlassianTeamMembers`) |
| What changed recently | Finished work and released versions (Jira), merged PRs and deployments (`jiraWorkItemDevelopmentArtifacts`) |
| Fix progress | `jiraWorkItemDevelopmentArtifacts` and `jiraWorkItemHierarchy` → Not started, In development, Fix in review, Fix merged, Being tested, Released |

Every lookup is best effort: if Teamwork Graph fails, the panel and agent fall back to Jira data and say so. Pull requests and deployments only appear if the site has a connected dev tool (Bitbucket, GitHub, GitLab, CI/CD). Installing an app with Teamwork Graph scopes needs an organization admin.

### Storage

Forge KVS holds the ticket ↔ bug links (with a log of automatic updates sent), the fix report, regression signals, earlier fixes, away dates and settings. Organizations and SLA clocks are read live, not stored. Customer contact details are never stored or returned by any action or tool. See [docs/PRIVACY.md](docs/PRIVACY.md) and [docs/SECURITY.md](docs/SECURITY.md).

## Project layout

```
manifest.yml                     issue panel, project page, admin page, portal panel, rovo:agent, rovo:mcp, 15 actions, 3 triggers
resources/prompts/               Rovo agent prompt
skills/bug-report-bridge/        SKILL.md for coding agents using the MCP server
src/index.js                     handler exports
src/config.js                    settings: defaults, validation, project mapping (pure)
src/lib/settings.js              loads admin settings from storage
src/core/bridge.js               business logic shared by panel, actions and triggers
src/lib/heuristics.js            rule-based logic (pure, unit tested)
src/lib/impact.js                key accounts, SLA risk, value stats (pure, unit tested)
src/lib/jira.js                  Jira + JSM REST helpers
src/lib/twg.js, twg-queries.js   Teamwork Graph client and queries
src/lib/store.js                 Forge KVS storage
src/lib/adf.js                   Atlassian Document Format helpers
src/resolvers/index.js           issue panel and dashboard backend
src/resolvers/settings.js        settings page backend (admin check on every call)
src/resolvers/portal.js          help center panel backend
src/actions/index.js             Rovo actions
src/triggers/onIssueUpdated.js   bug status change → progress updates; Done → notify customers, start the watch
src/triggers/regressionWatch.js  new ticket / customer reply → regression check
src/frontend/index.jsx           UI Kit issue panel (support view + bug view)
src/frontend/dashboard.jsx       UI Kit Customer pain project page
src/frontend/settings.jsx        UI Kit admin settings page
src/frontend/portal.jsx          UI Kit help center Fix status panel
test/                            unit tests; fixtures/twg-schema.graphql validates the queries
docs/                            privacy policy, security, support, Marketplace listing draft
```

## Setup

1. **Install the Forge CLI and log in** (needs an Atlassian API token):
   ```bash
   npm install -g @forge/cli@latest
   forge login
   npm install
   ```
2. **Register the app** (writes `app.id` into `manifest.yml`): `forge register`
3. **Prepare a site** with a **Jira Service Management** project for tickets and a **Jira Software** project for bugs (with a `Bug` issue type).
4. **Configure** after installing: **Jira settings → Apps → Bug Report Bridge settings** (Jira admins only):
   - default dev project, bug issue type, and *service desk → dev project* mappings
   - features on/off: automatic "it's fixed" message, progress updates, regression watch, help center status, Teamwork Graph
   - rules: duplicate match %, priority bump, regression window and match %, ticket transition after "fixed"
   - the five customer messages, with placeholders (`{name}`, `{summary}`, `{version}`, `{whatChanged}`) and a live preview

   For development you can set the defaults with Forge variables instead (`DEV_PROJECT_KEY`, `PRIORITY_BUMP_AT`, … see `src/config.js`); saved settings override them.
5. **Deploy and install:**
   ```bash
   forge deploy
   forge install --product jira
   ```
6. **Tests:** `npm test` (58 tests). While developing: `forge tunnel` and `forge logs`.

### Connect a coding agent

1. A site or org admin enables it: **Atlassian Administration → Apps → Sites → your site → Connected apps → Bug Report Bridge**, then turns on external MCP access and the tools.
2. Take the UUID from `app.id` in `manifest.yml` (after `ari:cloud:ecosystem::app/`).
3. Add the server:
   - **Claude Code:** `claude mcp add --transport http bug-report-bridge https://mcp.atlassian.com/forge/<appId>`
   - **Cursor** (`.cursor/mcp.json`): `{ "mcpServers": { "bug-report-bridge": { "url": "https://mcp.atlassian.com/forge/<appId>" } } }`
4. The first call opens an OAuth consent screen. Pick the site where the app is installed. Calls run with your own Jira permissions.
5. Optional: copy `skills/bug-report-bridge/` into your agent's skills folder (e.g. `~/.claude/skills/`).

## Demo walkthrough

1. **Escalate:** open a PDF export support ticket, click **Escalate to Dev**, review the draft, see the experts, the knowledge-risk banner and "What changed recently" (top suspect: the PDF library upgrade released the same day). Create the bug.
2. **Duplicates:** escalate two more PDF tickets. Each is matched to the bug and linked. The bug shows "3 customers affected" and its priority is raised.
3. **Knowledge risk:** mark the top expert away. The banner turns red and suggests a backup; assign the bug to them.
4. **Progress:** move the bug to In Progress. The three customers get "a developer has started working on it". Open **Customer pain** in the project sidebar: the bug tops the Fix next list.
5. **Fix:** a coding agent reads the customer context over MCP, fixes the bug and calls `report-fix-ready`.
6. **Done:** move the bug to Done. All three customers get the fix message with the agent's summary. Open one request in the help center: the Fix status panel shows *Fixed* with "What changed".
7. **Regression:** a customer replies "still timing out", or a new matching ticket arrives. The bug shows "Fix may not have held". Click **Reopen bug and tell these customers**.
