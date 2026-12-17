// Regression watch: after a bug is fixed, look for signs the fix didn't hold.
//  - a new support ticket that matches a recently fixed bug
//  - the customer replying "still broken" after we told them it was fixed
// Both only flag; reopening is a human decision (panel or Rovo agent).

import { isDevProject, projectOf } from '../config';
import { loadSettings } from '../lib/settings';
import { checkNewTicket, checkCustomerReply } from '../core/bridge';

export async function onIssueCreated(event) {
  const key = event?.issue?.key;
  if (!key) return;
  await loadSettings();
  if (isDevProject(projectOf(key))) return;
  try {
    const r = await checkNewTicket(key);
    if (r.flagged) console.log(`Regression watch: ${key} matches fixed bug ${r.bugKey} (${r.confidence})`);
  } catch (e) {
    console.error(`Regression check for new ticket ${key} failed: ${e.message}`);
  }
}

export async function onIssueCommented(event) {
  const key = event?.issue?.key;
  const commentId = event?.comment?.id;
  if (!key || !commentId) return;
  await loadSettings();
  if (isDevProject(projectOf(key))) return;
  try {
    const r = await checkCustomerReply(key, commentId);
    if (r.flagged) console.log(`Regression watch: customer on ${key} says ${r.bugKey} is still broken`);
  } catch (e) {
    console.error(`Regression check for comment on ${key} failed: ${e.message}`);
  }
}
