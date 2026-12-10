// When a dev bug moves to a Done status, start the regression watch and notify every linked customer ticket.

import { config } from '../config';
import { getIssue } from '../lib/jira';
import { getBugRecord } from '../lib/store';
import { notifyAffectedCustomers, markFixed } from '../core/bridge';

function statusChanged(event) {
  const items = event?.changelog?.items;
  if (!Array.isArray(items)) return true; // unknown shape: check the issue itself
  return items.some((i) => (i.field || i.fieldId || '').toLowerCase() === 'status');
}

export async function onIssueUpdated(event) {
  const key = event?.issue?.key;
  if (!key || !key.startsWith(`${config.devProjectKey}-`)) return;
  if (!statusChanged(event)) return;

  const record = await getBugRecord(key);
  if (!record.tickets?.length) return; // not a bug we escalated

  const bug = await getIssue(key, 'app');
  if (bug.statusCategory !== 'done') return;

  await markFixed(key);
  const result = await notifyAffectedCustomers(key);
  console.log(`Bug ${key} done -> notified ${result.notified} ticket(s), regression watch started`);
}
