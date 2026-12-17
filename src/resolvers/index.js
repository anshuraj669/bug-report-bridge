// Backend for the issue panel. The issue key comes from Forge's trusted context,
// never from the frontend payload.

import Resolver from '@forge/resolver';
import * as bridge from '../core/bridge';
import { loadSettings } from '../lib/settings';

const resolver = new Resolver();

const issueKeyOf = (req) => req.context?.extension?.issue?.key;

function wrap(fn) {
  return async (req) => {
    try {
      await loadSettings();
      return { ok: true, data: await fn(req) };
    } catch (e) {
      console.error(e);
      return { ok: false, error: e.message || String(e) };
    }
  };
}

resolver.define('getPanelState', wrap((req) => bridge.getPanelState(issueKeyOf(req), 'user')));

resolver.define('analyseTicket', wrap((req) => bridge.analyseTicket(issueKeyOf(req), 'user')));

resolver.define(
  'createBug',
  wrap((req) => bridge.createBugFromDraft(issueKeyOf(req), req.payload.draft, 'user'))
);

resolver.define(
  'linkToBug',
  wrap((req) => bridge.linkTicketToBug(issueKeyOf(req), String(req.payload.bugKey).trim().toUpperCase(), 'user'))
);

resolver.define('askCustomer', wrap((req) => bridge.askCustomer(issueKeyOf(req), req.payload.message, 'user')));

// Teamwork Graph lookups. Loaded separately so the panel shows up fast.
const cloudIdOf = (req) => req.context?.cloudId;
resolver.define('getTeamContext', wrap((req) => bridge.getTeamContext(issueKeyOf(req), { cloudId: cloudIdOf(req) })));
resolver.define('getFixProgress', wrap((req) => bridge.getFixProgress(issueKeyOf(req), { cloudId: cloudIdOf(req) })));

resolver.define('getRecentChanges', wrap((req) => bridge.getRecentChanges(issueKeyOf(req), { cloudId: cloudIdOf(req) })));
resolver.define(
  'setAway',
  wrap((req) =>
    bridge.setPersonAway(req.payload.accountId, req.payload.until || null, {
      name: req.payload.name,
      setBy: req.context?.accountId,
    })
  )
);

resolver.define('assignBug', wrap((req) => bridge.assignBug(issueKeyOf(req), req.payload.accountId)));

resolver.define('saveFixSummary', wrap((req) => bridge.saveFixSummary(issueKeyOf(req), req.payload.customerSummary)));

// Regression watch
resolver.define('getRegressionWatch', wrap((req) => bridge.getRegressionWatch(issueKeyOf(req))));
// From the bug panel: reopen with the flagged tickets.
resolver.define(
  'reopenAsRegression',
  wrap((req) => bridge.reopenAsRegression(issueKeyOf(req), { reopenedBy: req.context?.accountId }))
);
// From a support ticket: link this ticket to the recently fixed bug and reopen it.
resolver.define(
  'reopenWithTicket',
  wrap((req) =>
    bridge.reopenAsRegression(String(req.payload.bugKey).trim().toUpperCase(), {
      extraTicketKey: issueKeyOf(req),
      reopenedBy: req.context?.accountId,
    })
  )
);
resolver.define(
  'dismissRegression',
  wrap((req) => bridge.dismissRegression(issueKeyOf(req), String(req.payload.ticketKey).trim().toUpperCase()))
);

// Customer-pain dashboard (project page)
resolver.define('getDashboard', wrap((req) => bridge.getDashboard({ projectKey: req.context?.extension?.project?.key })));

resolver.define('notifyNow', wrap((req) => bridge.notifyAffectedCustomers(issueKeyOf(req))));

export const handler = resolver.getDefinitions();
