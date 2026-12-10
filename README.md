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
| **Fix progress** | After escalation: the bug's stage in plain words (Fix in review, Released, …) so support can update the customer |

### For developers (Jira bug panel)

| Feature | What you get |
|---|---|
| **Customer impact** | "3 customers affected", the linked tickets, first/latest report. Priority is raised automatically when enough tickets link (default 3) |
| **Who knows this area** | Experts ranked from similar work they finished and pull requests they wrote or reviewed, with their teams (Teamwork Graph). One-click assign |
| **Knowledge risk** | "Only Kevin Campbell knows this area (77% of the evidence) and they are away until 2026-12-31. Backup: Jennifer Evans." with **Assign to backup**. Anyone can **Mark away** a person with a date |
| **What changed recently** | Likely causes in the 14 days before the first customer report: similar work finished, versions released, pull requests merged, deployments. Closest and most similar first, shown as leads, not proof |
| **What we'll tell customers** | The plain-language fix summary (usually written by a coding agent), checked for jargon, editable before Done |
| **Regression watch** | After Done: "Watching the fix: no new reports in 3 days", "Fix held", or "Fix may not have held" with the customer reports, **Reopen bug and tell these customers** and **Not related** |

### Automatic

| When | What happens |
|---|---|
| **Bug moves to Done** | Every linked ticket gets a friendly public comment ("good news: … has been fixed in version 2.4.1. What changed: …") and moves to *Waiting for customer*. The regression watch starts |
| **New support ticket** | Compared with bugs fixed in the last 30 days. A 60%+ match is flagged on the bug, with an agent-only note on the ticket |
| **Customer replies after the fix notice** | "Still getting a blank page", "same error", "didn't help" → flagged on the bug. A plain "thanks, works now" is not |
| **Bug reopened as a regression** | New tickets are linked, those customers are told the team is on it, the old fix summary is archived, and they get "thanks for your patience: … is now fixed properly" when it's Done again |

Nothing is reopened or reassigned without a person clicking (or confirming in Rovo).

### Rovo agent

The **Bug Report Bridge** agent has 14 actions that other Rovo agents can reuse:

| Action | Type |
|---|---|
| `draft-bug-from-ticket`, `find-duplicate-bugs`, `escalate-ticket` | Triage and escalation (escalate asks for confirmation) |
| `get-bug-customer-impact`, `get-support-context`, `list-top-customer-bugs` | Customer impact and context |
| `notify-affected-customers` | Tell customers a bug is fixed (confirmation required) |
| `find-experts-and-related-work`, `set-person-away` | Experts, knowledge risk, availability |
| `find-recent-changes`, `get-fix-progress` | Likely causes, where the fix is |
| `report-fix-ready` | Save the customer-facing fix summary |
| `check-regressions`, `reopen-as-regression` | Did the fix hold? Reopen if not (confirmation required) |

Conversation starters include *"Escalate this ticket to the dev team"*, *"Who should fix this?"*, *"What changed recently that could have caused this?"* and *"Which fixes didn't hold?"*.

### MCP server for coding agents (`rovo:mcp`)

9 tools for Claude Code, Cursor and other MCP clients, plus a [`SKILL.md`](skills/bug-report-bridge/SKILL.md) that tells the agent when to use them. All are read-only except `report-fix-ready`, which only saves a summary on the bug. Escalating, notifying and reopening are deliberately not exposed to external agents.

| Tool | Returns |
|---|---|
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
1. `list-top-customer-bugs` → the PDF bug, 3 customers.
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

Forge KVS holds the ticket ↔ bug links, the fix report, regression signals, earlier fixes and away dates. Customer contact details are never returned by any action or tool.

## Project layout

```
manifest.yml                     issue panel, rovo:agent, rovo:mcp, 14 actions, 3 triggers
resources/prompts/               Rovo agent prompt
skills/bug-report-bridge/        SKILL.md for coding agents using the MCP server
src/index.js                     handler exports
src/config.js                    settings (Forge environment variables)
src/core/bridge.js               business logic shared by panel, actions and triggers
src/lib/heuristics.js            rule-based logic (pure, unit tested)
src/lib/jira.js                  Jira + JSM REST helpers
src/lib/twg.js, twg-queries.js   Teamwork Graph client and queries
src/lib/store.js                 Forge KVS storage
src/lib/adf.js                   Atlassian Document Format helpers
src/resolvers/index.js           issue panel backend
src/actions/index.js             Rovo actions
src/triggers/onIssueUpdated.js   bug Done → start the watch, notify customers
src/triggers/regressionWatch.js  new ticket / customer reply → regression check
src/frontend/index.jsx           UI Kit panel (support view + bug view)
test/                            unit tests; fixtures/twg-schema.graphql validates the queries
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
4. **Settings** (optional, defaults in `src/config.js`):
   ```bash
   forge variables set DEV_PROJECT_KEY DEV                  # dev project key
   forge variables set PRIORITY_BUMP_AT 3                   # 0 disables the priority bump
   forge variables set PRIORITY_BUMP_TO High
   forge variables set NOTIFY_TRANSITION "waiting for customer"
   forge variables set DUPLICATE_THRESHOLD 0.6
   forge variables set REGRESSION_WINDOW_DAYS 30
   forge variables set REGRESSION_THRESHOLD 0.6
   forge variables set USE_TEAMWORK_GRAPH false             # turn off Teamwork Graph
   ```
5. **Deploy and install:**
   ```bash
   forge deploy
   forge install --product jira
   ```
6. **Tests:** `npm test` (38 tests). While developing: `forge tunnel` and `forge logs`.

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
4. **Fix:** a coding agent reads the customer context over MCP, fixes the bug and calls `report-fix-ready`.
5. **Done:** move the bug to Done. All three customers get the fix message with the agent's summary.
6. **Regression:** a customer replies "still timing out", or a new matching ticket arrives. The bug shows "Fix may not have held". Click **Reopen bug and tell these customers**.
