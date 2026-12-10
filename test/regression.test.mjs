import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCustomerReply, regressionWatch, regressionAckMessage, fixMessageTemplate } from '../src/lib/heuristics.js';

test('customer replies that say the fix did not work are flagged', () => {
  for (const t of [
    'Still getting a blank page when I export the monthly report.',
    "Sorry, it's not fixed. Same error as before.",
    'The export is broken again since this morning',
    "I refreshed but it didn't help",
    'Tried again, no luck.',
    'Same problem on Firefox.',
  ]) {
    const r = classifyCustomerReply(t);
    assert.equal(r.stillBroken, true, t);
    assert.equal(r.confidence, 0.9, t);
  }
});

test('a plain problem report is flagged with lower confidence', () => {
  const r = classifyCustomerReply('Export to PDF times out for my 40 page report.');
  assert.equal(r.stillBroken, true);
  assert.equal(r.confidence, 0.6);
});

test('thanks and confirmations are not flagged', () => {
  for (const t of ['Thanks, works now!', 'Great, all good on my side.', 'Confirmed, the export works again.', 'Thank you', 'ok']) {
    assert.equal(classifyCustomerReply(t).stillBroken, false, t);
  }
  // thanks plus a problem word is ambiguous: don't flag
  assert.equal(classifyCustomerReply("Thanks! I can't believe how fast that was.").stillBroken, false);
});

const now = new Date('2026-12-10T12:00:00Z');

test('regression watch states', () => {
  assert.equal(regressionWatch({ statusCategory: 'indeterminate', fixedAt: null, now }).state, 'not-fixed');

  const watching = regressionWatch({ statusCategory: 'done', fixedAt: '2026-12-07T09:00:00Z', now });
  assert.equal(watching.state, 'watching');
  assert.equal(watching.message, 'Watching the fix: no new reports in 3 days since it was marked Done. Watching for 27 more days.');

  const held = regressionWatch({ statusCategory: 'done', fixedAt: '2026-11-01T09:00:00Z', now });
  assert.equal(held.state, 'held');

  const regressed = regressionWatch({
    statusCategory: 'done',
    fixedAt: '2026-12-09T09:00:00Z',
    now,
    signals: [
      { ticketKey: 'ITS-1', source: 'customer-reply' },
      { ticketKey: 'ITS-2', source: 'new-ticket' },
      { ticketKey: 'ITS-3', source: 'new-ticket', dismissed: true },
    ],
  });
  assert.equal(regressed.state, 'regressed');
  assert.equal(regressed.active.length, 2);
  assert.equal(
    regressed.message,
    'The fix may not have held: 1 customer said it is still broken and 1 new ticket matches it since it was marked Done 1 day ago.'
  );
});

test('only dismissed signals means the fix is still being watched', () => {
  const r = regressionWatch({
    statusCategory: 'done',
    fixedAt: '2026-12-10T08:00:00Z',
    now,
    signals: [{ ticketKey: 'ITS-3', source: 'new-ticket', dismissed: true }],
  });
  assert.equal(r.state, 'watching');
});

test('customer messages for a regression', () => {
  assert.match(regressionAckMessage({ reporterName: 'Alana Grant' }), /^Hi Alana, thank you for letting us know, and sorry the problem is back\./);
  const msg = fixMessageTemplate({ fixVersions: [] }, { summary: 'PDF export fails', reporterName: 'Mitch Davis', reportedAgainAt: '2026-12-10' });
  assert.match(msg, /^Hi Mitch, thanks for your patience: the problem you reported \("PDF export fails"\) is now fixed properly\. /);
});
