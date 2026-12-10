// Entry point: every `handler: index.<name>` in manifest.yml maps to an export here.

export { handler as resolver } from './resolvers';
export { onIssueUpdated } from './triggers/onIssueUpdated';
export { onIssueCreated, onIssueCommented } from './triggers/regressionWatch';
export {
  actionDraftBug,
  actionFindDuplicates,
  actionEscalate,
  actionGetImpact,
  actionNotify,
  actionGetSupportContext,
  actionListTopBugs,
  actionFindExperts,
  actionGetFixProgress,
  actionReportFixReady,
  actionFindRecentChanges,
  actionSetPersonAway,
  actionCheckRegressions,
  actionReopenRegression,
} from './actions';
