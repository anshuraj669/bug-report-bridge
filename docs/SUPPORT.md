# Support: Bug Report Bridge

## Getting help

- **Questions and bug reports:** <https://github.com/anshuraj669/bug-report-bridge/issues>
- **Security issues:** report privately, see [SECURITY.md](SECURITY.md)
- **Response time:** we aim to reply within 2 business days.

## Before you open an issue

Please include:
- what you did, what you expected and what happened;
- where (support ticket panel, bug panel, Customer pain page, settings, help center, Rovo or MCP);
- the issue keys involved, if you can share them.

Please don't paste customer messages or personal data into a public issue.

## Common questions

**The app panel doesn't appear on an issue.**
Open the issue, click **Apps** (or ⋯) under the title, and choose **Bug Report Bridge**. The panel works on service desk tickets and on bugs in the dev projects chosen in settings.

**Bugs are created in the wrong project.**
Go to Jira settings → Apps → **Bug Report Bridge settings** and set the default dev project, or map each service desk to its own dev project.

**Customers weren't told when the bug was Done.**
Check that "Tell customers automatically when the bug is Done" is on in settings, and that the tickets were linked to the bug (the bug panel lists them). You can also click **Notify customers now** in the bug panel.

**The "fix being checked" update never goes out.**
It's sent when the bug reaches a review or testing status (a name containing review, test, QA, verify or staging), or when a developer saves the "What we'll tell customers" sentence.

**Key accounts or SLA times don't show.**
Key accounts use JSM organizations: add customers to organizations, then list the important ones with a weight under **Key accounts** in settings. SLA times need SLAs configured on the service desk and **SLA awareness** switched on.

**A new ticket was wrongly flagged as a regression.**
Click **Not related** on the bug's panel. To make matching stricter, raise the regression match percentage in settings.
