# Privacy policy: Bug Report Bridge

_Last updated: 17 December 2026_

Bug Report Bridge is a Forge app for Jira and Jira Service Management. It runs entirely on Atlassian's
infrastructure (it is eligible for **Runs on Atlassian**). This page explains what it reads, what it stores,
and who can see it.

## The short version

- **No data leaves Atlassian.** The app makes no calls to outside servers (no egress is declared in its manifest) and has no web triggers.
- **No AI services.** All matching, drafting and ranking is rule-based code inside the app. Customer text is never sent to any AI model, Atlassian's or anyone else's.
- **No tracking or analytics.** The app collects no usage analytics and sets no cookies.
- **The vendor cannot see your data.** Data stays in your Atlassian site and the app's Forge storage. We have no access to it.

## What the app reads

Through Atlassian's APIs, within the permissions (scopes) you grant at install:

| Data | Why |
|---|---|
| Support tickets (summary, description, comments, reporter name, organizations, SLA clocks) | Draft bugs, find duplicates, detect "still broken" replies, rank by account and SLA |
| Dev bugs (summary, description, status, priority, assignee, versions) | Duplicate matching, fix progress, customer messages |
| Teamwork Graph: related work items, pull requests, teams (read only, as the signed-in user) | Suggest who knows the area; show fix progress |
| Project lists and JSM organization names | Admin settings page |

Reads that run "as the user" only return what that person can already see in Jira.

## What the app stores

In Forge storage for your site:

| Stored | Contents |
|---|---|
| Ticket ↔ bug links | Ticket key, summary, reporter display name and account ID, dates linked and notified, which automatic updates were sent |
| Fix report | The plain-language "what changed" sentence, and optionally a pull request link, version and developer note |
| Regression signals | Ticket key and summary, reporter display name and account ID, match reason, and up to 280 characters of a customer's "still broken" reply |
| Earlier fixes | The above fix report and signals, kept when a bug is reopened |
| Away dates | Account ID, display name and return date of people marked as away, and who set it |
| Settings | Project mapping, feature switches, rules, message templates, key-account organization names and weights |

The app does **not** store email addresses, phone numbers or other contact details, and no action, Rovo
response or MCP tool returns customer contact details.

## What the app writes to Jira

- Comments on support tickets: public messages to the customer (progress, "it's fixed", "it's back"), using your templates, and internal notes for agents.
- Internal comments on dev bugs (customer impact, regression alerts).
- New bugs, issue links, priority changes, assignee and status transitions, only when a person asks for them, or as configured in settings (automatic messages and the "waiting for customer" transition on Done).

## Who can see it

- **Support agents and developers** see the data in Jira panels, limited by their own Jira permissions.
- **Customers** see only their own request's fix status in the help center: the stage, the plain-language "what changed" sentence, and how many other customers reported it. They never see issue keys, developer names or other customers.
- **Coding agents via MCP** act as the signed-in user, after an admin enables MCP access and the user consents through Atlassian's OAuth.

## Retention and deletion

- Data stays until the link, bug or setting is removed, or the app is uninstalled.
- Admins can reset settings at any time from the settings page.
- When the app is uninstalled, Atlassian deletes the app's Forge storage under its [Forge data retention policy](https://developer.atlassian.com/platform/forge/storage/).

## Data residency

Forge storage follows Atlassian's data residency for Forge apps. See [Atlassian's data residency documentation](https://developer.atlassian.com/platform/forge/data-residency/).

## Contact

Questions or requests: open an issue at <https://github.com/anshuraj669/bug-report-bridge/issues>.
