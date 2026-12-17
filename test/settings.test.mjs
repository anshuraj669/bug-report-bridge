import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSettings, applySettings, config, devProjectFor, isDevProject, devProjects, projectOf, DEFAULTS } from '../src/config.js';
import { renderTemplate, unknownPlaceholders, fixMessageTemplate, progressMessage, portalStatus } from '../src/lib/heuristics.js';

const valid = {
  devProjectKey: 'plat',
  projectMap: [{ serviceDesk: 'its', devProject: 'MOBILE' }, { serviceDesk: '', devProject: '' }],
  bugIssueType: 'Bug',
  duplicateThreshold: 0.6,
  priorityBumpAt: 3,
  priorityBumpTo: 'High',
  autoNotifyOnDone: true,
  notifyTransitionName: 'waiting for customer',
  progressUpdates: true,
  regressionWatch: true,
  regressionWindowDays: 30,
  regressionThreshold: 0.6,
  portalStatus: true,
  useTeamworkGraph: false,
  slaAwareness: true,
  orgWeights: [{ name: 'Bancly Inc', weight: 3 }, { name: '', weight: '' }],
  templates: { started: 'Hi {name}, someone is on it now: "{summary}".', fixed: '' },
};

test('valid settings are normalised; empty rows and empty templates dropped', () => {
  const { settings, problems } = validateSettings(valid);
  assert.deepEqual(problems, []);
  assert.equal(settings.devProjectKey, 'PLAT');
  assert.deepEqual(settings.projectMap, [{ serviceDesk: 'ITS', devProject: 'MOBILE' }]);
  assert.deepEqual(Object.keys(settings.templates), ['started']);
});

test('invalid settings are reported, not silently fixed', () => {
  const { problems } = validateSettings({
    ...valid,
    devProjectKey: '',
    projectMap: [{ serviceDesk: 'ITS', devProject: 'ITS' }, { serviceDesk: 'HELP', devProject: '' }],
    duplicateThreshold: 2,
    priorityBumpTo: 'Urgent',
    progressUpdates: 'yes',
    templates: { fixed: 'too short' },
  });
  assert.equal(problems.length, 7);
});

test('project mapping and dev project lookups', () => {
  applySettings(validateSettings(valid).settings);
  assert.equal(devProjectFor('ITS'), 'MOBILE');
  assert.equal(devProjectFor('HELP'), 'PLAT');
  assert.deepEqual(devProjects(), ['PLAT', 'MOBILE']);
  assert.equal(isDevProject('MOBILE'), true);
  assert.equal(isDevProject('ITS'), false);
  assert.equal(projectOf('MOBILE-12'), 'MOBILE');
  assert.equal(config.useTeamworkGraph, false);
  applySettings(null);
  assert.equal(config.devProjectKey, DEFAULTS.devProjectKey);
  assert.deepEqual(config.projectMap, []);
});

test('templates: placeholders, tidy spacing, unknown placeholders', () => {
  assert.equal(renderTemplate('Hi {name}, fixed{version}. {whatChanged} Thanks.', { name: 'Ada', version: '', whatChanged: '' }), 'Hi Ada, fixed. Thanks.');
  assert.equal(renderTemplate('Hi {nmae}', { name: 'Ada' }), 'Hi {nmae}');
  assert.deepEqual(unknownPlaceholders('started', 'Hi {name}, {version} {summary}'), ['version']);
  const custom = { fixed: 'Hello {name}! "{summary}" is sorted{version}. {whatChanged}' };
  assert.equal(
    fixMessageTemplate({ fixVersions: ['3.1'] }, { reporterName: 'Ada Isadora', summary: 'PDF fails' }, null, custom),
    'Hello Ada! "PDF fails" is sorted in version 3.1.'
  );
  assert.equal(progressMessage('started', { summary: 'x' }, { started: 'On it, {name}.' }), 'On it, there.');
});

test('portal status steps and wording', () => {
  assert.equal(portalStatus({ ticket: null }), null);
  assert.equal(portalStatus({ ticket: {}, bugStatusCategory: 'new' }).stage, 'With developers');
  assert.equal(portalStatus({ ticket: {}, bugStatusCategory: 'indeterminate' }).stage, 'Being worked on');
  assert.equal(portalStatus({ ticket: { lastUpdate: 'fix-ready' } }).stage, 'Being checked');
  const fixed = portalStatus({ ticket: { notifiedAt: '2026-12-15' }, fixSummary: 'Exports are fast again.', othersAffected: 2 });
  assert.equal(fixed.step, 4);
  assert.equal(fixed.whatChanged, 'Exports are fast again.');
  assert.match(fixed.othersAffected, /2 other customers have reported this/);
  const again = portalStatus({ ticket: { reportedAgainAt: 'x' }, fixSummary: 'old', othersAffected: 1 });
  assert.equal(again.stage, 'Being worked on');
  assert.equal(again.whatChanged, null);
  assert.match(again.othersAffected, /1 other customer has/);
});

test('key account weights: kept, deduplicated, and bad rows reported', () => {
  const ok = validateSettings(valid);
  assert.deepEqual(ok.settings.orgWeights, [{ name: 'Bancly Inc', weight: 3 }]);
  const bad = validateSettings({ ...valid, orgWeights: [{ name: 'Acme', weight: 50 }, { name: 'X', weight: 2 }, { name: 'x', weight: 2 }, { name: '', weight: 2 }] });
  assert.ok(bad.problems.some((p) => p.includes('Acme')));
  assert.ok(bad.problems.some((p) => p.includes('listed twice')));
  assert.ok(bad.problems.some((p) => p.includes('organization name')));
});
