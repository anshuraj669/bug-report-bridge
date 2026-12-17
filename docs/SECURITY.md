# Security: Bug Report Bridge

## Platform

- Built on **Atlassian Forge** and hosted by Atlassian. Eligible for **Runs on Atlassian**: no external egress, no web triggers, no remote back end.
- Data at rest sits in Forge storage, encrypted and managed by Atlassian.
- Runtime: Node.js 22 on Forge, sandboxed per invocation.

## Permissions (scopes) and why each is needed

| Scope | Used for |
|---|---|
| `read:jira-work` | Read tickets, bugs, comments, versions, fields |
| `write:jira-work` | Create bugs, link issues, post internal comments, raise priority, transition and assign |
| `read:jira-user` | Display names of reporters, assignees and experts |
| `read:servicedesk-request` | Customer comments, organizations and SLA clocks on requests |
| `write:servicedesk-request` | Public replies to customers and agent-only notes |
| `storage:app` | Ticket ↔ bug links, fix reports, settings |
| `read:graph:*` (Teamwork Graph) | Related work, pull requests, teams; read only, always as the signed-in user |

No admin, user-management or delete scopes are requested.

## Access control

- **Panels and dashboard** read Jira data as the signed-in user, so people see only what Jira already lets them see.
- **Customer-facing reads** (help center panel) run as the app but return only customer-safe fields for the customer's own request: stage, plain "what changed" text, and a count of others affected.
- **Settings**: every settings call checks the caller has the Jira **Administer** permission on the server side, not only in the page.
- **Automatic actions** (triggers) run as the app and only post templated messages, internal notes and the configured transition.
- **Rovo agent**: actions that change data (escalate, notify, reopen, mark away) are confirmed by the user first.
- **MCP**: off until a site admin enables it; each coding agent then signs in through Atlassian OAuth and acts as that user.

## Input handling

- Words taken from ticket text are reduced to letters and digits, and issue keys are checked against a strict pattern, before either goes into a JQL search. REST paths are built with Forge's `route` template, which escapes them.
- Customer message templates allow only known placeholders; typos are rejected on save.
- The "what changed" sentence for customers is checked for jargon, code, links and issue keys before it can be saved.
- Errors shown to customers are generic; details go only to the app's Forge logs.
- Logs never contain customer message text or contact details.

## No AI, no third parties

All logic is deterministic code in the app. Customer content is never sent to an AI model or any third-party service.

## Reporting a vulnerability

Please report security issues privately through [GitHub security advisories](https://github.com/anshuraj669/bug-report-bridge/security/advisories/new) instead of a public issue. We aim to acknowledge reports within 3 business days.
