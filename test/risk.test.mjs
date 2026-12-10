import { test } from 'node:test';
import assert from 'node:assert/strict';
import { knowledgeRisk, isAway, rankRecentChanges } from '../src/lib/heuristics.js';

const NOW = new Date('2026-12-09T10:00:00Z');
const kevin = { accountId: 'acc-kevin', name: 'Kevin Campbell', score: 2.0, reasons: ['Worked on PLAT-33513'] };
const jen = { accountId: 'acc-jen', name: 'Jennifer Evans', score: 0.59, reasons: ['Working on PLAT-33515'] };

test('away status respects the end date (inclusive)', () => {
  assert.equal(isAway({ until: '2026-12-09' }, NOW), true);
  assert.equal(isAway({ until: '2026-12-08' }, NOW), false);
  assert.equal(isAway(null, NOW), false);
});

test('high risk: one person holds the knowledge and is away; the other expert is the backup', () => {
  const r = knowledgeRisk([kevin, jen], { 'acc-kevin': { until: '2026-12-31' } }, [], NOW);
  assert.equal(r.level, 'high');
  assert.equal(r.concentrated, true); // 2.0 / 2.59 = 77%
  assert.equal(r.backup.name, 'Jennifer Evans');
  assert.equal(r.message, 'Only Kevin Campbell knows this area (77% of the evidence) and they are away until 2026-12-31. Backup: Jennifer Evans.');
});

test('medium risk: concentrated but available', () => {
  const r = knowledgeRisk([kevin, jen], {}, [], NOW);
  assert.equal(r.level, 'medium');
  assert.match(r.message, /Knowledge is concentrated: Kevin Campbell has 77%/);
});

test('backup falls back to a teammate who is not away; none found is said plainly', () => {
  const mates = [
    { accountId: 'acc-kevin', name: 'Kevin Campbell', team: 'Reports' },
    { accountId: 'acc-ada', name: 'Ada Isadora', team: 'Reports' },
    { accountId: 'acc-mitch', name: 'Mitch Davis', team: 'Reports' },
  ];
  const r = knowledgeRisk([kevin], { 'acc-kevin': { until: '2027-01-02' }, 'acc-ada': { until: '2027-01-02' } }, mates, NOW);
  assert.equal(r.level, 'high');
  assert.equal(r.backup.name, 'Mitch Davis');
  assert.match(r.backup.why, /On Kevin Campbell's team \(Reports\)/);
  assert.match(knowledgeRisk([kevin], { 'acc-kevin': { until: '2027-01-02' } }, [], NOW).message, /No backup found\.$/);
});

test('low risk when knowledge is spread; unknown with no experts', () => {
  const r = knowledgeRisk([{ ...kevin, score: 1 }, { ...jen, score: 0.9 }], {}, [], NOW);
  assert.equal(r.level, 'low');
  assert.equal(r.backup.name, 'Jennifer Evans');
  assert.equal(knowledgeRisk([], {}, [], NOW).level, 'unknown');
});

test('recent changes: the closest relevant change before the first report is the top suspect', () => {
  const anchor = '2026-12-09T09:00:00Z';
  const related = [
    { key: 'PLAT-33513', summary: 'Upgrade PDF export library to v5', confidence: 0.7, resolvedAt: '2026-12-07T12:00:00Z', assignee: { name: 'Kevin Campbell' }, fixVersions: ['2.4.0'] },
    { key: 'PLAT-33514', summary: 'PDF export times out', confidence: 0.63, resolvedAt: '2026-11-01T12:00:00Z' }, // too old
    { key: 'PLAT-33520', summary: 'PDF footer', confidence: 0.5, resolvedAt: '2026-12-12T12:00:00Z' }, // after the report
  ];
  const devWorkByKey = {
    'PLAT-33513': { pullRequests: [{ title: 'Bump pdf-lib to v5', status: 'MERGED', updatedAt: '2026-12-07T10:00:00Z', url: 'https://example.test/pr/1', author: { name: 'Kevin Campbell' } }, { title: 'WIP', status: 'OPEN', updatedAt: '2026-12-08T10:00:00Z' }] },
  };
  const versions = [
    { name: '2.4.0', released: true, releaseDate: '2026-12-08' },
    { name: '2.5.0', released: false, releaseDate: '2026-12-08' },
    { name: '2.3.0', released: true, releaseDate: '2026-10-01' },
  ];
  const s = rankRecentChanges(anchor, { related, devWorkByKey, versions });
  assert.deepEqual(s.map((x) => x.kind), ['pull-request-merged', 'work-finished', 'release']);
  assert.equal(s[0].text, 'Pull request "Bump pdf-lib to v5" for PLAT-33513 was merged 2 days before the first report (Kevin Campbell).');
  assert.equal(s[1].text, 'PLAT-33513 "Upgrade PDF export library to v5" was finished 2 days before the first report (Kevin Campbell), 70% similar.');
  assert.match(s[2].text, /Version 2\.4\.0 was released 1 day before the first report; it includes PLAT-33513\./);
  assert.ok(!s.some((x) => /PLAT-33514|PLAT-33520|2\.3\.0|2\.5\.0/.test(x.text)));
});

test('recent changes: nothing in the window gives an empty list', () => {
  assert.deepEqual(rankRecentChanges('2026-12-09T09:00:00Z', { related: [{ key: 'A-1', summary: 'x', confidence: 0.9, resolvedAt: '2025-01-01' }] }), []);
});
