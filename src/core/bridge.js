// Core business logic, shared by the issue panel (resolvers), Rovo actions and the trigger.

import { config, devProjectFor, isDevProject, devProjects, projectOf } from '../config';
import * as jira from '../lib/jira';
import * as store from '../lib/store';
import * as twg from '../lib/twg';
import { buildBugDescription } from '../lib/adf';
import {
  draftBugFromText,
  summariseReportsFromText,
  searchTerms,
  rankDuplicatesByText,
  rankExperts,
  fixStage,
  checkCustomerSummary,
  fixMessageTemplate,
  knowledgeRisk,
  isAway,
  rankRecentChanges,
  classifyCustomerReply,
  regressionWatch,
  regressionAckMessage,
  progressMilestone,
  shouldSendUpdate,
  progressMessage,
  painScore,
  daysSince,
  portalStatus,
} from '../lib/heuristics';
import { accountImpact, accountsLabel, urgentSla, slaRisk, slaFactor, slaLabel, logSent, valueStats } from '../lib/impact';

/** Which view should the panel show for this issue? */
export async function getPanelState(issueKey, as = 'user') {
  const issue = await jira.getIssue(issueKey, as);

  if (issue.projectType === 'service_desk') {
    const link = await store.getTicketLink(issueKey);
    let bug = null;
    if (link?.bugKey) {
      try {
        const b = await jira.getIssue(link.bugKey, as);
        bug = { key: b.key, summary: b.summary, status: b.statusName, statusCategory: b.statusCategory };
      } catch {
        bug = { key: link.bugKey, summary: '(not visible to you)', status: 'Unknown' };
      }
    }
    let regression = null;
    if (link?.bugKey) {
      const record = await store.getBugRecord(link.bugKey);
      regression = (record.regressions || []).find((r) => r.ticketKey === issueKey && !r.dismissed) || null;
    }
    return { mode: 'support', issue, link, bug, regression };
  }

  if (isDevProject(issue.projectKey)) {
    return { mode: 'bug', issue, impact: await getImpact(issueKey, { bugStatusCategory: issue.statusCategory }) };
  }

  return { mode: 'none', issue, devProjectKey: devProjects().join(', ') };
}

/** Rule-based draft and/or duplicate candidates for a support ticket. */
export async function analyseTicket(ticketKey, as = 'user', { draft = true, duplicates = true } = {}) {
  const ticket = await jira.getIssue(ticketKey, as);

  const draftP = draft
    ? jira.getComments(ticketKey, as).then(async (comments) => ({ comments, draft: draftBugFromText(ticket, comments) }))
    : Promise.resolve({ comments: [], draft: null });
  const dupP = duplicates
    ? jira
        .searchOpenBugs(devProjectFor(ticket.projectKey), config.bugIssueType, config.maxDuplicateCandidates, as)
        .then((candidates) => rankDuplicatesByText(ticket, candidates))
    : Promise.resolve([]);

  const fixedP = duplicates && config.regressionWatch ? findRecentlyFixedMatches(ticket, as).catch(() => []) : Promise.resolve([]);

  const [draftResult, dupResult, recentlyFixed] = await Promise.all([draftP, dupP, fixedP]);
  return {
    ticket,
    comments: draftResult.comments,
    draft: draftResult.draft,
    duplicates: dupResult.filter((d) => d.confidence >= config.duplicateThreshold),
    recentlyFixed,
  };
}

/** Create a new dev bug from a draft and link it to the ticket. */
export async function createBugFromDraft(ticketKey, draft, as = 'user') {
  const ticket = await jira.getIssue(ticketKey, as);
  const created = await jira.createIssue(
    {
      project: { key: devProjectFor(ticket.projectKey) },
      issuetype: { name: config.bugIssueType },
      summary: draft.title,
      description: buildBugDescription(draft, ticket),
      labels: [config.bugLabel, `severity-${String(draft.severity || 'medium').toLowerCase()}`],
    },
    as
  );
  const result = await linkTicketToBug(ticketKey, created.key, as, ticket);
  if (draft.assigneeAccountId) {
    try {
      await jira.assignIssue(created.key, draft.assigneeAccountId, as);
      result.assigned = true;
    } catch (e) {
      console.warn(`Assigning ${created.key} failed: ${e.message}`);
      result.assigned = false;
    }
  }
  return result;
}

/** Link a ticket to an existing bug (dedupe path) and maybe raise its priority. */
export async function linkTicketToBug(ticketKey, bugKey, as = 'user', ticketIn = null) {
  const ticket = ticketIn || (await jira.getIssue(ticketKey, as));
  const bug = await jira.getIssue(bugKey, as); // also validates the bug exists / is visible
  if (!isDevProject(bug.projectKey)) {
    throw new Error(`${bugKey} is not in a dev project (${devProjects().join(', ')})`);
  }

  await jira.linkIssues(ticketKey, bugKey, as);
  const record = await store.recordLink(ticket, bugKey);

  const count = record.tickets.length;
  if (count > 1) {
    await jira.addInternalComment(
      bugKey,
      `Another customer report linked: ${ticketKey} ("${ticket.summary}"). ${count} support tickets now affected.`
    );
  }
  if (config.priorityBumpAt > 0 && count >= config.priorityBumpAt && !record.priorityBumped) {
    try {
      await jira.updateIssue(bugKey, { priority: { name: config.priorityBumpTo } });
      await jira.addInternalComment(
        bugKey,
        `Priority raised to ${config.priorityBumpTo}: ${count} customer tickets are affected.`
      );
      record.priorityBumped = true;
      await store.saveBugRecord(bugKey, record);
    } catch (e) {
      console.warn(`Priority bump failed on ${bugKey}: ${e.message}`);
    }
  }

  return { bugKey, bugSummary: bug.summary, linkedTickets: count };
}

/** Ask the customer for missing info via a public comment. */
export async function askCustomer(ticketKey, message, as = 'user') {
  if (!message?.trim()) throw new Error('Message is empty');
  await jira.addPublicComment(ticketKey, message.trim(), as);
  return { ok: true };
}

/**
 * Accounts and SLA risk for a set of bugs, read as the app (ticket metadata only: organization
 * names and SLA time left, never customer text). bugs: [{ bugKey, tickets, open }].
 * Returns { [bugKey]: { accounts, sla } }. Failures degrade to "no data", never an error.
 */
async function businessContext(bugs, { maxSlaReads = 60 } = {}) {
  const allKeys = bugs.flatMap((b) => b.tickets.map((t) => t.key));
  let orgs = {};
  try {
    orgs = await jira.getTicketOrganizations(allKeys, 'app');
  } catch (e) {
    console.warn(`Organizations unavailable: ${e.message.slice(0, 120)}`);
  }

  // SLA clocks only matter for customers still waiting on an open bug.
  const slaKeys = config.slaAwareness
    ? bugs.filter((b) => b.open).flatMap((b) => b.tickets.filter((t) => !t.notifiedAt).map((t) => t.key)).slice(0, maxSlaReads)
    : [];
  const clocks = {};
  for (let i = 0; i < slaKeys.length; i += 10) {
    await Promise.all(
      slaKeys.slice(i, i + 10).map(async (k) => {
        const values = await jira.getSla(k, 'app');
        clocks[k] = values ? urgentSla(values) : null;
      })
    );
  }

  const out = {};
  for (const b of bugs) {
    const accounts = accountImpact(b.tickets, orgs, config.orgWeights, { waitingOnly: b.open });
    const mine = Object.fromEntries(b.tickets.filter((t) => t.key in clocks).map((t) => [t.key, clocks[t.key]]));
    const sla = config.slaAwareness ? slaRisk(mine) : null;
    out[b.bugKey] = { accounts, sla: sla && { ...sla, label: slaLabel(sla.soonest) } };
  }
  return out;
}

/** Customer impact summary for a bug. */
export async function getImpact(bugKey, { bugStatusCategory = null } = {}) {
  const record = await store.getBugRecord(bugKey);
  const tickets = record.tickets || [];
  const customers = new Set(tickets.map((t) => t.reporterAccountId || t.reporterName));
  const dates = tickets.map((t) => t.linkedAt).sort();
  let business = { accounts: null, sla: null };
  if (tickets.length) {
    const open = bugStatusCategory !== 'done';
    business = (await businessContext([{ bugKey, tickets, open }]))[bugKey];
  }
  return {
    accounts: business.accounts?.accounts || [],
    keyAccounts: business.accounts?.keyAccounts || [],
    accountsLabel: accountsLabel(business.accounts?.accounts || []),
    sla: business.sla,
    bugKey,
    ticketCount: tickets.length,
    customerCount: customers.size,
    firstReport: dates[0] || null,
    latestReport: dates[dates.length - 1] || null,
    priorityBumped: !!record.priorityBumped,
    lastNotifiedAt: record.lastNotifiedAt || null,
    fixReport: record.fixReport || null,
    tickets,
  };
}

/**
 * Everything customers said about a bug, for an engineer (or their coding agent) about to fix it.
 * The caller must be able to see the bug. Ticket text is read as the app because developers
 * often lack service desk access; only issue text is returned, never customer contact details.
 */
export async function getSupportContext(bugKey, { summarise = true, maxTickets = 15 } = {}) {
  const bug = await jira.getIssue(bugKey, 'user'); // permission check
  const record = await store.getBugRecord(bugKey);
  const linked = record.tickets.slice(-maxTickets);

  const tickets = await Promise.all(
    linked.map(async (t) => {
      try {
        const [issue, comments] = await Promise.all([jira.getIssue(t.key, 'app'), jira.getComments(t.key, 'app')]);
        return {
          key: issue.key,
          summary: issue.summary,
          created: issue.created,
          status: issue.statusName,
          description: issue.description.slice(0, 1500),
          comments: comments
            .map((c) => c.body)
            .join('\n')
            .slice(0, 1500),
        };
      } catch (e) {
        return { key: t.key, summary: t.summary, error: `Could not read ticket: ${e.message}` };
      }
    })
  );

  const readable = tickets.filter((t) => !t.error);
  let analysis = null;
  if (summarise && readable.length) {
    try {
      analysis = summariseReportsFromText(readable);
    } catch (e) {
      console.warn(`summariseCustomerReports failed: ${e.message}`);
    }
  }

  return {
    bug: { key: bug.key, summary: bug.summary, status: bug.statusName, priority: bug.priority, description: bug.description },
    ticketCount: record.tickets.length,
    customerCount: new Set(record.tickets.map((t) => t.reporterAccountId || t.reporterName)).size,
    analysis,
    // Earlier fixes that did not hold: read these before fixing again.
    previousFixes: (record.previousFixes || []).map((f) => ({
      fixedAt: f.fixedAt,
      reopenedAt: f.reopenedAt,
      whatChanged: f.fixReport?.customerSummary || null,
      technicalNote: f.fixReport?.technicalNote || null,
      prUrl: f.fixReport?.prUrl || null,
      whyReopened: (f.regressions || []).map((r) => r.reason).filter(Boolean),
    })),
    tickets,
  };
}

/** Bugs ranked by how many support tickets are linked to them. */
export async function listTopCustomerBugs({ limit = 10, includeDone = false } = {}) {
  const all = await store.listBugRecords();
  const ranked = all
    .map(({ bugKey, record }) => ({
      bugKey,
      ticketCount: record.tickets?.length || 0,
      customerCount: new Set((record.tickets || []).map((t) => t.reporterAccountId || t.reporterName)).size,
      latestReport: (record.tickets || []).map((t) => t.linkedAt).sort().pop() || null,
    }))
    .filter((b) => b.ticketCount > 0)
    .sort((a, b) => b.ticketCount - a.ticketCount || String(b.latestReport).localeCompare(String(a.latestReport)))
    .slice(0, 50);

  const out = [];
  for (const b of ranked) {
    if (out.length >= limit) break;
    try {
      const issue = await jira.getIssue(b.bugKey, 'user'); // skips bugs the user can't see
      if (!includeDone && issue.statusCategory === 'done') continue;
      out.push({ ...b, summary: issue.summary, status: issue.statusName, priority: issue.priority });
    } catch {
      // not visible to this user or deleted
    }
  }
  return { bugs: out };
}

/**
 * Tell every linked (not yet notified) customer that the bug is fixed.
 * Runs as the app, so it works from the trigger with no user present.
 */
export async function notifyAffectedCustomers(bugKey) {
  const bug = await jira.getIssue(bugKey, 'app');
  const record = await store.getBugRecord(bugKey);
  const now = new Date().toISOString();
  const results = [];

  for (const t of record.tickets) {
    if (t.notifiedAt) {
      results.push({ key: t.key, status: 'already-notified' });
      continue;
    }
    try {
      const message = fixMessageTemplate(bug, t, record.fixReport, config.templates);
      await jira.addPublicComment(t.key, message, 'app');
      await jira.transitionByName(t.key, config.notifyTransitionName, 'app');
      t.notifiedAt = now;
      logSent(t, 'fixed', now);
      await store.markTicketNotified(t.key, bugKey, now);
      results.push({ key: t.key, status: 'notified' });
    } catch (e) {
      console.error(`Notify failed for ${t.key}: ${e.message}`);
      results.push({ key: t.key, status: 'failed', error: e.message });
    }
  }

  const notified = results.filter((r) => r.status === 'notified').length;
  if (notified > 0) {
    record.lastNotifiedAt = now;
    await jira.addInternalComment(bugKey, `Bug Report Bridge notified ${notified} customer ticket(s) that this is fixed.`);
  }
  await store.saveBugRecord(bugKey, record);
  return { bugKey, notified, results };
}

/* ------------------------------------------------------------------ */
/* Teamwork Graph: related work, experts, fix progress                 */
/* ------------------------------------------------------------------ */

const settle = async (p) => {
  try {
    return { ok: true, value: await p };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
};

function twgStatus(results) {
  if (!config.useTeamworkGraph) return { used: false, note: 'Teamwork Graph is turned off (USE_TEAMWORK_GRAPH=false).' };
  const failed = results.filter((r) => !r.ok);
  if (!results.length) return { used: true, ok: true };
  if (failed.length === results.length) {
    return { used: true, ok: false, note: `Teamwork Graph unavailable: ${failed[0].error}` };
  }
  return { used: true, ok: true, ...(failed.length ? { note: `${failed.length} Teamwork Graph lookup(s) failed.` } : {}) };
}

/** The dev project an issue belongs to: itself if it's a dev project, else the one its service desk maps to. */
const devProjectOfIssue = (issue) => (isDevProject(issue.projectKey) ? issue.projectKey : devProjectFor(issue.projectKey));

/**
 * Similar work in the dev project (open or done) plus, from Teamwork Graph, each item's
 * pull requests and deployments. Shared by experts, knowledge risk and "what changed recently".
 */
async function relatedWithDevWork(issue, { cloudId, keep = config.relatedKeep } = {}) {
  const terms = searchTerms(issue);
  const candidates = (await jira.searchRelatedWork(devProjectOfIssue(issue), terms, config.relatedSearchMax, 'user')).filter(
    (c) => c.key !== issue.key
  );
  const byKey = new Map(candidates.map((c) => [c.key, c]));
  // Many backlogs hold copies of the same item; keep the first of each title so they don't crowd the list.
  const seen = new Set();
  const related = rankDuplicatesByText(issue, candidates, config.relatedMinConfidence)
    .filter((r) => {
      const t = String(r.summary).trim().toLowerCase();
      if (seen.has(t)) return false;
      seen.add(t);
      return true;
    })
    .slice(0, keep)
    .map((r) => ({ ...byKey.get(r.key), confidence: r.confidence, reason: r.reason }));

  const calls = [];
  const devWorkByKey = {};
  if (config.useTeamworkGraph && related.length) {
    const site = twg.cloudIdOf(cloudId);
    const results = await Promise.all(related.map((r) => settle(twg.getDevWork(twg.issueAri(site, r.id)))));
    results.forEach((res, i) => {
      calls.push(res);
      if (res.ok) devWorkByKey[related[i].key] = res.value;
    });
  }
  return { terms, related, devWorkByKey, calls };
}

/**
 * Who knows this area, what related work exists, and how exposed is it to one person being away?
 * Works for a support ticket or a dev bug. Runs as the user.
 */
export async function getTeamContext(issueKey, { cloudId } = {}) {
  const issue = await jira.getIssue(issueKey, 'user');
  const { terms, related, devWorkByKey, calls } = await relatedWithDevWork(issue, { cloudId });

  const experts = rankExperts(related, devWorkByKey);
  if (config.useTeamworkGraph && experts.length) {
    const teams = await Promise.all(experts.map((e) => settle(twg.getUserTeams(e.accountId))));
    teams.forEach((res, i) => {
      calls.push(res);
      experts[i].teams = res.ok ? res.value : [];
    });
  }

  // Teammates of the top expert are backup candidates if no other expert is available.
  let teammates = [];
  const topTeams = experts[0]?.teams || [];
  if (config.useTeamworkGraph && topTeams.length) {
    const members = await Promise.all(topTeams.slice(0, 2).map((t) => settle(twg.getTeamMembers(t.id))));
    members.forEach((res, i) => {
      calls.push(res);
      if (res.ok) teammates.push(...res.value.map((m) => ({ ...m, team: topTeams[i].name })));
    });
  }

  const away = await store.getAway([...experts.map((e) => e.accountId), ...teammates.map((t) => t.accountId)]);
  for (const e of experts) e.awayUntil = isAway(away[e.accountId]) ? away[e.accountId].until : null;
  const risk = knowledgeRisk(experts, away, teammates);

  return {
    issueKey: issue.key,
    searchedFor: terms,
    knowledgeRisk: risk,
    experts: experts.map(({ teams, ...e }) => ({ ...e, teams: (teams || []).map((t) => ({ name: t.name, url: t.url })) })),
    relatedWork: related.map((r) => ({
      key: r.key,
      summary: r.summary,
      issueType: r.issueType,
      status: r.status,
      statusCategory: r.statusCategory,
      assignee: r.assignee?.name || null,
      confidence: r.confidence,
      pullRequests: (devWorkByKey[r.key]?.pullRequests || []).map((p) => ({
        id: p.id,
        title: p.title,
        status: p.status,
        url: p.url,
        author: p.author?.name || null,
      })),
    })),
    teamworkGraph: twgStatus(calls),
  };
}

/** When did customers first report this? A ticket's own creation date, or the earliest linked ticket for a bug. */
async function firstReportDate(issue) {
  if (issue.projectType === 'service_desk') return issue.created;
  const record = await store.getBugRecord(issue.key);
  const dates = await Promise.all(
    record.tickets.slice(0, 10).map(async (t) => {
      if (t.created) return t.created;
      try {
        return (await jira.getIssue(t.key, 'app')).created;
      } catch {
        return t.linkedAt;
      }
    })
  );
  return dates.filter(Boolean).sort()[0] || issue.created;
}

/**
 * What changed in this area shortly before customers started reporting the problem?
 * Finished similar work and releases (Jira), merged pull requests and deployments (Teamwork Graph).
 */
export async function getRecentChanges(issueKey, { cloudId, windowDays = 14 } = {}) {
  const issue = await jira.getIssue(issueKey, 'user');
  const [anchor, { related, devWorkByKey, calls }, versions] = await Promise.all([
    firstReportDate(issue),
    relatedWithDevWork(issue, { cloudId, keep: 8 }),
    jira.getProjectVersions(devProjectOfIssue(issue), 'user').catch(() => []),
  ]);
  const suspects = rankRecentChanges(anchor, { related, devWorkByKey, versions }, windowDays);
  return {
    issueKey: issue.key,
    firstReport: anchor,
    windowDays,
    suspects,
    note: suspects.length
      ? 'Suspects are changes in related work, closest to the first report first. They are leads, not proof.'
      : `Nothing in the related area changed in the ${windowDays} days before the first report.`,
    teamworkGraph: twgStatus(calls),
  };
}

/** Mark someone away until a date (YYYY-MM-DD), or back (until = null). */
export async function setPersonAway(accountId, until, { name, setBy } = {}) {
  if (!/^[A-Za-z0-9:_-]{6,128}$/.test(String(accountId || ''))) throw new Error('Invalid account id');
  if (!until) {
    await store.setAway(accountId, null);
    return { accountId, away: false };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until))) throw new Error('Date must be YYYY-MM-DD');
  if (new Date(`${until}T23:59:59Z`) < new Date()) throw new Error('That date is in the past');
  await store.setAway(accountId, { until, name: name || null, setBy: setBy || null, setAt: new Date().toISOString() });
  return { accountId, away: true, until };
}

/**
 * Where is the fix for this bug? Accepts a dev bug key, or a support ticket key that has been
 * escalated (the linked bug is used). Pull requests, deployments and linked work come from
 * Teamwork Graph; without it only the Jira status is used.
 */
export async function getFixProgress(issueKey, { cloudId } = {}) {
  let bugKey = issueKey;
  const first = await jira.getIssue(issueKey, 'user');
  if (first.projectType === 'service_desk') {
    const link = await store.getTicketLink(issueKey);
    if (!link?.bugKey) return { issueKey, escalated: false, stage: 'Not escalated', detail: 'This ticket is not linked to a bug yet.' };
    bugKey = link.bugKey;
  }
  const bug = bugKey === issueKey ? first : await jira.getIssue(bugKey, 'user');

  let devWork = { pullRequests: [], branches: [], commits: [], deployments: [] };
  let linkedWork = [];
  const calls = [];
  if (config.useTeamworkGraph) {
    const ari = twg.issueAri(twg.cloudIdOf(cloudId), bug.id);
    const [dw, lw] = await Promise.all([settle(twg.getDevWork(ari)), settle(twg.getLinkedWork(ari))]);
    calls.push(dw, lw);
    if (dw.ok) devWork = dw.value;
    if (lw.ok) linkedWork = lw.value.filter((w) => w.key !== issueKey);
  }

  let { stage, detail } = fixStage(bug.statusCategory, devWork);
  const { fixReport } = await store.getBugRecord(bugKey);
  if (fixReport && ['Not started', 'In progress', 'In development', 'Fix in review'].includes(stage)) {
    stage = 'Fix ready';
    detail = 'A developer reported the fix is ready; customers are told when the bug is Done.';
  }
  return {
    issueKey,
    bugKey,
    escalated: true,
    bugStatus: bug.statusName,
    stage,
    detail,
    pullRequests: devWork.pullRequests.map((p) => ({
      id: p.id,
      title: p.title,
      status: p.status,
      url: p.url,
      author: p.author?.name || null,
      reviewers: p.reviewers.map((r) => `${r.name}${r.approval ? ` (${r.approval.toLowerCase()})` : ''}`),
    })),
    deployments: devWork.deployments,
    branchCount: devWork.branches.length,
    commitCount: devWork.commits.length,
    fixSummary: fixReport?.customerSummary || null,
    linkedWork: linkedWork.map((w) => ({
      key: w.key,
      summary: w.summary,
      issueType: w.issueType,
      status: w.status,
      assignee: w.assignee?.name || null,
    })),
    teamworkGraph: twgStatus(calls),
  };
}

/** Assign a dev bug to someone (e.g. a suggested expert). Runs as the user. */
export async function assignBug(bugKey, accountId) {
  if (!/^[A-Za-z0-9:_-]{6,128}$/.test(String(accountId || ''))) throw new Error('Invalid account id');
  const bug = await jira.getIssue(bugKey, 'user');
  if (!isDevProject(bug.projectKey)) throw new Error(`${bugKey} is not in a dev project (${devProjects().join(', ')})`);
  await jira.assignIssue(bugKey, accountId, 'user');
  return { bugKey, assigned: true };
}

/* ------------------------------------------------------------------ */
/* Fix reports: the developer (or their coding agent) says what changed */
/* ------------------------------------------------------------------ */

const PR_URL_RE = /^https:\/\/[^\s]{5,300}$/;

/**
 * Record that a fix is ready, with a plain-language summary for customers.
 * Nothing is sent to customers here: the summary goes into the "it's fixed" message
 * when the bug moves to Done. Runs as the user; the bug gets a visible comment so people can review it.
 */
export async function reportFixReady(bugKey, input = {}, { source = 'coding agent' } = {}) {
  const bug = await jira.getIssue(bugKey, 'user');
  if (!isDevProject(bug.projectKey)) throw new Error(`${bugKey} is not in a dev project (${devProjects().join(', ')})`);

  const check = checkCustomerSummary(input.customerSummary);
  if (!check.ok) {
    return { bugKey, saved: false, problems: check.problems, hint: 'Rewrite customerSummary for a non-technical customer and call again.' };
  }
  const prUrl = PR_URL_RE.test(String(input.prUrl || '').trim()) ? String(input.prUrl).trim() : null;
  const version = String(input.version || '').trim().slice(0, 50) || null;
  const technicalNote = String(input.technicalNote || '').trim().slice(0, 1000) || null;

  const record = await store.getBugRecord(bugKey);
  record.fixReport = { customerSummary: check.text, prUrl, version, technicalNote, source, reportedAt: new Date().toISOString() };
  await store.saveBugRecord(bugKey, record);

  const lines = [
    `Fix reported ready by ${source} via Bug Report Bridge.`,
    `Customers will be told: "${check.text}"`,
    prUrl ? `Pull request: ${prUrl}` : null,
    version ? `Version: ${version}` : null,
    technicalNote ? `Developer notes: ${technicalNote}` : null,
    'Edit or clear the customer text in the Bug Report Bridge panel before moving this bug to Done.',
  ].filter(Boolean);
  try {
    await jira.addInternalComment(bugKey, lines.join('\n'), 'user');
  } catch (e) {
    console.warn(`Fix report comment on ${bugKey} failed: ${e.message}`);
  }

  const waiting = record.tickets.filter((t) => !t.notifiedAt);
  return {
    bugKey,
    saved: true,
    customersWaiting: waiting.length,
    notifyWhen:
      bug.statusCategory === 'done'
        ? 'The bug is already Done, so the automatic message will not fire again. Ask someone to press "Notify customers now" in Jira.'
        : 'Automatically, when the bug moves to Done.',
    messagePreview: waiting.length ? fixMessageTemplate(bug, waiting[0], record.fixReport, config.templates) : null,
  };
}

/** Edit or clear the customer-facing fix summary from the panel. */
export async function saveFixSummary(bugKey, customerSummary) {
  const text = String(customerSummary || '').trim();
  if (!text) {
    await jira.getIssue(bugKey, 'user'); // permission check
    const record = await store.getBugRecord(bugKey);
    delete record.fixReport;
    await store.saveBugRecord(bugKey, record);
    return { bugKey, cleared: true };
  }
  const record = await store.getBugRecord(bugKey);
  const result = await reportFixReady(bugKey, { ...(record.fixReport || {}), customerSummary: text }, { source: 'a team member' });
  if (!result.saved) throw new Error(result.problems.join(' '));
  return result;
}

/* ------------------------------------------------------------------ */
/* Regression watch: did the fix hold?                                 */
/* ------------------------------------------------------------------ */

/** Called when a bug moves to Done: start (or restart) the watch. */
export async function markFixed(bugKey) {
  const record = await store.getBugRecord(bugKey);
  record.fixedAt = new Date().toISOString();
  record.regressions = [];
  await store.saveBugRecord(bugKey, record);
}

/** Recently fixed bugs that look like this ticket: [{key, summary, confidence, reason, fixedAt}]. */
export async function findRecentlyFixedMatches(ticket, as = 'app') {
  const fixed = await jira.searchRecentlyFixedBugs(
    devProjectFor(ticket.projectKey),
    config.bugIssueType,
    config.regressionWindowDays,
    config.maxDuplicateCandidates,
    as
  );
  if (!fixed.length) return [];
  const byKey = Object.fromEntries(fixed.map((b) => [b.key, b]));
  return rankDuplicatesByText(ticket, fixed)
    .filter((d) => d.confidence >= config.regressionThreshold)
    .slice(0, 3)
    .map((d) => ({ ...d, fixedAt: byKey[d.key].resolvedAt }));
}

const daysAgo = (iso) => {
  if (!iso) return 'recently';
  const n = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
  return n === 0 ? 'today' : n === 1 ? '1 day ago' : `${n} days ago`;
};

/**
 * Trigger: a new support ticket was created. If it matches a bug fixed in the watch window,
 * flag it on the bug and leave an agent-only note on the ticket. Nothing is reopened automatically.
 */
export async function checkNewTicket(ticketKey) {
  if (!config.regressionWatch) return { flagged: false };
  const ticket = await jira.getIssue(ticketKey, 'app');
  if (ticket.projectType !== 'service_desk') return { flagged: false };
  if (await store.getTicketLink(ticketKey)) return { flagged: false };
  const [top] = await findRecentlyFixedMatches(ticket, 'app');
  if (!top) return { flagged: false };

  const { added } = await store.addRegressionSignal(top.key, {
    ticketKey,
    summary: ticket.summary,
    reporterName: ticket.reporterName,
    reporterAccountId: ticket.reporterAccountId,
    source: 'new-ticket',
    confidence: top.confidence,
    reason: `New ticket ${ticketKey} matches it (${Math.round(top.confidence * 100)}%). ${top.reason}`.trim(),
  });
  if (!added) return { flagged: false };

  const pct = Math.round(top.confidence * 100);
  await Promise.all([
    jira
      .addAgentNote(
        ticketKey,
        `Bug Report Bridge: this looks like ${top.key} ("${top.summary}"), which was fixed ${daysAgo(top.fixedAt)} (${pct}% match). ` +
          `The fix may not have held. Open the Bug Report Bridge panel to link this ticket and reopen the bug.`
      )
      .catch((e) => console.warn(`Agent note on ${ticketKey} failed: ${e.message}`)),
    jira
      .addInternalComment(
        top.key,
        `Possible regression: new support ticket ${ticketKey} ("${ticket.summary}") matches this fixed bug (${pct}%). ` +
          `Check the Bug Report Bridge panel.`
      )
      .catch((e) => console.warn(`Regression comment on ${top.key} failed: ${e.message}`)),
  ]);
  return { flagged: true, bugKey: top.key, confidence: top.confidence };
}

/**
 * Trigger: someone commented on a support ticket. If it is the customer replying after we told them
 * the bug was fixed, and the reply says it is still broken, flag it on the bug.
 */
export async function checkCustomerReply(ticketKey, commentId) {
  if (!config.regressionWatch) return { flagged: false };
  const link = await store.getTicketLink(ticketKey);
  if (!link?.bugKey || !link.notifiedAt) return { flagged: false };
  const [ticket, comment] = await Promise.all([jira.getIssue(ticketKey, 'app'), jira.getComment(ticketKey, commentId, 'app')]);
  if (!comment.public || !comment.authorAccountId || comment.authorAccountId !== ticket.reporterAccountId) return { flagged: false };
  if (new Date(comment.created) < new Date(link.notifiedAt)) return { flagged: false };

  const verdict = classifyCustomerReply(comment.body);
  if (!verdict.stillBroken) return { flagged: false, verdict };

  const { added } = await store.addRegressionSignal(link.bugKey, {
    ticketKey,
    summary: ticket.summary,
    reporterName: ticket.reporterName,
    reporterAccountId: ticket.reporterAccountId,
    source: 'customer-reply',
    confidence: verdict.confidence,
    reason: verdict.reason,
    excerpt: comment.body.slice(0, 280),
  });
  if (added) {
    await jira
      .addInternalComment(
        link.bugKey,
        `Possible regression: the customer on ${ticketKey} replied after the fix notice: "${comment.body.slice(0, 200)}". ` +
          `Check the Bug Report Bridge panel.`
      )
      .catch((e) => console.warn(`Regression comment on ${link.bugKey} failed: ${e.message}`));
  }
  return { flagged: added, bugKey: link.bugKey, verdict };
}

/** Did the fix hold? Accepts a bug key or an escalated ticket key. */
export async function getRegressionWatch(issueKey) {
  let bugKey = issueKey;
  const first = await jira.getIssue(issueKey, 'user');
  if (first.projectType === 'service_desk') {
    const link = await store.getTicketLink(issueKey);
    if (!link?.bugKey) return { issueKey, bugKey: null, state: 'not-escalated', message: 'This ticket is not linked to a bug.' };
    bugKey = link.bugKey;
  }
  const bug = bugKey === issueKey ? first : await jira.getIssue(bugKey, 'user');
  const record = await store.getBugRecord(bugKey);
  const watch = regressionWatch({
    statusCategory: bug.statusCategory,
    fixedAt: record.fixedAt || bug.resolvedAt,
    signals: record.regressions || [],
    windowDays: config.regressionWindowDays,
  });
  return {
    issueKey,
    bugKey,
    bugStatus: bug.statusName,
    windowDays: config.regressionWindowDays,
    ...watch,
    signals: watch.active.map((r) => ({
      ticketKey: r.ticketKey,
      summary: r.summary,
      reporterName: r.reporterName,
      source: r.source,
      confidence: r.confidence,
      reason: r.reason,
      excerpt: r.excerpt || null,
      detectedAt: r.detectedAt,
    })),
    active: undefined,
    previousFixes: (record.previousFixes || []).map((f) => ({
      fixedAt: f.fixedAt,
      reopenedAt: f.reopenedAt,
      whatChanged: f.fixReport?.customerSummary || null,
      reports: (f.regressions || []).length,
    })),
  };
}

/** Bugs whose fix may not have held, across the project (for "which fixes didn't hold?"). */
export async function listRegressions() {
  const all = await store.listBugRecords();
  const out = [];
  for (const { bugKey, record } of all) {
    const active = (record.regressions || []).filter((r) => !r.dismissed);
    if (!active.length) continue;
    try {
      const bug = await jira.getIssue(bugKey, 'user');
      out.push({
        bugKey,
        summary: bug.summary,
        status: bug.statusName,
        fixedAt: record.fixedAt || bug.resolvedAt,
        reports: active.length,
        tickets: active.map((r) => r.ticketKey),
      });
    } catch {
      // not visible to this user
    }
  }
  return { regressions: out.sort((a, b) => b.reports - a.reports) };
}

/**
 * The fix didn't hold: reopen the bug, link any new matching tickets, tell those customers we're on it,
 * and archive the old fix summary so the next "it's fixed" message isn't stale. Runs as the user.
 * extraTicketKey: a support ticket to link even if it wasn't flagged automatically.
 */
export async function reopenAsRegression(bugKey, { extraTicketKey = null, reopenedBy = null } = {}) {
  const bug = await jira.getIssue(bugKey, 'user');
  if (!isDevProject(bug.projectKey)) throw new Error(`${bugKey} is not in a dev project (${devProjects().join(', ')})`);

  let record = await store.getBugRecord(bugKey);
  const signals = (record.regressions || []).filter((r) => !r.dismissed);
  if (extraTicketKey && !signals.some((r) => r.ticketKey === extraTicketKey)) {
    const t = await jira.getIssue(extraTicketKey, 'user');
    signals.push({ ticketKey: t.key, summary: t.summary, reporterName: t.reporterName, source: 'new-ticket', reason: 'Linked by a support agent.' });
  }
  if (!signals.length) throw new Error(`No regression reports on ${bugKey}. Link a support ticket first.`);

  let newStatus = null;
  if (bug.statusCategory === 'done') {
    newStatus = await jira.reopenIssue(bugKey, 'user');
    if (!newStatus) throw new Error(`Could not find a transition that reopens ${bugKey}. Reopen it by hand, then try again.`);
  }

  // Link new tickets (adds them to the bug record and may raise priority).
  const linked = [];
  for (const s of signals.filter((r) => r.source === 'new-ticket')) {
    if (record.tickets.some((t) => t.key === s.ticketKey)) continue;
    try {
      await linkTicketToBug(s.ticketKey, bugKey, 'user');
      linked.push(s.ticketKey);
    } catch (e) {
      console.warn(`Linking ${s.ticketKey} to ${bugKey} failed: ${e.message}`);
    }
  }

  // Re-read after linking, then make everyone who reported it again wait for the next fix.
  record = await store.getBugRecord(bugKey);
  const now = new Date().toISOString();
  const again = new Set(signals.map((r) => r.ticketKey));
  for (const t of record.tickets) {
    if (!again.has(t.key)) continue;
    t.reportedAgainAt = now;
    delete t.lastUpdate; // they hear "started" / "fix ready" again for the new fix
    if (t.notifiedAt) {
      t.previouslyNotifiedAt = t.notifiedAt;
      delete t.notifiedAt;
      await store.clearTicketNotified(t.key);
    }
  }
  record.previousFixes = record.previousFixes || [];
  record.previousFixes.push({
    fixedAt: record.fixedAt || bug.resolvedAt || null,
    fixReport: record.fixReport || null,
    regressions: signals,
    reopenedAt: now,
    reopenedBy,
  });
  delete record.fixReport;
  record.fixedAt = null;
  record.regressions = [];
  await store.saveBugRecord(bugKey, record);

  // Tell the customers who reported it again that we're on it.
  const told = [];
  for (const t of record.tickets.filter((x) => again.has(x.key))) {
    try {
      await jira.addPublicComment(t.key, regressionAckMessage(t, config.templates), 'user');
      logSent(t, 'reopened', new Date().toISOString());
      told.push(t.key);
    } catch (e) {
      console.warn(`Regression reply on ${t.key} failed: ${e.message}`);
    }
  }
  if (told.length) await store.saveBugRecord(bugKey, record);

  const prev = record.previousFixes[record.previousFixes.length - 1];
  await jira
    .addInternalComment(
      bugKey,
      [
        `Reopened as a regression via Bug Report Bridge: ${signals.length} report(s) after the fix (${[...again].join(', ')}).`,
        prev.fixReport?.customerSummary ? `The previous fix said: "${prev.fixReport.customerSummary}"` : null,
        prev.fixReport?.prUrl ? `Previous pull request: ${prev.fixReport.prUrl}` : null,
        'Those customers will be told automatically when this bug is Done again.',
      ]
        .filter(Boolean)
        .join('\n'),
      'user'
    )
    .catch((e) => console.warn(`Reopen comment on ${bugKey} failed: ${e.message}`));

  return { bugKey, reopened: !!newStatus, status: newStatus || bug.statusName, linked, customersTold: told };
}

/** A flagged ticket turned out to be unrelated: stop counting it. */
export async function dismissRegression(bugKey, ticketKey) {
  await jira.getIssue(bugKey, 'user'); // permission check
  const record = await store.getBugRecord(bugKey);
  const hit = (record.regressions || []).filter((r) => r.ticketKey === ticketKey);
  if (!hit.length) throw new Error(`${ticketKey} is not flagged on ${bugKey}`);
  hit.forEach((r) => (r.dismissed = true));
  await store.saveBugRecord(bugKey, record);
  return { bugKey, ticketKey, dismissed: true };
}

/* ------------------------------------------------------------------ */
/* Progress updates: waiting customers hear about milestones           */
/* ------------------------------------------------------------------ */

/**
 * Post a short public update on every waiting ticket when the bug reaches a new milestone
 * ("a developer has started", "a fix is being checked"). Each milestone is sent once per ticket.
 * Runs as the app (called from the trigger and after report-fix-ready).
 */
export async function sendProgressUpdates(bugKey, bugIn = null) {
  if (!config.progressUpdates) return { bugKey, milestone: null, sent: 0, disabled: true };
  const bug = bugIn || (await jira.getIssue(bugKey, 'app'));
  const record = await store.getBugRecord(bugKey);
  const milestone = progressMilestone({ statusName: bug.statusName, statusCategory: bug.statusCategory, hasFixReport: !!record.fixReport });
  if (!milestone) return { bugKey, milestone: null, sent: 0 };

  const now = new Date().toISOString();
  let sent = 0;
  for (const t of record.tickets) {
    if (!shouldSendUpdate(t, milestone)) continue;
    try {
      await jira.addPublicComment(t.key, progressMessage(milestone, t, config.templates), 'app');
      t.lastUpdate = milestone;
      t.lastUpdateAt = now;
      logSent(t, milestone, now);
      sent += 1;
    } catch (e) {
      console.warn(`Progress update on ${t.key} failed: ${e.message}`);
    }
  }
  if (sent) {
    // Re-read so a link made in the meantime isn't lost, then copy our changes over.
    const fresh = await store.getBugRecord(bugKey);
    const byKey = Object.fromEntries(record.tickets.map((t) => [t.key, t]));
    for (const t of fresh.tickets) {
      if (byKey[t.key]?.lastUpdateAt === now) {
        t.lastUpdate = milestone;
        t.lastUpdateAt = now;
        t.sent = byKey[t.key].sent;
      }
    }
    await store.saveBugRecord(bugKey, fresh);
  }
  return { bugKey, milestone, sent };
}

/* ------------------------------------------------------------------ */
/* Customer-pain dashboard                                             */
/* ------------------------------------------------------------------ */

/**
 * Every bug that came from support, with how much it's hurting customers now.
 * Bugs the user can't see are left out (the Jira search runs as the user).
 */
export async function getDashboard({ now = new Date(), projectKey = null } = {}) {
  const scope = projectKey && isDevProject(projectKey) ? [projectKey] : devProjects();
  const all = (await store.listBugRecords()).filter(
    ({ bugKey, record }) => scope.includes(projectOf(bugKey)) && (record.tickets?.length || record.regressions?.length)
  );
  const issues = await jira.searchByKeys(all.map((b) => b.bugKey), 'user');
  const byKey = Object.fromEntries(issues.map((i) => [i.key, i]));

  const visible = all.filter(({ bugKey }) => byKey[bugKey]);
  const business = await businessContext(
    visible.map(({ bugKey, record }) => ({ bugKey, tickets: record.tickets || [], open: byKey[bugKey].statusCategory !== 'done' }))
  );

  const rows = [];
  for (const { bugKey, record } of visible) {
    const bug = byKey[bugKey];
    const { accounts, sla } = business[bugKey];
    const tickets = record.tickets || [];
    const waiting = tickets.filter((t) => !t.notifiedAt);
    const customers = new Set(tickets.map((t) => t.reporterAccountId || t.reporterName));
    const waitingCustomers = new Set(waiting.map((t) => t.reporterAccountId || t.reporterName));
    const oldestWait = waiting.map((t) => t.reportedAgainAt || t.created || t.linkedAt).filter(Boolean).sort()[0] || null;
    const regressions = (record.regressions || []).filter((r) => !r.dismissed);
    const open = bug.statusCategory !== 'done';
    const waitingDays = daysSince(oldestWait, now);
    rows.push({
      bugKey,
      summary: bug.summary,
      status: bug.statusName,
      statusCategory: bug.statusCategory,
      priority: bug.priority,
      assignee: bug.assignee?.name || null,
      assigneeAccountId: bug.assignee?.accountId || null,
      ticketCount: tickets.length,
      customerCount: customers.size,
      customersWaiting: open ? waitingCustomers.size : 0,
      waitingDays: open ? waitingDays : 0,
      lastUpdate: waiting.map((t) => t.lastUpdate).filter(Boolean).sort().pop() || null,
      fixSummaryReady: !!record.fixReport,
      regressions: regressions.length,
      fixedAt: open ? null : record.fixedAt || bug.resolvedAt,
      reopenedBefore: (record.previousFixes || []).length,
      accounts: accountsLabel(accounts.accounts),
      keyAccounts: accounts.keyAccounts,
      sla: open ? sla : null,
      pain: open
        ? painScore({
            customersWaiting: accounts.weightedWaiting,
            waitingDays,
            priority: bug.priority,
            regressed: (record.previousFixes || []).length > 0,
            slaFactor: slaFactor(sla),
          })
        : 0,
    });
  }

  const openBugs = rows.filter((r) => r.statusCategory !== 'done').sort((a, b) => b.pain - a.pain || b.waitingDays - a.waitingDays);
  const regressed = rows.filter((r) => r.regressions > 0).sort((a, b) => b.regressions - a.regressions);
  const watching = rows
    .filter((r) => r.statusCategory === 'done' && r.fixedAt && !r.regressions && daysSince(r.fixedAt, now) < config.regressionWindowDays)
    .sort((a, b) => String(b.fixedAt).localeCompare(String(a.fixedAt)));
  const unassigned = openBugs.filter((r) => !r.assignee && r.customersWaiting > 0);

  return {
    devProjectKey: scope.join(', '),
    notADevProject: !!projectKey && !isDevProject(projectKey),
    totals: {
      openBugs: openBugs.length,
      customersWaiting: openBugs.reduce((n, r) => n + r.customersWaiting, 0),
      longestWaitDays: openBugs.reduce((n, r) => Math.max(n, r.waitingDays), 0),
      unassigned: unassigned.length,
      regressions: regressed.length,
      watching: watching.length,
      keyAccountsWaiting: new Set(openBugs.filter((r) => r.customersWaiting).flatMap((r) => r.keyAccounts)).size,
      slaBreached: openBugs.reduce((n, r) => n + (r.sla?.breached || 0), 0),
      slaAtRisk: openBugs.reduce((n, r) => n + (r.sla?.atRisk || 0), 0),
    },
    value: valueStats(
      visible.map(({ bugKey, record }) => ({ bugKey, record, statusCategory: byKey[bugKey].statusCategory })),
      { now, windowDays: config.regressionWindowDays }
    ),
    fixNext: openBugs.slice(0, 25),
    regressed,
    watching: watching.slice(0, 10),
  };
}

/* ------------------------------------------------------------------ */
/* Customer portal                                                     */
/* ------------------------------------------------------------------ */

/**
 * Fix status for the customer viewing their request in the help center. Read as the app,
 * because portal customers can't read the dev bug. Returns customer-safe fields only.
 */
export async function getPortalStatus(ticketKey) {
  if (!config.portalStatus) return { enabled: false };
  const link = await store.getTicketLink(ticketKey);
  if (!link?.bugKey) return { enabled: true, escalated: false };
  const record = await store.getBugRecord(link.bugKey);
  const ticket = (record.tickets || []).find((t) => t.key === ticketKey);
  if (!ticket) return { enabled: true, escalated: false };
  let bugStatusCategory = null;
  try {
    bugStatusCategory = (await jira.getIssue(link.bugKey, 'app')).statusCategory;
  } catch (e) {
    console.warn(`Portal status: could not read ${link.bugKey}: ${e.message}`);
  }
  const reporters = new Set((record.tickets || []).map((t) => t.reporterAccountId || t.reporterName));
  return {
    enabled: true,
    escalated: true,
    ...portalStatus({
      ticket,
      bugStatusCategory,
      fixSummary: record.fixReport?.customerSummary || null,
      othersAffected: Math.max(0, reporters.size - 1),
    }),
  };
}
