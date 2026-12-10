// Settings are read from Forge environment variables, with demo-friendly defaults.
// Set them with e.g.: forge variables set DEV_PROJECT_KEY DEV

export const config = {
  // Jira Software project where bugs are created
  devProjectKey: process.env.DEV_PROJECT_KEY || 'DEV',
  // Issue type used for new bugs
  bugIssueType: process.env.BUG_ISSUE_TYPE || 'Bug',
  // Label added to bugs created from support
  bugLabel: 'from-support',
  // Confidence above which a candidate is shown as a likely duplicate
  duplicateThreshold: Number(process.env.DUPLICATE_THRESHOLD || 0.6),
  // Raise bug priority once this many tickets are linked (0 = disabled)
  priorityBumpAt: Number(process.env.PRIORITY_BUMP_AT || 3),
  priorityBumpTo: process.env.PRIORITY_BUMP_TO || 'High',
  // Substring of the JSM transition to run after notifying the customer (empty = skip)
  notifyTransitionName: process.env.NOTIFY_TRANSITION || 'waiting for customer',
  // Max open bugs to compare against when looking for duplicates
  maxDuplicateCandidates: 40,
  // Teamwork Graph (Preview): related work, linked pull requests, experts and their teams.
  // Set USE_TEAMWORK_GRAPH=false to fall back to plain Jira data.
  useTeamworkGraph: process.env.USE_TEAMWORK_GRAPH !== 'false',
  // Work items searched / kept when looking for related work and experts
  relatedSearchMax: 50,
  relatedKeep: 5,
  relatedMinConfidence: 0.35,
  // Regression watch: days after Done during which new matching tickets and
  // "still broken" replies are flagged on the bug.
  regressionWindowDays: Number(process.env.REGRESSION_WINDOW_DAYS || 30),
  // A new ticket must match a recently fixed bug at least this well to be flagged
  regressionThreshold: Number(process.env.REGRESSION_THRESHOLD || 0.6),
};
