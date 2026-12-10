import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCustomerSummary, fixMessageTemplate } from '../src/lib/heuristics.js';

test('a plain customer summary passes and is tidied', () => {
  const r = checkCustomerSummary('  Large monthly reports now export to PDF\n in a few seconds instead of showing a blank page. ');
  assert.equal(r.ok, true);
  assert.equal(r.text, 'Large monthly reports now export to PDF in a few seconds instead of showing a blank page.');
});

test('developer-speak is rejected with reasons an agent can act on', () => {
  const r = checkCustomerSummary('Merged PR fixing NPE in PdfRenderer.render() for DEV-12, see https://github.com/acme/app/pull/7');
  assert.equal(r.ok, false);
  const all = r.problems.join(' ');
  assert.match(all, /links/);
  assert.match(all, /issue keys/);
  assert.match(all, /code, file names/);
  assert.match(all, /jargon \(merged, pr\)/);
});

test('too short, too long and emails are rejected', () => {
  assert.equal(checkCustomerSummary('Fixed.').ok, false);
  assert.equal(checkCustomerSummary('x'.repeat(601)).ok, false);
  assert.match(checkCustomerSummary('Contact dev@example.com if PDF export still fails for you.').problems.join(' '), /email/);
  // "PDF" must not trip the "PR" jargon rule
  assert.equal(checkCustomerSummary('PDF export works again for long reports in every browser.').ok, true);
});

test('fix message includes what changed and the reported version', () => {
  const msg = fixMessageTemplate(
    { summary: 'PDF export crashes', fixVersions: ['2.3'] },
    { summary: 'Export to PDF crashes on monthly report', reporterName: 'Alana Grant' },
    { customerSummary: 'Large reports now export to PDF in a few seconds', version: '2.4.1' }
  );
  assert.match(msg, /^Hi Alana, good news/);
  assert.match(msg, /fixed in version 2\.4\.1\. What changed: Large reports now export to PDF in a few seconds\. Please refresh/);
  assert.ok(!msg.includes('2.3'));
});

test('fix message without a report is unchanged', () => {
  const msg = fixMessageTemplate({ summary: 'x', fixVersions: [] }, { summary: 'PDF broken', reporterName: 'Ada Isadora' });
  assert.ok(!msg.includes('What changed'));
  assert.match(msg, /^Hi Ada, good news: the problem you reported \("PDF broken"\) has been fixed\. Please refresh/);
});
