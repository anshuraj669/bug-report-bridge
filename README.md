# Bug Report Bridge

A Forge app for Codegist 2026. It turns support tickets (Jira Service Management) into developer-ready bugs, stops duplicate bugs, and tells every affected customer when a bug is fixed.

## What it does

| Where | What you see |
|---|---|
| **Support ticket** (JSM) | "Escalate to Dev" button → drafted bug (steps, expected/actual, environment, severity), duplicate matches with % confidence, "ask the customer" for missing info |
| **Dev bug** (Jira Software) | "N customers affected" panel, list of linked tickets, priority raised automatically when many tickets link |
| **Bug moves to Done** | Every linked ticket gets a friendly public "it's fixed" comment and moves to *Waiting for customer* |
| **Support ticket or bug** (Teamwork Graph) | "Who knows this area": experts ranked from similar work and the pull requests they wrote or reviewed, with their teams. Related work. "Fix progress" (in review, merged, released) so support can update the customer |
| **Knowledge risk** | "Only Kevin knows this area (77%) and he's away until 31 Dec. Backup: Jennifer", with one-click assign to the backup. Anyone can mark people away in the panel or via Rovo |
| **What changed recently** | Likely causes: similar work finished, pull requests merged, deployments and releases in the 14 days before the first customer report, closest first |
| **Regression watch** | For 30 days after Done, a new ticket that matches the fixed bug, or a customer replying "still broken" to the fix message, flags the bug: "The fix may not have held". One click reopens it, links the new tickets, tells those customers the team is on it, and they get the "it's fixed" message again when it's Done |
| **Rovo chat** | `Bug Report Bridge` agent with 14 actions other agents can reuse |
| **Your coding agent** (Claude Code, Cursor, …) | MCP tools via `rovo:mcp`: top customer bugs, full customer context for a bug, impact, duplicate check, plus a `SKILL.md` |

## Project layout

```
manifest.yml                  modules: issue panel, rovo:agent, rovo:mcp, 10 actions, trigger
resources/prompts/            Rovo agent prompt
skills/bug-report-bridge/     SKILL.md for third-party agents using the MCP server
src/index.js                  handler exports
src/config.js                 settings (env variables)
src/core/bridge.js            business logic shared by panel, actions and trigger
src/lib/jira.js               Jira + JSM REST helpers
src/lib/heuristics.js         rule-based drafting, duplicate scoring, summaries, expert ranking, fix stage
src/lib/twg.js                Teamwork Graph client (curated GraphQL queries, as the user)
src/lib/twg-queries.js        the GraphQL queries (validated against the schema in tests)
src/lib/store.js              ticket <-> bug mapping in Forge KVS
src/lib/adf.js                Atlassian Document Format helpers
src/resolvers/index.js        issue panel backend
src/actions/index.js          Rovo actions
src/triggers/onIssueUpdated.js  "bug done → notify customers"
src/frontend/index.jsx        UI Kit panel (support view + bug view)
test/                         unit tests (npm test); test/fixtures/twg-schema.graphql = Teamwork Graph schema
```

## Setup

1. **Log in to Forge** (needs an Atlassian API token):
   ```bash
   npm install -g @forge/cli@latest
   forge login
   ```
2. **Register the app.** This adds `app.id` to `manifest.yml`:
   ```bash
   forge register
   ```
3. **Prepare the demo site.** You need both:
   - a **Jira Service Management** project (e.g. key `HELP`)
   - a **Jira Software** project for bugs, key `DEV` by default, with a `Bug` issue type
4. **Settings (optional).** Defaults are in `src/config.js`:
   ```bash
   forge variables set DEV_PROJECT_KEY DEV
   forge variables set PRIORITY_BUMP_AT 3        # 0 to disable
   forge variables set NOTIFY_TRANSITION "waiting for customer"
   forge variables set USE_TEAMWORK_GRAPH false  # turn off Teamwork Graph lookups
   ```
5. **Deploy and install:**
   ```bash
   forge deploy
   forge install --product jira   # pick your demo site
   ```
6. While developing: `forge tunnel` for live reload, `forge logs` for errors.

## AI and cost

The app uses no paid AI and calls no AI model itself, so it costs nothing to run and no ticket data leaves Atlassian.

- **Rule-based logic** (`src/lib/heuristics.js`): drafting, duplicate detection (TF-IDF similarity with synonym groups), customer summaries, expert ranking and fix messages. Tested against the demo tickets in `test/`.
- **Rovo does the language work:** the Rovo agent gets the rule-based draft plus the raw ticket text, rewrites it in chat, and passes its improved title, steps and severity to `escalate-ticket`.
- **Coding agents write the customer update:** `report-fix-ready` lets the developer's own agent (Claude Code, Cursor, ...) describe the fix in customer language, checked for jargon before it's saved.

## Teamwork Graph

The app reads Teamwork Graph with curated GraphQL queries (no persisted Cypher queries needed), always **as the current user**, so people only see what they're allowed to see.

| Feature | How it works |
|---|---|
| **Who knows this area** | Jira search finds similar work in the dev project (open or done). Teamwork Graph `jiraWorkItemDevelopmentArtifacts` adds each item's pull requests. People are ranked: finished similar work > PR author > open similar work > PR reviewer. `atlassianUserInTeams` adds their teams. One click assigns the bug. |
| **Related work** | The top similar work items, with their pull requests |
| **Knowledge risk** | How much of the evidence sits with one person (70%+ = concentrated), combined with who is marked away. Backup = the next available expert, else an available member of the top expert's team (`atlassianTeamMembers`) |
| **What changed recently** | Related work finished (Jira), versions released (Jira), pull requests merged and deployments (`jiraWorkItemDevelopmentArtifacts`) in the 14 days before the first customer report, scored by similarity × closeness |
| **Fix progress** | For a bug (or the bug a ticket was escalated to): `jiraWorkItemDevelopmentArtifacts` (PRs, branches, commits, deployments) and `jiraWorkItemHierarchy` (linked, blocking, parent, child) → a plain stage: Not started, In development, Fix in review, Fix merged, Being tested, Released |

Notes:
- Teamwork Graph is in Preview. Every lookup is best effort; if it fails, the panel and agent still work with Jira data and say so (`teamworkGraph.note`).
- Scopes: `read:graph:issue:jira`, `read:graph:user:atlassian`, `read:graph:team:atlassian`, `read:graph:pull-request:external`, `read:graph:branch:external`, `read:graph:commit:external`, `read:graph:deployment:external`. A missing scope returns empty results, not an error.
- Installing apps with Teamwork Graph scopes needs an organization admin.
- Pull requests and deployments only appear if the site has a connected dev tool (Bitbucket, GitHub, GitLab, CI/CD).
- Turn it off with `forge variables set -e <env> USE_TEAMWORK_GRAPH false`.

## MCP server (rovo:mcp)

The app exposes 9 tools. All but one are read-only. `report-fix-ready` only saves a summary on the bug; escalating and notifying customers are deliberately not exposed to external agents.

| Tool | Returns |
|---|---|
| `list-top-customer-bugs` | Open bugs ranked by linked support tickets / customers |
| `get-support-context` | Linked ticket text + summary: symptoms, environments, repro steps, error messages |
| `get-bug-customer-impact` | Ticket count, customer count, first/latest report |
| `find-duplicate-bugs` | Open bugs matching a support ticket, with confidence |
| `find-experts-and-related-work` | Similar work, its pull requests, ranked experts and their teams (Teamwork Graph) |
| `get-fix-progress` | PRs, deployments, linked work and a plain fix stage (Teamwork Graph) |
| `find-recent-changes` | Likely causes: related work, PRs, deployments and releases just before the first customer report |
| `check-regressions` | Did the fix hold? Watching / held / regressed with what customers said after Done; without a key, every bug whose fix may not have held |
| `report-fix-ready` | The coding agent says what it fixed, in customer language. Saved on the bug (plus a visible Jira comment), editable in the panel, and used in the "it's fixed" message when the bug is Done. Text with code, links, issue keys or jargon is sent back with reasons to rewrite |

Tools appear automatically in **Rovo Studio**. To use them from an external client (Preview):

1. A site/org admin enables it: **Atlassian Administration → Apps → Sites → your site → Connected apps → Bug Report Bridge**, turn on external MCP exposure and the tools.
2. Take the UUID from `app.id` in `manifest.yml` (the part after `ari:cloud:ecosystem::app/`).
3. Add the server to your client:
   - **Claude Code:** `claude mcp add --transport http bug-report-bridge https://mcp.atlassian.com/forge/<appId>`
   - **Cursor** (`.cursor/mcp.json`): `{ "mcpServers": { "bug-report-bridge": { "url": "https://mcp.atlassian.com/forge/<appId>" } } }`
4. The first call opens an OAuth consent screen. Pick the site where the app is installed. Calls run with your own Jira permissions.
5. Optional: copy `skills/bug-report-bridge/` into your agent's skills folder (e.g. `~/.claude/skills/`) so it knows when and how to use the tools.

**MCP demo (the full loop):** in Claude Code, ask *"Which bug hurts customers most? Fix it."*
1. `list-top-customer-bugs` → the PDF bug, 3 customers.
2. `get-support-context` → the exact error customers saw; the agent finds it in the code and fixes it.
3. `report-fix-ready` → "Large monthly reports now export to PDF in a few seconds instead of showing a blank page."
4. Move the bug to Done in Jira → all 3 customers get a message that includes that sentence.
5. A customer replies "still getting a blank page" → the bug shows "Fix may not have held". Reopen it; the next time the agent
   calls `get-support-context` it gets `previousFixes`: what the first fix changed and why it was reopened.

## Regression watch

| Signal | How it is detected |
|---|---|
| New ticket matches a fixed bug | Trigger `avi:jira:created:issue`: the new JSM ticket is compared (same text matching as duplicates) with bugs resolved in the last 30 days. A match of 60%+ is flagged on the bug, and an agent-only note goes on the ticket |
| Customer says it's still broken | Trigger `avi:jira:commented:issue`: a public reply from the ticket's reporter after the fix notice is checked with rules ("still", "again", "same error", "didn't help", or a problem word without thanks) |

Nothing is reopened automatically. In the bug panel: **Reopen bug and tell these customers** or **Not related**. In the ticket panel: **Link and reopen**. Reopening moves the bug out of Done, archives the old fix summary into `previousFixes`, and puts those customers back in the "waiting for fix" list. Settings: `REGRESSION_WINDOW_DAYS` (30), `REGRESSION_THRESHOLD` (0.6).

## Demo seed data

Create these JSM tickets so the duplicate check has something to find:

- `HELP`: "Export to PDF crashes": *"When I click Export > PDF on the monthly report the page goes white. Chrome 130 on Windows 11."*
- `HELP`: "Can't download report as PDF": *"PDF export spins forever then shows 'Something went wrong'."*
- `HELP`: "PDF button broken": *"Pressing PDF does nothing on Safari."*
- `HELP`: "How do I change my password?" (not a bug, for contrast)
- A few unrelated open bugs in `DEV` (e.g. "Login page slow", "Dark mode colors wrong")

Demo flow: escalate ticket 1 → new bug. Escalate tickets 2 and 3 → the duplicate is found and linked. Open the bug → "3 customers affected", priority raised. Move the bug to Done → all 3 tickets get a fix message.

## Things to check on first deploy

- **Rovo action context:** the docs show the issue context both inside `payload` and as a second argument. `src/actions/index.js` handles both. Check `forge logs` if the agent can't find "this ticket".
- **Trigger changelog:** `onIssueUpdated` falls back to reading the issue status if the changelog shape is different from what it expects.
- **Public comments** use the JSM API `/rest/servicedeskapi/request/{key}/comment`, posted as the app.

## Stretch ideas

- Show the fix PR from Bitbucket on the support ticket
- Weekly Confluence report: top bugs by support load
