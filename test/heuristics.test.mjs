import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  draftBugFromText,
  rankDuplicatesByText,
  extractEnvironment,
  guessSeverity,
  summariseReportsFromText,
  fixMessageTemplate,
  cleanTitle,
} from '../src/lib/heuristics.js';
import { adfToText, buildBugDescription } from '../src/lib/adf.js';

// The tickets seeded on the demo site.
const T1 = {
  key: 'ITS-6265',
  summary: 'Export to PDF crashes on monthly report',
  reporterName: 'Alana Grant',
  description:
    'When I click Export > PDF on the monthly sales report the whole page goes white and nothing downloads. ' +
    "Happens every time since Monday. I'm on Chrome 130, Windows 11. Excel export still works.",
};
const T2 = {
  key: 'ITS-6266',
  summary: "Can't download report as PDF",
  reporterName: 'Mitch Davis',
  description:
    'Trying to save the quarterly report as a PDF. The spinner goes for about 30 seconds and then it says ' +
    "'Something went wrong. Please try again later.' Tried 4 times this morning. Using Edge on my work laptop.",
};
const T3 = {
  key: 'ITS-6267',
  summary: 'PDF button does nothing',
  reporterName: 'Ada Isadora',
  description:
    "The PDF button on reports doesn't do anything when I press it. No error, no download. " +
    "I'm on a MacBook using Safari 18. I need this for a client meeting tomorrow!",
};
const T_TZ = {
  key: 'ITS-6268',
  summary: 'Dashboard times are 5 hours off',
  reporterName: 'Kevin Campbell',
  description:
    "All the 'last updated' times on the team dashboard are 5 hours ahead of my local time. " +
    "I'm in New York (EST). My colleague in London says hers look correct.",
};

// The bug the app would create from T1, as stored in Jira (description flattened to text).
const draft1 = draftBugFromText(T1);
const BUG_PDF = {
  key: 'PLAT-1',
  summary: draft1.title,
  description: adfToText(buildBugDescription(draft1, T1)),
  status: 'To Do',
};
const OTHER_BUGS = [
  { key: 'PLAT-33510', summary: 'Login page takes 10+ seconds to load', description: 'Login page TTFB is above 10s for users on the EU cluster. Started after the auth service upgrade.', status: 'To Do' },
  { key: 'PLAT-33511', summary: 'Dark mode: table header text unreadable', description: 'In dark mode, table header text uses #333 on a #2b2b2b background. Contrast fails WCAG AA.', status: 'To Do' },
  { key: 'PLAT-33512', summary: 'CSV import fails for files over 5 MB', description: 'Uploading a CSV larger than 5 MB returns HTTP 413 from the import endpoint. Limit should be 50 MB.', status: 'To Do' },
  { key: 'PLAT-14870', summary: 'Fix confirmed bug: blue button is not blinking', description: '', status: 'To Do' },
  { key: 'PLAT-14814', summary: 'screen 13749 is erroring out', description: '', status: 'To Do' },
];
const CANDIDATES = [BUG_PDF, ...OTHER_BUGS];
const THRESHOLD = 0.6; // default DUPLICATE_THRESHOLD in config.js

test('draft from T1 picks up title, steps, environment and severity', () => {
  assert.equal(draft1.title, 'Export to PDF crashes on monthly report');
  assert.ok(draft1.stepsToReproduce.some((s) => /click Export > PDF/.test(s)), JSON.stringify(draft1.stepsToReproduce));
  assert.match(draft1.environment, /Chrome 130/);
  assert.match(draft1.environment, /Windows 11/);
  assert.equal(draft1.severity, 'High');
  assert.match(draft1.actual, /white|nothing downloads/);
});

test('draft from T2 captures the quoted error and asks for nothing it already has', () => {
  const d = draftBugFromText(T2);
  assert.match(d.actual, /Something went wrong/);
  assert.match(d.environment, /Edge/);
  assert.ok(!d.missingInfo.includes('Exact error message or a screenshot'));
});

test('draft asks the customer for missing information', () => {
  const d = draftBugFromText({ key: 'X-1', summary: 'URGENT: app broken!!', reporterName: 'Sam Lee', description: 'It is broken.' });
  assert.equal(d.title, 'App broken');
  assert.ok(d.missingInfo.length >= 2);
  assert.match(d.customerQuestion, /^Hi Sam/);
});

for (const t of [T2, T3]) {
  test(`${t.key} is matched to the PDF bug above the threshold`, () => {
    const ranked = rankDuplicatesByText(t, CANDIDATES);
    console.log(t.key, ranked.map((r) => `${r.key}=${r.confidence}`).join(' '));
    assert.equal(ranked[0]?.key, 'PLAT-1');
    assert.ok(ranked[0].confidence >= THRESHOLD, `confidence ${ranked[0].confidence}`);
    for (const r of ranked.slice(1)) assert.ok(r.confidence < THRESHOLD, `${r.key} scored ${r.confidence}`);
  });
}

test('whichever PDF ticket is escalated first, the other two match it', () => {
  for (const first of [T1, T2, T3]) {
    const d = draftBugFromText(first);
    const bug = { key: 'PLAT-9', summary: d.title, description: adfToText(buildBugDescription(d, first)), status: 'To Do' };
    for (const t of [T1, T2, T3].filter((x) => x !== first)) {
      const ranked = rankDuplicatesByText(t, [bug, ...OTHER_BUGS]);
      console.log(`first=${first.key} check=${t.key}`, ranked.map((r) => `${r.key}=${r.confidence}`).join(' '));
      assert.equal(ranked[0]?.key, 'PLAT-9');
      assert.ok(ranked[0].confidence >= THRESHOLD, `${t.key} vs bug from ${first.key}: ${ranked[0].confidence}`);
      assert.ok(!ranked.slice(1).some((r) => r.confidence >= THRESHOLD));
    }
  }
});

test('unrelated tickets are not matched to anything above the threshold', () => {
  for (const t of [T_TZ, { key: 'ITS-6269', summary: 'How do I change my password?', description: 'Hi, my password expires in 3 days. Where do I change it? Thanks!' }]) {
    const ranked = rankDuplicatesByText(t, CANDIDATES);
    console.log(t.key, ranked.map((r) => `${r.key}=${r.confidence}`).join(' '));
    assert.ok(!ranked.some((r) => r.confidence >= THRESHOLD), JSON.stringify(ranked));
  }
});

test('environment extraction keeps the most specific form', () => {
  assert.deepEqual(extractEnvironment("I'm on a MacBook using Safari 18"), ['Safari 18', 'MacBook']);
});

test('severity rules', () => {
  assert.equal(guessSeverity('We lost all data after the update').severity, 'Critical');
  assert.equal(guessSeverity('The button colour is slightly off').severity, 'Low');
  assert.equal(guessSeverity('The chart legend overlaps').severity, 'Medium');
});

test('summary across the three PDF tickets lists environments and errors', () => {
  const s = summariseReportsFromText([T1, T2, T3]);
  assert.ok(s.environments.length >= 3, JSON.stringify(s.environments));
  assert.ok(s.errorMessages.some((e) => /Something went wrong/.test(e)));
  assert.ok(s.likelyReproSteps.length > 0);
});

test('fix message is friendly and has no internal keys', () => {
  const msg = fixMessageTemplate({ fixVersions: ['2.4'] }, T2);
  assert.match(msg, /^Hi Mitch/);
  assert.match(msg, /version 2\.4/);
  assert.doesNotMatch(msg, /PLAT-|ITS-/);
});

test('cleanTitle strips noise', () => {
  assert.equal(cleanTitle('Help: printer not working!!!'), 'Printer not working');
});
