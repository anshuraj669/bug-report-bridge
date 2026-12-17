---
name: bug-report-bridge
description: Use when fixing, reproducing, triaging or prioritising a Jira bug (keys like DEV-42), or when the user asks what customers reported, how many customers a bug affects, or which bugs to fix next. Pulls real customer support context from Jira Service Management through the Bug Report Bridge MCP server.
---

# Bug Report Bridge: customer context for bug fixing

The Bug Report Bridge MCP server connects Jira bugs to the customer support tickets that reported them. Use it so your fix matches what customers actually experienced, not just the bug title.

## Tools

| Tool | Use it to |
|---|---|
| `list-top-customer-bugs` | Find which open bugs affect the most customers (pick what to fix next) |
| `get-support-context` | Get the customer reports for one bug: symptoms, environments, repro steps, exact error messages |
| `get-bug-customer-impact` | Get ticket count, distinct customers, and first/latest report dates |
| `find-duplicate-bugs` | Check whether a support ticket matches an existing open bug |
| `find-experts-and-related-work` | Similar past and current work, its pull requests, and the people (and teams) who know this area. From Teamwork Graph |
| `find-recent-changes` | Likely causes: similar work finished, pull requests merged, deployments and releases just before customers first reported the problem |
| `report-fix-ready` | After you fix a bug: save a plain-language summary that customers get when the bug is Done. Contacts nobody now |
| `check-regressions` | Did a fix hold? With a bug key: watching / held / regressed, with what customers said after the fix and earlier fixes that didn't hold. Without a key: every bug whose fix may not have held |
| `get-customer-pain` | What to fix next: open bugs ranked by customers still waiting (key accounts weigh more), days waited, priority, SLA risk and regressions, with owner, accounts and SLA time left; plus fixes that didn't hold |
| `get-fix-progress` | Where the fix is: linked pull requests, deployments, linked work and a plain stage ("Fix in review", "Released"). From Teamwork Graph |

## Workflows

### Fixing a bug
1. When the user mentions a bug key (e.g. "fix DEV-42"), call `get-support-context` with `bugKey` **before** reading code.
2. Use `analysis.likelyReproSteps`, `analysis.environments` and `analysis.errorMessages` to:
   - search the codebase for the exact error strings,
   - focus on the environments customers reported (e.g. Safari only),
   - write a failing test that reproduces what customers saw, then fix it.
   If `previousFixes` is not empty, this bug was fixed before and came back. Read `whatChanged`, `technicalNote` and
   `whyReopened` first: your fix must cover what the earlier one missed, and the test should reproduce the regression.
3. Call `find-recent-changes` with the bug key. Start your investigation with the top suspect (e.g. a library upgrade merged two
   days before the first report); read that change before anything else.
4. Call `find-experts-and-related-work` with the bug key. Read the pull requests on related work: earlier fixes in the same area
   show where the code lives. Suggest the listed experts as reviewers.
5. In your summary or PR description, write:
   `Fixes DEV-42 (reported by N customers via support)` and list the symptoms the fix addresses.
6. After the fix is committed (and the PR opened), call `report-fix-ready` with:
   - `customerSummary`: 1-2 sentences on what the customer will notice, e.g. "Large monthly reports now export to PDF in a few
     seconds instead of showing a blank page." No code, file names, links, issue keys or jargon (PR, merge, deploy, exception).
   - `prUrl`, `version` and `technicalNote` (root cause, tests added) if you have them.
   If it returns `problems`, rewrite the summary and call again. Show the user the `messagePreview`.
7. Do not paste raw ticket text into code, commits or PRs. It is customer data.

### Choosing what to work on
1. Call `get-customer-pain`. `fixNext` is already ranked by `pain` (customers waiting, weighted by key account × time waited × priority × SLA risk, doubled for regressions).
2. Present the top few with customers waiting, days waited, status and owner. Flag `regressed` bugs first, then any with `sla.breached`; name `keyAccounts`.
3. Suggest the top one, with the customer impact as the reason. (`list-top-customer-bugs` is a simpler count-only ranking.)

### After a fix ships
- Call `check-regressions` with the bug key to see whether customers reported the problem again since it was marked Done.

### Triage
- Given a support ticket key, call `find-duplicate-bugs`. A confidence of 0.7 or higher usually means it is the same problem.

## Notes
- `find-experts-and-related-work` and `get-fix-progress` use Teamwork Graph (Preview). If `teamworkGraph.ok` is false, the Jira data is still valid; pull request data is just missing.
- All tools are read-only except `report-fix-ready`, which only saves a summary on the bug (the team can edit it in Jira). Escalating tickets and notifying customers happen in Jira, not from your coding agent.
- Results respect the user's Jira permissions. If a tool returns `{ "error": ... }`, report it plainly; it usually means a wrong key or no access.
- Customer contact details are never returned. Don't try to infer who the customers are.
