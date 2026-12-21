// Thin wrappers around the Jira and Jira Service Management REST APIs.
// `as` is 'user' (respect the viewer's permissions) or 'app' (triggers, background work).

import api, { route } from '@forge/api';
import { adfToText, adfParagraph } from './adf';

function client(as) {
  return as === 'user' ? api.asUser() : api.asApp();
}

async function call(as, path, options = {}) {
  const res = await client(as).requestJira(path, {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (res.status === 204) return null;
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`Jira API ${res.status}: ${body.slice(0, 500)}`);
  }
  return body ? JSON.parse(body) : null;
}

const ISSUE_FIELDS = 'summary,description,reporter,created,status,project,issuetype,priority,labels,fixVersions,resolutiondate';

/** Fetch an issue and normalise the fields we care about. */
export async function getIssue(key, as = 'app') {
  const issue = await call(as, route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}`);
  const f = issue.fields;
  return {
    key: issue.key,
    id: issue.id,
    summary: f.summary,
    description: adfToText(f.description).trim(),
    reporterName: f.reporter?.displayName,
    reporterAccountId: f.reporter?.accountId,
    created: f.created,
    statusName: f.status?.name,
    statusCategory: f.status?.statusCategory?.key, // 'new' | 'indeterminate' | 'done'
    projectKey: f.project?.key,
    projectType: f.project?.projectTypeKey, // 'service_desk' | 'software' | 'business'
    issueType: f.issuetype?.name,
    priority: f.priority?.name,
    labels: f.labels || [],
    fixVersions: (f.fixVersions || []).map((v) => v.name),
    resolvedAt: f.resolutiondate || null,
  };
}

/** Comments as plain text, oldest first. Includes internal comments (for drafting only). */
export async function getComments(key, as = 'app') {
  const data = await call(as, route`/rest/api/3/issue/${key}/comment?maxResults=50&orderBy=created`);
  return (data?.comments || []).map((c) => ({
    author: c.author?.displayName,
    created: c.created,
    body: adfToText(c.body).trim(),
  }));
}

/** Open bugs in the dev project, newest first. */
export async function searchOpenBugs(projectKey, issueType, max, as = 'app') {
  const jql = `project = "${projectKey}" AND issuetype = "${issueType}" AND statusCategory != Done ORDER BY created DESC`;
  const data = await call(as, route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({ jql, maxResults: max, fields: ['summary', 'description', 'status', 'created'] }),
  });
  return (data?.issues || []).map((i) => ({
    key: i.key,
    summary: i.fields.summary,
    description: adfToText(i.fields.description).trim().slice(0, 800),
    status: i.fields.status?.name,
  }));
}

/** Status, priority and assignee for many issues at once (dashboard). Missing or hidden keys are skipped. */
export async function searchByKeys(keys, as = 'user') {
  const safe = keys.filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k));
  const out = [];
  for (let i = 0; i < safe.length; i += 100) {
    const batch = safe.slice(i, i + 100);
    const data = await call(as, route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: JSON.stringify({
        jql: `key in (${batch.join(',')})`,
        maxResults: 100,
        fields: ['summary', 'status', 'priority', 'assignee', 'resolutiondate', 'created'],
      }),
    });
    for (const i2 of data?.issues || []) {
      out.push({
        key: i2.key,
        summary: i2.fields.summary,
        statusName: i2.fields.status?.name,
        statusCategory: i2.fields.status?.statusCategory?.key,
        priority: i2.fields.priority?.name,
        assignee: i2.fields.assignee ? { name: i2.fields.assignee.displayName, accountId: i2.fields.assignee.accountId } : null,
        resolvedAt: i2.fields.resolutiondate || null,
        created: i2.fields.created,
      });
    }
  }
  return out;
}

/** Bugs in the dev project resolved in the last `days` days (regression watch). */
export async function searchRecentlyFixedBugs(projectKey, issueType, days, max, as = 'app') {
  const d = Math.max(1, Math.min(365, parseInt(days, 10) || 30));
  const jql = `project = "${projectKey}" AND issuetype = "${issueType}" AND statusCategory = Done AND resolved >= -${d}d ORDER BY resolved DESC`;
  const data = await call(as, route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({ jql, maxResults: max, fields: ['summary', 'description', 'status', 'resolutiondate'] }),
  });
  return (data?.issues || []).map((i) => ({
    key: i.key,
    summary: i.fields.summary,
    description: adfToText(i.fields.description).trim().slice(0, 800),
    status: i.fields.status?.name,
    resolvedAt: i.fields.resolutiondate || null,
  }));
}

/** One comment: { id, authorAccountId, body, created, public }. */
export async function getComment(key, id, as = 'app') {
  const c = await call(as, route`/rest/api/3/issue/${key}/comment/${id}`);
  return {
    id: c.id,
    authorAccountId: c.author?.accountId,
    body: adfToText(c.body).trim(),
    created: c.created,
    public: c.jsdPublic !== false,
  };
}

/**
 * Any work item in the dev project whose title mentions one of the terms (open or done),
 * recently updated first. Used to find related work and the people who did it.
 */
export async function searchRelatedWork(projectKey, terms, max, as = 'user') {
  const safe = terms.map((t) => String(t).replace(/[^a-zA-Z0-9]/g, '')).filter((t) => t.length > 2);
  if (!safe.length) return [];
  const text = safe.map((t) => `summary ~ "${t}"`).join(' OR ');
  const jql = `project = "${projectKey}" AND (${text}) ORDER BY updated DESC`;
  const data = await call(as, route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({
      jql,
      maxResults: max,
      fields: ['summary', 'description', 'status', 'assignee', 'issuetype', 'resolutiondate', 'fixVersions'],
    }),
  });
  return (data?.issues || []).map((i) => ({
    id: i.id,
    key: i.key,
    summary: i.fields.summary,
    description: adfToText(i.fields.description).trim().slice(0, 800),
    status: i.fields.status?.name,
    statusCategory: i.fields.status?.statusCategory?.key,
    issueType: i.fields.issuetype?.name,
    assignee: i.fields.assignee
      ? { name: i.fields.assignee.displayName, accountId: i.fields.assignee.accountId }
      : null,
    resolvedAt: i.fields.resolutiondate || null,
    fixVersions: (i.fields.fixVersions || []).map((v) => v.name),
  }));
}

/** Versions (releases) of a project: [{ name, released, releaseDate }]. */
export async function getProjectVersions(projectKey, as = 'user') {
  const data = await call(as, route`/rest/api/3/project/${projectKey}/versions`);
  return (data || []).map((v) => ({ name: v.name, released: !!v.released, releaseDate: v.releaseDate || null }));
}

export async function assignIssue(key, accountId, as = 'user') {
  return call(as, route`/rest/api/3/issue/${key}/assignee`, { method: 'PUT', body: JSON.stringify({ accountId }) });
}

export async function createIssue(fields, as = 'user') {
  return call(as, route`/rest/api/3/issue`, { method: 'POST', body: JSON.stringify({ fields }) });
}

export async function updateIssue(key, fields, as = 'app') {
  return call(as, route`/rest/api/3/issue/${key}`, { method: 'PUT', body: JSON.stringify({ fields }) });
}

/** Create a "Relates" link between the support ticket and the bug. Best effort. */
export async function linkIssues(ticketKey, bugKey, as = 'user') {
  try {
    await call(as, route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: JSON.stringify({
        type: { name: 'Relates' },
        inwardIssue: { key: ticketKey },
        outwardIssue: { key: bugKey },
      }),
    });
  } catch (e) {
    console.warn(`Could not create issue link ${ticketKey} -> ${bugKey}: ${e.message}`);
  }
}

/** Internal (Jira) comment, e.g. on the dev bug. */
export async function addInternalComment(key, textBody, as = 'app') {
  return call(as, route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST',
    body: JSON.stringify({ body: adfParagraph(textBody) }),
  });
}

/** Customer-visible comment on a JSM request. */
export async function addPublicComment(requestKey, textBody, as = 'app') {
  return call(as, route`/rest/servicedeskapi/request/${requestKey}/comment`, {
    method: 'POST',
    body: JSON.stringify({ body: textBody, public: true }),
  });
}

/** Agent-only note on a JSM request (never shown to the customer). */
export async function addAgentNote(requestKey, textBody, as = 'app') {
  return call(as, route`/rest/servicedeskapi/request/${requestKey}/comment`, {
    method: 'POST',
    body: JSON.stringify({ body: textBody, public: false }),
  });
}

/**
 * Move an issue out of Done: prefer a transition named "Reopen", then any transition to a
 * To Do status, then any to In Progress. Returns the new status name, or null.
 */
export async function reopenIssue(key, as = 'user') {
  const data = await call(as, route`/rest/api/3/issue/${key}/transitions`);
  const options = (data?.transitions || []).filter((t) => t.to?.statusCategory?.key !== 'done');
  const pick =
    options.find((t) => /reopen/i.test(t.name)) ||
    options.find((t) => t.to?.statusCategory?.key === 'new') ||
    options.find((t) => t.to?.statusCategory?.key === 'indeterminate');
  if (!pick) return null;
  await call(as, route`/rest/api/3/issue/${key}/transitions`, {
    method: 'POST',
    body: JSON.stringify({ transition: { id: pick.id } }),
  });
  return pick.to?.name || pick.name;
}

/** Run the first transition whose name contains `nameContains`. Best effort. */
export async function transitionByName(key, nameContains, as = 'app') {
  if (!nameContains) return false;
  try {
    const data = await call(as, route`/rest/api/3/issue/${key}/transitions`);
    const t = (data?.transitions || []).find((tr) =>
      tr.name.toLowerCase().includes(nameContains.toLowerCase())
    );
    if (!t) return false;
    await call(as, route`/rest/api/3/issue/${key}/transitions`, {
      method: 'POST',
      body: JSON.stringify({ transition: { id: t.id } }),
    });
    return true;
  } catch (e) {
    console.warn(`Transition "${nameContains}" failed on ${key}: ${e.message}`);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Customer accounts and SLAs (Jira Service Management)                */
/* ------------------------------------------------------------------ */

const ORG_FIELD_TYPE = 'com.atlassian.servicedesk:sd-customer-organizations';
let orgFieldId; // the field id differs per site; looked up once per runtime instance

async function organizationsField(as) {
  if (orgFieldId !== undefined) return orgFieldId;
  const fields = await call(as, route`/rest/api/3/field`);
  orgFieldId = (fields || []).find((f) => f.schema?.custom === ORG_FIELD_TYPE)?.id || null;
  return orgFieldId;
}

/** Organization names on each ticket: { 'ITS-1': ['Acme'] }. Empty when JSM organizations aren't used. */
export async function getTicketOrganizations(keys, as = 'app') {
  const safe = [...new Set(keys)].filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k));
  if (!safe.length) return {};
  const field = await organizationsField(as);
  if (!field) return {};
  const out = {};
  for (let i = 0; i < safe.length; i += 100) {
    const data = await call(as, route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: JSON.stringify({ jql: `key in (${safe.slice(i, i + 100).join(',')})`, maxResults: 100, fields: [field] }),
    });
    for (const issue of data?.issues || []) out[issue.key] = (issue.fields[field] || []).map((o) => o.name).filter(Boolean);
  }
  return out;
}

/** SLA clocks on a request (JSM /request/{key}/sla values), or null if unavailable. */
export async function getSla(key, as = 'app') {
  try {
    const data = await call(as, route`/rest/servicedeskapi/request/${key}/sla?limit=20`);
    return data?.values || [];
  } catch (e) {
    console.warn(`SLA read for ${key} failed: ${e.message.slice(0, 120)}`);
    return null;
  }
}

/**
 * Organization names seen on service desk tickets (settings page), most recently used first.
 * Read from the tickets' Organizations field: listing organizations directly needs an extra
 * JSM admin scope, and the ones that matter for ranking are the ones on tickets anyway.
 */
export async function listOrganizations(as = 'user', maxTickets = 500) {
  const field = await organizationsField(as);
  if (!field) return [];
  const id = field.replace('customfield_', '');
  const names = new Set();
  let nextPageToken;
  let seen = 0;
  do {
    const data = await call(as, route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: JSON.stringify({
        jql: `cf[${id}] is not EMPTY ORDER BY updated DESC`,
        maxResults: 100,
        fields: [field],
        ...(nextPageToken ? { nextPageToken } : {}),
      }),
    });
    for (const issue of data?.issues || []) for (const o of issue.fields[field] || []) if (o?.name) names.add(o.name);
    seen += (data?.issues || []).length;
    nextPageToken = data?.nextPageToken;
  } while (nextPageToken && seen < maxTickets);
  return [...names];
}
