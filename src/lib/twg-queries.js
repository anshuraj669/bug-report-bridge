// Teamwork Graph GraphQL queries (curated queries only, no persisted Cypher needed).
// Operation names must look like `<company>_<operation>`; Teamwork Graph rejects others.
// Kept free of Forge imports so the tests can validate them against the downloaded schema.

const USER = `name ... on AtlassianUser { accountId }`;

export const WORK_ITEM_FIELDS = `
  key summary webUrl resolvedAt
  status { name statusCategory { key } }
  issueType { name }
  assignee { ${USER} }`;

export const QUERIES = {
  // Pull requests, branches, commits and deployments linked to a Jira work item.
  devWork: `query bugbridge_devWork($id: ID!) {
  jiraWorkItemDevelopmentArtifacts(id: $id, first: 25) {
    edges { node {
      __typename
      ... on ExternalPullRequest {
        id title displayId status url lastUpdatedAt
        author { ${USER} }
        reviewers { approvalStatus user { ${USER} } }
      }
      ... on ExternalBranch { id name url createdBy { ${USER} } }
      ... on ExternalCommit { id message url createdAt author { ${USER} } }
      ... on ExternalDeployment { id displayName state url lastUpdatedAt environment { displayName type } }
    } }
  }
}`,

  // Linked, blocking, parent and child work items.
  linkedWork: `query bugbridge_linkedWork($id: ID!) {
  jiraWorkItemHierarchy(id: $id, first: 25, kinds: [LINKED, BLOCKS, BLOCKED_BY, PARENT, CHILD]) {
    edges { node { ... on JiraWorkItem { id ${WORK_ITEM_FIELDS} } } }
  }
}`,

  // Members of a team (for backup suggestions).
  teamMembers: `query bugbridge_teamMembers($teamAri: ID!) {
  atlassianTeamMembers(teamAri: $teamAri, first: 25) {
    edges { node { ... on AtlassianUser { id name accountId } } }
  }
}`,

  // Teams a person belongs to.
  userTeams: `query bugbridge_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 5) {
    edges { node { ... on AtlassianTeam { id displayName profileUrl } } }
  }
}`,
};
