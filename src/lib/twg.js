// Teamwork Graph client. Calls always run as the current user (Forge can't call
// Teamwork Graph as the app), so results respect what that user may see.
// Teamwork Graph is in Preview: every caller treats failures as "no extra context".

import api, { getAppContext } from '@forge/api';
import { QUERIES } from './twg-queries';

const userOf = (u) => (u ? { name: u.name || 'Unknown', accountId: u.accountId || null } : null);

/** Cloud id of the site the app runs on, needed to build ARIs. */
export function cloudIdOf(fallback) {
  try {
    const ctx = getAppContext();
    const id = ctx?.installation?.contexts?.find((c) => c.cloudId)?.cloudId;
    if (id) return id;
  } catch {
    // getAppContext is unavailable in tests / old runtimes
  }
  if (fallback) return fallback;
  throw new Error('Could not work out the site cloud id');
}

export const issueAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
export const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;

async function run(name, variables) {
  const query = QUERIES[name];
  const res = await api.asUser().requestTeamworkGraph(query, variables, `bugbridge_${name}`);
  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error(`Teamwork Graph ${name}: HTTP ${res.status}`);
  }
  // Errors often come back with HTTP 200, so check the body, not the status.
  if (body?.errors?.length) {
    throw new Error(`Teamwork Graph ${name}: ${body.errors.map((e) => e.message).join('; ').slice(0, 300)}`);
  }
  if (!res.ok) throw new Error(`Teamwork Graph ${name}: HTTP ${res.status}`);
  return body?.data || {};
}

const nodes = (conn) => (conn?.edges || []).map((e) => e?.node).filter(Boolean);

export function normaliseWorkItem(n) {
  return {
    ari: n.id,
    key: n.key,
    summary: n.summary,
    url: n.webUrl,
    status: n.status?.name,
    statusCategory: n.status?.statusCategory?.key,
    issueType: n.issueType?.name,
    assignee: userOf(n.assignee),
    resolvedAt: n.resolvedAt || null,
  };
}

/** Pull requests, branches, commits and deployments linked to a Jira issue. */
export async function getDevWork(ari) {
  const data = await run('devWork', { id: ari });
  const out = { pullRequests: [], branches: [], commits: [], deployments: [] };
  for (const n of nodes(data.jiraWorkItemDevelopmentArtifacts)) {
    switch (n.__typename) {
      case 'ExternalPullRequest':
        out.pullRequests.push({
          id: n.displayId || n.id,
          title: n.title,
          status: n.status || 'UNKNOWN',
          url: n.url,
          updatedAt: n.lastUpdatedAt,
          author: userOf(n.author),
          reviewers: (n.reviewers || [])
            .filter((r) => r?.user)
            .map((r) => ({ ...userOf(r.user), approval: r.approvalStatus })),
        });
        break;
      case 'ExternalBranch':
        out.branches.push({ name: n.name, url: n.url, createdBy: userOf(n.createdBy) });
        break;
      case 'ExternalCommit':
        out.commits.push({ message: (n.message || '').split('\n')[0], url: n.url, createdAt: n.createdAt, author: userOf(n.author) });
        break;
      case 'ExternalDeployment':
        out.deployments.push({
          name: n.displayName,
          state: n.state,
          url: n.url,
          updatedAt: n.lastUpdatedAt,
          environment: n.environment?.displayName,
          environmentType: n.environment?.type,
        });
        break;
      default:
    }
  }
  return out;
}

/** Linked, blocking, parent and child work items. */
export async function getLinkedWork(ari) {
  const data = await run('linkedWork', { id: ari });
  return nodes(data.jiraWorkItemHierarchy).filter((n) => n.key).map(normaliseWorkItem);
}

/** Teams a person belongs to (name + profile link). */
export async function getUserTeams(accountId) {
  const data = await run('userTeams', { userId: userAri(accountId) });
  return nodes(data.atlassianUserInTeams).map((t) => ({ id: t.id, name: t.displayName, url: t.profileUrl }));
}

/** People in a team: [{ name, accountId }]. */
export async function getTeamMembers(teamAri) {
  const data = await run('teamMembers', { teamAri });
  return nodes(data.atlassianTeamMembers)
    .filter((u) => u.accountId)
    .map((u) => ({ name: u.name, accountId: u.accountId }));
}
