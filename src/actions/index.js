// Rovo actions. Inputs come from the agent and may be wrong, so validate them,
// and run Jira calls as the user so their permissions apply.

import * as bridge from '../core/bridge';
import { getIssue } from '../lib/jira';
import { loadSettings } from '../lib/settings';

const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;

function cleanKey(value, name) {
  const key = String(value || '').trim().toUpperCase();
  if (!KEY_RE.test(key)) throw new Error(`"${value}" is not a valid issue key for ${name}`);
  return key;
}

/**
 * Read an issue key input, falling back to the issue the user is viewing.
 * Docs show context both nested in the payload and as a second argument, so check both.
 */
function keyFrom(payload, ctx, field) {
  const raw = payload?.[field] || payload?.context?.jira?.issueKey || ctx?.jira?.issueKey;
  return cleanKey(raw, field);
}

async function run(fn) {
  try {
    await loadSettings();
    return await fn();
  } catch (e) {
    console.error(e);
    return { error: e.message || String(e) };
  }
}

export const actionDraftBug = (payload, ctx) =>
  run(async () => {
    const { ticket, comments, draft } = await bridge.analyseTicket(keyFrom(payload, ctx, 'ticketKey'), 'user', {
      duplicates: false,
    });
    // The draft is rule-based (no paid AI). The raw text lets the Rovo agent
    // rewrite it properly in chat before escalating.
    return {
      ticketKey: ticket.key,
      draft,
      ticketText: {
        summary: ticket.summary,
        description: ticket.description.slice(0, 3000),
        comments: comments.map((c) => c.body).join('\n---\n').slice(0, 3000),
      },
    };
  });

export const actionFindDuplicates = (payload, ctx) =>
  run(async () => {
    const { ticket, duplicates } = await bridge.analyseTicket(keyFrom(payload, ctx, 'ticketKey'), 'user', {
      draft: false,
    });
    return { ticketKey: ticket.key, duplicates };
  });

export const actionEscalate = (payload, ctx) =>
  run(async () => {
    const ticketKey = keyFrom(payload, ctx, 'ticketKey');
    if (payload?.existingBugKey) {
      return bridge.linkTicketToBug(ticketKey, cleanKey(payload.existingBugKey, 'existingBugKey'), 'user');
    }
    const { draft } = await bridge.analyseTicket(ticketKey, 'user', { duplicates: false });
    // Let the agent's own (better-written) version override the rule-based draft.
    const title = String(payload?.title || '').trim();
    if (title) draft.title = title.slice(0, 250);
    const steps = String(payload?.stepsToReproduce || '')
      .split('\n')
      .map((s) => s.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim())
      .filter(Boolean);
    if (steps.length) draft.stepsToReproduce = steps.slice(0, 15);
    const assignee = String(payload?.assigneeAccountId || '').trim();
    if (/^[A-Za-z0-9:_-]{6,128}$/.test(assignee)) draft.assigneeAccountId = assignee;
    if (['Critical', 'High', 'Medium', 'Low'].includes(payload?.severity)) {
      draft.severity = payload.severity;
      draft.severityReason = 'Set by the Rovo agent after reviewing the ticket.';
    }
    return bridge.createBugFromDraft(ticketKey, draft, 'user');
  });

// Impact data lives in app storage, so first check the user can actually see the bug.
export const actionGetImpact = (payload, ctx) =>
  run(async () => {
    const bugKey = keyFrom(payload, ctx, 'bugKey');
    await getIssue(bugKey, 'user');
    return bridge.getImpact(bugKey);
  });

// Agents (especially external MCP clients) may send booleans/numbers as strings.
const toBool = (v, dflt) => (v === undefined || v === null || v === '' ? dflt : v === true || v === 'true');
const toInt = (v, dflt, min, max) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};

export const actionGetSupportContext = (payload, ctx) =>
  run(() =>
    bridge.getSupportContext(keyFrom(payload, ctx, 'bugKey'), {
      summarise: toBool(payload?.includeAiSummary, true),
    })
  );

export const actionListTopBugs = (payload) =>
  run(() =>
    bridge.listTopCustomerBugs({
      limit: toInt(payload?.limit, 10, 1, 25),
      includeDone: toBool(payload?.includeDone, false),
    })
  );

// Notifying runs as the app; require that the user can see the bug first.
export const actionNotify = (payload, ctx) =>
  run(async () => {
    const bugKey = keyFrom(payload, ctx, 'bugKey');
    await getIssue(bugKey, 'user');
    return bridge.notifyAffectedCustomers(bugKey);
  });

// Teamwork Graph actions (read-only, run as the user).
const cloudIdFrom = (payload, ctx) => ctx?.cloudId || payload?.context?.cloudId;

export const actionFindExperts = (payload, ctx) =>
  run(() => bridge.getTeamContext(keyFrom(payload, ctx, 'issueKey'), { cloudId: cloudIdFrom(payload, ctx) }));

export const actionGetFixProgress = (payload, ctx) =>
  run(() => bridge.getFixProgress(keyFrom(payload, ctx, 'issueKey'), { cloudId: cloudIdFrom(payload, ctx) }));

// A developer's coding agent reports the fix and writes the customer-facing summary.
// Customers are not contacted here; the summary is used when the bug moves to Done.
export const actionReportFixReady = (payload, ctx) =>
  run(() =>
    bridge.reportFixReady(keyFrom(payload, ctx, 'bugKey'), {
      customerSummary: payload?.customerSummary,
      prUrl: payload?.prUrl,
      version: payload?.version,
      technicalNote: payload?.technicalNote,
    })
  );

export const actionFindRecentChanges = (payload, ctx) =>
  run(() => bridge.getRecentChanges(keyFrom(payload, ctx, 'issueKey'), { cloudId: cloudIdFrom(payload, ctx) }));

// Availability is team knowledge the graph doesn't have; anyone can record it.
export const actionSetPersonAway = (payload, ctx) =>
  run(() =>
    bridge.setPersonAway(String(payload?.accountId || '').trim(), String(payload?.until || '').trim() || null, {
      name: payload?.name,
      setBy: ctx?.principal?.accountId || payload?.context?.principal?.accountId,
    })
  );

// Regression watch. With a key: did this fix hold? Without: every fix that may not have held.
export const actionCheckRegressions = (payload, ctx) =>
  run(() => {
    const raw = payload?.issueKey || payload?.context?.jira?.issueKey || ctx?.jira?.issueKey;
    return raw ? bridge.getRegressionWatch(cleanKey(raw, 'issueKey')) : bridge.listRegressions();
  });

// Reopens the bug and replies to customers, so the agent must confirm first.
export const actionReopenRegression = (payload, ctx) =>
  run(() =>
    bridge.reopenAsRegression(keyFrom(payload, ctx, 'bugKey'), {
      extraTicketKey: payload?.ticketKey ? cleanKey(payload.ticketKey, 'ticketKey') : null,
      reopenedBy: ctx?.principal?.accountId || payload?.context?.principal?.accountId || null,
    })
  );

// Customer-pain dashboard data: what to fix next, regressions, fixes under watch.
export const actionGetCustomerPain = () => run(() => bridge.getDashboard());
