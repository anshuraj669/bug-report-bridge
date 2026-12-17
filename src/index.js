// Entry point: every `handler: index.<name>` in manifest.yml maps to an export here.

export { handler as resolver } from './resolvers';
export { settingsHandler as settingsResolver } from './resolvers/settings';
export { portalHandler as portalResolver } from './resolvers/portal';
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
  actionGetCustomerPain,
} from './actions';
