import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountImpact, accountsLabel, urgentSla, slaRisk, slaFactor, slaLabel, formatDuration, sentMessages, logSent, valueStats } from '../src/lib/impact.js';
import { painScore } from '../src/lib/heuristics.js';

const tickets = [
  { key: 'ITS-1', reporterAccountId: 'alana' },
  { key: 'ITS-2', reporterAccountId: 'mitch' },
  { key: 'ITS-3', reporterAccountId: 'ada' },
  { key: 'ITS-4', reporterAccountId: 'alana' }, // same customer again
];
const orgs = { 'ITS-1': ['Bancly Inc'], 'ITS-2': ['Campbell Lake Freight Inc'], 'ITS-4': ['Bancly Inc'] };

test('key accounts weigh more; a customer counts once with their heaviest account', () => {
  const r = accountImpact(tickets, orgs, [{ name: 'bancly inc', weight: 3 }]);
  assert.equal(r.customersWaiting, 3);
  assert.equal(r.weightedWaiting, 3 + 1 + 1);
  assert.deepEqual(r.keyAccounts, ['Bancly Inc']);
  assert.equal(r.accounts[0].name, 'Bancly Inc');
  assert.equal(r.accounts[0].tickets, 2);
  assert.equal(r.ticketsWithoutAccount, 1);
  assert.equal(accountsLabel(r.accounts), 'Bancly Inc (×3), Campbell Lake Freight Inc');
});

test('notified customers and done bugs are not waiting', () => {
  const told = tickets.map((t) => (t.key === 'ITS-1' || t.key === 'ITS-4' ? { ...t, notifiedAt: '2026-12-01' } : t));
  assert.equal(accountImpact(told, orgs, [{ name: 'Bancly Inc', weight: 3 }]).weightedWaiting, 2);
  assert.equal(accountImpact(tickets, orgs, [], { waitingOnly: false }).customersWaiting, 0);
});

test('without organizations everything still works with weight 1', () => {
  const r = accountImpact(tickets, {}, [{ name: 'Bancly Inc', weight: 3 }]);
  assert.equal(r.weightedWaiting, 3);
  assert.deepEqual(r.accounts, []);
  assert.equal(accountsLabel(r.accounts), '');
});

const cycle = (name, millis, extra = {}) => ({
  name,
  ongoingCycle: { breached: false, paused: false, remainingTime: { millis, friendly: formatDuration(millis) }, ...extra },
});

test('the most urgent running SLA clock wins; paused and finished clocks are ignored', () => {
  const values = [
    cycle('Time to resolution', 3 * 3600e3),
    cycle('Time to first response', 1 * 3600e3 + 18 * 60e3),
    cycle('Paused clock', 60e3, { paused: true }),
    { name: 'Finished', ongoingCycle: null, completedCycles: [{ breached: true }] },
  ];
  const c = urgentSla(values);
  assert.equal(c.name, 'Time to first response');
  assert.equal(c.breached, false);
  assert.equal(c.friendly, '1h 18m');
  assert.equal(urgentSla([]), null);
});

test('breached clocks come first and raise the pain score most', () => {
  const risk = slaRisk({
    'ITS-1': urgentSla([cycle('Time to resolution', 2 * 3600e3)]),
    'ITS-2': urgentSla([cycle('Time to resolution', -600e3, { breached: true })]),
    'ITS-3': urgentSla([cycle('Time to resolution', 30 * 3600e3)]),
    'ITS-4': null,
  });
  assert.equal(risk.breached, 1);
  assert.equal(risk.atRisk, 1);
  assert.equal(risk.soonest.ticketKey, 'ITS-2');
  assert.equal(slaLabel(risk.soonest), 'ITS-2: Time to resolution breached');
  assert.equal(slaFactor(risk), 1.5);
  assert.equal(slaFactor({ breached: 0, atRisk: 2 }), 1.25);
  assert.equal(slaFactor(null), 1);
  const base = painScore({ customersWaiting: 2, waitingDays: 3, priority: 'High' });
  assert.equal(painScore({ customersWaiting: 2, waitingDays: 3, priority: 'High', slaFactor: 1.5 }), Math.round(base * 1.5 * 10) / 10);
});

test('durations read like JSM', () => {
  assert.equal(formatDuration(90 * 60e3), '1h 30m');
  assert.equal(formatDuration(60 * 60e3), '1h');
  assert.equal(formatDuration(5 * 60e3), '5m');
  assert.equal(formatDuration(2.5 * 86400e3), '2d 12h');
});

test('message log: old tickets are reconstructed, new messages appended', () => {
  const old = { lastUpdate: 'started', lastUpdateAt: '2026-12-01T10:00:00Z', notifiedAt: '2026-12-03T10:00:00Z' };
  assert.equal(sentMessages(old).length, 2);
  logSent(old, 'reopened', '2026-12-05T10:00:00Z');
  assert.deepEqual(old.sent.map((m) => m.kind), ['started', 'fixed', 'reopened']);
  assert.equal(sentMessages({}).length, 0);
});

test('value stats: duplicates, messages, time saved, wait and fixes that held', () => {
  const now = new Date('2026-12-17T12:00:00Z');
  const bugs = [
    {
      bugKey: 'PLAT-1',
      statusCategory: 'done',
      record: {
        fixedAt: '2026-11-01T00:00:00Z', // older than the 30-day window: held
        tickets: [
          { key: 'ITS-1', created: '2026-10-28T00:00:00Z', linkedAt: '2026-10-28T00:00:00Z', sent: [{ kind: 'started', at: '2026-10-29T00:00:00Z' }, { kind: 'fixed', at: '2026-11-01T00:00:00Z' }], notifiedAt: '2026-11-01T00:00:00Z' },
          { key: 'ITS-2', created: '2026-10-30T00:00:00Z', linkedAt: '2026-10-30T00:00:00Z', sent: [{ kind: 'fixed', at: '2026-11-01T00:00:00Z' }], notifiedAt: '2026-11-01T00:00:00Z' },
        ],
      },
    },
    {
      bugKey: 'PLAT-2',
      statusCategory: 'indeterminate',
      record: {
        previousFixes: [{ fixedAt: '2026-12-05T00:00:00Z' }],
        tickets: [{ key: 'ITS-3', linkedAt: '2026-12-15T00:00:00Z', sent: [{ kind: 'reopened', at: '2026-12-16T00:00:00Z' }] }],
      },
    },
  ];
  const v = valueStats(bugs, { now });
  assert.equal(v.ticketsLinked, 3);
  assert.equal(v.duplicatesCaught, 1);
  assert.deepEqual(v.messages, { progress: 1, fixed: 2, reopened: 1, total: 4 });
  assert.equal(v.minutesSaved, 4 * 5 + 1 * 10);
  assert.equal(v.hoursSaved, 0.5);
  assert.equal(v.avgDaysToTellFixed, 3); // 4 days and 2 days
  assert.deepEqual(v.fixes, { held: 1, watching: 0, regressed: 1 });
  assert.equal(v.weekly.length, 16); // 8 weeks x 2 series
  const thisWeek = v.weekly.slice(-2);
  assert.deepEqual(thisWeek.map((w) => [w.week, w.series, w.value]), [['Dec 14', 'Reported', 1], ['Dec 14', 'Told automatically', 1]]);
});
