// Settings. Defaults come from Forge environment variables (handy for development);
// a Jira admin can override them in the app's settings page (stored in KVS, see lib/settings.js).
// Pure module: no Forge imports, so validation is unit tested.

export const DEFAULTS = Object.freeze({
  // Jira Software project where bugs are created, unless a service desk is mapped to another one
  devProjectKey: process.env.DEV_PROJECT_KEY || 'DEV',
  // Service desk project -> dev project, e.g. [{ serviceDesk: 'HELP', devProject: 'MOBILE' }]
  projectMap: [],
  // Issue type used for new bugs
  bugIssueType: process.env.BUG_ISSUE_TYPE || 'Bug',
  // Confidence above which a candidate is shown as a likely duplicate
  duplicateThreshold: Number(process.env.DUPLICATE_THRESHOLD || 0.6),
  // Raise bug priority once this many tickets are linked (0 = disabled)
  priorityBumpAt: Number(process.env.PRIORITY_BUMP_AT || 3),
  priorityBumpTo: process.env.PRIORITY_BUMP_TO || 'High',
  // Tell customers automatically when the bug moves to Done
  autoNotifyOnDone: process.env.AUTO_NOTIFY !== 'false',
  // Substring of the JSM transition to run after notifying the customer (empty = skip)
  notifyTransitionName: process.env.NOTIFY_TRANSITION ?? 'waiting for customer',
  // Tell waiting customers when work starts and when a fix is being checked
  progressUpdates: process.env.PROGRESS_UPDATES !== 'false',
  // Regression watch: flag new matching tickets and "still broken" replies after Done
  regressionWatch: process.env.REGRESSION_WATCH !== 'false',
  regressionWindowDays: Number(process.env.REGRESSION_WINDOW_DAYS || 30),
  regressionThreshold: Number(process.env.REGRESSION_THRESHOLD || 0.8), // stricter than duplicates: "your fix didn't hold" is a bigger claim
  // Show fix status to customers on the help center request page
  portalStatus: process.env.PORTAL_STATUS !== 'false',
  // Teamwork Graph (Preview): related work, pull requests, experts and their teams
  useTeamworkGraph: process.env.USE_TEAMWORK_GRAPH !== 'false',
  // Key customer accounts (JSM organizations) and how much more their tickets count, e.g. [{ name: 'Acme', weight: 3 }]
  orgWeights: [],
  // Read SLA clocks on waiting tickets and rank bugs whose tickets are close to breaching higher
  slaAwareness: process.env.SLA_AWARENESS !== 'false',
  // Customer message templates (null = built-in default, see heuristics.DEFAULT_TEMPLATES)
  templates: {},
});

// Fixed values (not editable)
const FIXED = {
  bugLabel: 'from-support',
  maxDuplicateCandidates: 40,
  relatedSearchMax: 50,
  relatedKeep: 5,
  relatedMinConfidence: 0.35,
};

/** The live settings object every module reads. Updated in place by applySettings(). */
export const config = { ...DEFAULTS, ...FIXED };

export const EDITABLE = Object.keys(DEFAULTS);
export const TEMPLATE_KEYS = ['fixed', 'fixedAgain', 'started', 'fixReady', 'reopened'];
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];

/**
 * Check settings sent by the admin page. Returns { settings, problems }.
 * Only known keys are kept; anything invalid is reported, not silently changed.
 */
export function validateSettings(input = {}) {
  const problems = [];
  const out = {};
  const num = (k, min, max) => {
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < min || n > max) problems.push(`${k} must be between ${min} and ${max}.`);
    else out[k] = n;
  };
  const bool = (k) => {
    if (typeof input[k] !== 'boolean') problems.push(`${k} must be true or false.`);
    else out[k] = input[k];
  };

  const dev = String(input.devProjectKey || '').trim().toUpperCase();
  if (!PROJECT_KEY.test(dev)) problems.push('Choose the default dev project.');
  else out.devProjectKey = dev;

  const map = Array.isArray(input.projectMap) ? input.projectMap : [];
  out.projectMap = [];
  const seen = new Set();
  for (const row of map) {
    const sd = String(row?.serviceDesk || '').trim().toUpperCase();
    const dp = String(row?.devProject || '').trim().toUpperCase();
    if (!sd && !dp) continue;
    if (!PROJECT_KEY.test(sd) || !PROJECT_KEY.test(dp)) {
      problems.push('Each project mapping needs a service desk and a dev project.');
      continue;
    }
    if (seen.has(sd)) {
      problems.push(`${sd} is mapped twice.`);
      continue;
    }
    if (sd === dp) {
      problems.push(`${sd} can't be its own dev project.`);
      continue;
    }
    seen.add(sd);
    out.projectMap.push({ serviceDesk: sd, devProject: dp });
  }

  const type = String(input.bugIssueType || '').trim();
  if (!type || type.length > 60) problems.push('Bug issue type is required.');
  else out.bugIssueType = type;

  num('duplicateThreshold', 0.3, 0.95);
  num('priorityBumpAt', 0, 50);
  if (!PRIORITIES.includes(input.priorityBumpTo)) problems.push(`priorityBumpTo must be one of ${PRIORITIES.join(', ')}.`);
  else out.priorityBumpTo = input.priorityBumpTo;
  num('regressionWindowDays', 1, 180);
  num('regressionThreshold', 0.3, 0.95);
  for (const k of ['autoNotifyOnDone', 'progressUpdates', 'regressionWatch', 'portalStatus', 'useTeamworkGraph', 'slaAwareness']) bool(k);

  out.orgWeights = [];
  const seenOrg = new Set();
  for (const row of Array.isArray(input.orgWeights) ? input.orgWeights : []) {
    const name = String(row?.name || '').trim();
    if (!name && !row?.weight) continue;
    const weight = Number(row?.weight);
    if (!name || name.length > 100) {
      problems.push('Each key account needs an organization name.');
      continue;
    }
    if (!Number.isFinite(weight) || weight < 1 || weight > 10) {
      problems.push(`The weight for ${name} must be between 1 and 10.`);
      continue;
    }
    if (seenOrg.has(name.toLowerCase())) {
      problems.push(`${name} is listed twice.`);
      continue;
    }
    seenOrg.add(name.toLowerCase());
    out.orgWeights.push({ name, weight: Math.round(weight * 10) / 10 });
  }
  out.notifyTransitionName = String(input.notifyTransitionName ?? '').trim().slice(0, 60);

  out.templates = {};
  for (const k of TEMPLATE_KEYS) {
    const t = String(input.templates?.[k] ?? '').trim();
    if (!t) continue; // empty = use the default
    if (t.length < 20 || t.length > 1000) problems.push(`The "${k}" message must be 20 to 1000 characters.`);
    else out.templates[k] = t;
  }
  return { settings: out, problems };
}

/** Put saved settings (already validated) on top of the defaults. */
export function applySettings(saved) {
  Object.assign(config, DEFAULTS, FIXED);
  if (!saved) return config;
  for (const k of EDITABLE) if (saved[k] !== undefined) config[k] = saved[k];
  return config;
}

/** Project key of an issue key: "PLAT-12" -> "PLAT". */
export const projectOf = (issueKey) => String(issueKey || '').split('-')[0];

/** Dev project for a service desk project (mapping first, then the default). */
export function devProjectFor(serviceDeskKey) {
  return config.projectMap.find((m) => m.serviceDesk === serviceDeskKey)?.devProject || config.devProjectKey;
}

/** Every dev project the app works with. */
export function devProjects() {
  return [...new Set([config.devProjectKey, ...config.projectMap.map((m) => m.devProject)])];
}

export const isDevProject = (projectKey) => devProjects().includes(projectKey);
