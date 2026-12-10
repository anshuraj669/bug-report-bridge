import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildSchema, parse, validate } from 'graphql';
import { searchTerms, rankExperts, fixStage, rankDuplicatesByText } from '../src/lib/heuristics.js';
import { QUERIES } from '../src/lib/twg-queries.js';

// Schema downloaded from the demo site: GET /gateway/api/graphql/twg/schema
const schema = buildSchema(fs.readFileSync(new URL('./fixtures/twg-schema.graphql', import.meta.url), 'utf8'), {
  assumeValidSDL: true,
});

test('every Teamwork Graph query is valid against the schema and named <company>_<operation>', () => {
  for (const [name, q] of Object.entries(QUERIES)) {
    const errors = validate(schema, parse(q));
    assert.deepEqual(errors.map((e) => e.message), [], name);
    assert.match(q, new RegExp(`query bugbridge_${name}\\(`), name);
  }
});

test('search terms keep the problem words and add real synonyms', () => {
  assert.deepEqual(searchTerms({ summary: 'Export to PDF crashes on monthly report' }), [
    'export',
    'download',
    'save',
    'pdf',
    'monthly',
  ]);
  // "crashes" -> "fail" is too generic to search for
  assert.ok(!searchTerms({ summary: 'PDF export crashes' }).includes('fail'));
  assert.deepEqual(searchTerms({ summary: 'How do I?' }), []);
});

const alana = { name: 'Alana Grant', accountId: 'acc-alana' };
const kevin = { name: 'Kevin Campbell', accountId: 'acc-kevin' };
const jen = { name: 'Jennifer Evans', accountId: 'acc-jen' };

test('experts: finished similar work and pull requests outrank loosely related open work', () => {
  const related = [
    { key: 'PLAT-1', summary: 'PDF export times out', confidence: 0.8, statusCategory: 'done', assignee: alana },
    { key: 'PLAT-2', summary: 'Export button styling', confidence: 0.4, statusCategory: 'new', assignee: jen },
  ];
  const devWork = {
    'PLAT-1': {
      pullRequests: [{ title: 'Stream PDF rendering', author: kevin, reviewers: [{ ...jen, approval: 'APPROVED' }] }],
    },
  };
  const experts = rankExperts(related, devWork);
  assert.deepEqual(
    experts.map((e) => e.name),
    ['Alana Grant', 'Kevin Campbell', 'Jennifer Evans']
  );
  assert.match(experts[0].reasons[0], /Worked on PLAT-1 "PDF export times out" \(80% similar\)/);
  assert.match(experts[1].reasons[0], /Wrote pull request "Stream PDF rendering"/);
  // Jen: reviewer on PLAT-1 (0.6) beats her own loosely related open item (0.4)
  assert.match(experts[2].reasons[0], /Reviewed pull request/);
  assert.equal(experts[2].reasons.length, 2);
});

test('experts: people without an account id and unassigned work are skipped', () => {
  const experts = rankExperts([
    { key: 'PLAT-3', summary: 'x', confidence: 0.9, statusCategory: 'done', assignee: null },
    { key: 'PLAT-4', summary: 'y', confidence: 0.9, statusCategory: 'done', assignee: { name: 'Ghost' } },
  ]);
  assert.deepEqual(experts, []);
});

test('fix stage reads like plain progress, furthest stage wins', () => {
  assert.equal(fixStage('new').stage, 'Not started');
  assert.equal(fixStage('indeterminate').stage, 'In progress');
  assert.equal(fixStage('done').stage, 'Done');
  assert.equal(fixStage('new', { branches: [{}] }).stage, 'In development');
  assert.equal(fixStage('indeterminate', { pullRequests: [{ status: 'OPEN' }] }).stage, 'Fix in review');
  assert.equal(fixStage('indeterminate', { pullRequests: [{ status: 'OPEN' }, { status: 'MERGED' }] }).stage, 'Fix merged');
  assert.equal(
    fixStage('done', { deployments: [{ state: 'SUCCESSFUL', environment: 'staging', environmentType: 'STAGING' }] }).stage,
    'Being tested'
  );
  const released = fixStage('done', {
    pullRequests: [{ status: 'MERGED' }],
    deployments: [
      { state: 'FAILED', environmentType: 'PRODUCTION' },
      { state: 'SUCCESSFUL', environment: 'prod-eu', environmentType: 'PRODUCTION' },
    ],
  });
  assert.deepEqual(released, { stage: 'Released', detail: 'Deployed to prod-eu.' });
});

test('related work ranking finds the PDF work and ignores unrelated items', () => {
  const ticket = {
    summary: 'Export to PDF crashes on monthly report',
    description: 'When I click Export > PDF on the monthly sales report the whole page goes white.',
  };
  const candidates = [
    { key: 'PLAT-10', summary: 'Upgrade PDF export library', description: 'Replace the PDF renderer used for report exports.' },
    { key: 'PLAT-11', summary: 'Save dashboard layout', description: 'Users want to save widget positions.' },
    { key: 'PLAT-12', summary: '2FA for Customer login', description: 'Add two factor auth.' },
  ];
  const ranked = rankDuplicatesByText(ticket, candidates, 0.35);
  assert.equal(ranked[0].key, 'PLAT-10');
  assert.ok(!ranked.some((r) => r.key === 'PLAT-12'));
});
