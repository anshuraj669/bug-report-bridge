// When a dev bug changes status: progress updates to waiting customers, or on Done,
// start the regression watch and notify every linked customer ticket.

import { config, isDevProject, projectOf } from '../config';
import { loadSettings } from '../lib/settings';
import { getIssue } from '../lib/jira';
import { getBugRecord } from '../lib/store';
import { notifyAffectedCustomers, markFixed, sendProgressUpdates } from '../core/bridge';

function statusChanged(event) {
  const items = event?.changelog?.items;
  if (!Array.isArray(items)) return true; // unknown shape: check the issue itself
  return items.some((i) => (i.field || i.fieldId || '').toLowerCase() === 'status');
}

export async function onIssueUpdated(event) {
  const key = event?.issue?.key;
  if (!key) return;
  await loadSettings();
  if (!isDevProject(projectOf(key))) return;
  if (!statusChanged(event)) return;

  const record = await getBugRecord(key);
  if (!record.tickets?.length) return; // not a bug we escalated

  const bug = await getIssue(key, 'app');
  if (bug.statusCategory !== 'done') {
    const r = await sendProgressUpdates(key, bug);
    if (r.sent) console.log(`Bug ${key} reached "${r.milestone}" -> updated ${r.sent} customer ticket(s)`);
    return;
  }

  await markFixed(key);
  if (!config.autoNotifyOnDone) {
    console.log(`Bug ${key} done -> regression watch started; automatic notification is off`);
    return;
  }
  const result = await notifyAffectedCustomers(key);
  console.log(`Bug ${key} done -> notified ${result.notified} ticket(s), regression watch started`);
}
