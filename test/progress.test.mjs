import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressMilestone, shouldSendUpdate, progressMessage, painScore, daysSince } from '../src/lib/heuristics.js';

test('milestones come from the Jira status', () => {
  assert.equal(progressMilestone({ statusName: 'To Do', statusCategory: 'new' }), null);
  assert.equal(progressMilestone({ statusName: 'In Progress', statusCategory: 'indeterminate' }), 'started');
  assert.equal(progressMilestone({ statusName: 'In Review', statusCategory: 'indeterminate' }), 'fix-ready');
  assert.equal(progressMilestone({ statusName: 'QA', statusCategory: 'indeterminate' }), 'fix-ready');
  assert.equal(progressMilestone({ statusName: 'To Do', statusCategory: 'new', hasFixReport: true }), 'fix-ready');
  assert.equal(progressMilestone({ statusName: 'Done', statusCategory: 'done', hasFixReport: true }), null);
});

test('updates only move forward and stop once the customer was told it is fixed', () => {
  assert.equal(shouldSendUpdate({}, 'started'), true);
  assert.equal(shouldSendUpdate({ lastUpdate: 'started' }, 'started'), false);
  assert.equal(shouldSendUpdate({ lastUpdate: 'started' }, 'fix-ready'), true);
  assert.equal(shouldSendUpdate({ lastUpdate: 'fix-ready' }, 'started'), false);
  assert.equal(shouldSendUpdate({ notifiedAt: '2026-12-01' }, 'fix-ready'), false);
  assert.equal(shouldSendUpdate({}, null), false);
});

test('progress messages are plain and promise no date', () => {
  const t = { reporterName: 'Alana Grant', summary: 'PDF export fails' };
  const started = progressMessage('started', t);
  assert.match(started, /^Hi Alana, a quick update: a developer has started working on the problem you reported \("PDF export fails"\)\./);
  const ready = progressMessage('fix-ready', t);
  assert.match(ready, /a fix .* has been made and is now being checked before it's released/);
  for (const m of [started, ready]) assert.doesNotMatch(m, /\b(today|tomorrow|by|within|PLAT-|DEV-)\b/i);
});

test('pain score: waiting customers, time waited, priority and regressions', () => {
  assert.equal(painScore({ customersWaiting: 0, waitingDays: 30 }), 0);
  assert.equal(painScore({ customersWaiting: 1, waitingDays: 0 }), 1);
  assert.equal(painScore({ customersWaiting: 3, waitingDays: 3, priority: 'Medium' }), 6);
  // more customers beat a longer wait
  assert.ok(painScore({ customersWaiting: 3, waitingDays: 2 }) > painScore({ customersWaiting: 1, waitingDays: 30 }));
  assert.ok(painScore({ customersWaiting: 2, waitingDays: 2, priority: 'High' }) > painScore({ customersWaiting: 2, waitingDays: 2, priority: 'Low' }));
  assert.equal(painScore({ customersWaiting: 1, waitingDays: 0, regressed: true }), 2);
});

test('days since', () => {
  assert.equal(daysSince('2026-12-10T00:00:00Z', new Date('2026-12-15T12:00:00Z')), 5);
  assert.equal(daysSince(null), 0);
});

