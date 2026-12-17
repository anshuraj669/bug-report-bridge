// Business impact: which customer accounts a bug hurts, how close their SLAs are to breaching,
// and what the app has saved the support team. Pure functions, no Forge imports (unit tested).

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/* ------------------------------------------------------------------ */
/* Accounts (JSM organizations)                                        */
/* ------------------------------------------------------------------ */

/** Weight of an organization from the admin's list (case-insensitive), 1 if not listed. */
function weightLookup(weights = []) {
  const map = new Map(weights.map((w) => [String(w.name).trim().toLowerCase(), Number(w.weight) || 1]));
  return (name) => map.get(String(name).trim().toLowerCase()) ?? 1;
}

/**
 * Which accounts are affected by a bug, and how much its waiting customers weigh.
 * tickets: bug record entries; orgsByTicket: { 'ITS-1': ['Acme'] }; weights: [{ name, weight }].
 * A customer counts once, with the weight of their heaviest organization (1 without one).
 * Pass waitingOnly=false when the bug is Done (nobody is waiting any more).
 */
export function accountImpact(tickets = [], orgsByTicket = {}, weights = [], { waitingOnly = true } = {}) {
  const weightOf = weightLookup(weights);
  const accounts = new Map();
  const customers = new Map();
  let withoutAccount = 0;

  for (const t of tickets) {
    const orgs = [...new Set(orgsByTicket[t.key] || [])];
    const waiting = waitingOnly && !t.notifiedAt;
    const weight = Math.max(1, ...orgs.map(weightOf));
    const id = t.reporterAccountId || t.reporterName || t.key;
    const c = customers.get(id) || { weight: 1, waiting: false };
    c.weight = Math.max(c.weight, weight);
    c.waiting = c.waiting || waiting;
    customers.set(id, c);
    if (!orgs.length) withoutAccount += 1;
    for (const name of orgs) {
      const a = accounts.get(name) || { name, weight: weightOf(name), tickets: 0, waiting: 0 };
      a.tickets += 1;
      if (waiting) a.waiting += 1;
      accounts.set(name, a);
    }
  }

  const list = [...accounts.values()].sort((a, b) => b.weight - a.weight || b.tickets - a.tickets || a.name.localeCompare(b.name));
  const waitingCustomers = [...customers.values()].filter((c) => c.waiting);
  return {
    accounts: list,
    keyAccounts: list.filter((a) => a.weight > 1).map((a) => a.name),
    customersWaiting: waitingCustomers.length,
    weightedWaiting: waitingCustomers.reduce((n, c) => n + c.weight, 0),
    ticketsWithoutAccount: withoutAccount,
  };
}

/** "Bancly Inc (×3), Campbell Lake Freight Inc" */
export function accountsLabel(accounts = [], max = 3) {
  if (!accounts.length) return '';
  const names = accounts.slice(0, max).map((a) => (a.weight > 1 ? `${a.name} (×${a.weight})` : a.name));
  const more = accounts.length - max;
  return more > 0 ? `${names.join(', ')} and ${more} more` : names.join(', ');
}

/* ------------------------------------------------------------------ */
/* SLAs                                                                */
/* ------------------------------------------------------------------ */

// A running SLA clock with less than this left is "at risk".
export const SLA_AT_RISK_MS = 4 * HOUR;

/**
 * The most urgent running SLA clock on one ticket, from JSM's /request/{key}/sla values.
 * Paused and finished clocks are ignored. Returns { name, breached, remainingMs, friendly } or null.
 */
export function urgentSla(values = [], now = new Date()) {
  let best = null;
  for (const s of values || []) {
    const c = s?.ongoingCycle;
    if (!c || c.paused) continue;
    let remainingMs = c.remainingTime?.millis;
    if (typeof remainingMs !== 'number' && c.breachTime?.epochMillis) remainingMs = c.breachTime.epochMillis - now.getTime();
    if (typeof remainingMs !== 'number') continue;
    const breached = !!c.breached || remainingMs < 0;
    const clock = { name: s.name, breached, remainingMs, friendly: c.remainingTime?.friendly || formatDuration(Math.abs(remainingMs)) };
    if (!best || slaOrder(clock, best) < 0) best = clock;
  }
  return best;
}

// Breached first (longest overdue first), then least time left.
function slaOrder(a, b) {
  if (a.breached !== b.breached) return a.breached ? -1 : 1;
  return a.remainingMs - b.remainingMs;
}

/**
 * SLA risk for a bug across its waiting tickets. clocksByTicket: { 'ITS-1': urgentSla(...) | null }.
 * Returns { breached, atRisk, soonest: { ticketKey, name, breached, remainingMs, friendly } | null }.
 */
export function slaRisk(clocksByTicket = {}) {
  const clocks = Object.entries(clocksByTicket)
    .filter(([, c]) => c)
    .map(([ticketKey, c]) => ({ ticketKey, ...c }))
    .sort(slaOrder);
  return {
    breached: clocks.filter((c) => c.breached).length,
    atRisk: clocks.filter((c) => !c.breached && c.remainingMs <= SLA_AT_RISK_MS).length,
    soonest: clocks[0] || null,
  };
}

/** Pain multiplier: support is about to breach (or has breached) an SLA because of this bug. */
export function slaFactor(risk) {
  if (risk?.breached) return 1.5;
  if (risk?.atRisk) return 1.25;
  return 1;
}

/** "ITS-6274: Time to resolution breaches in 1h 18m" / "... breached 2h ago" */
export function slaLabel(soonest) {
  if (!soonest) return '';
  return soonest.breached
    ? `${soonest.ticketKey}: ${soonest.name} breached`
    : `${soonest.ticketKey}: ${soonest.name} breaches in ${soonest.friendly}`;
}

/** 90 min -> "1h 30m"; 2.5 days -> "2d 12h". */
export function formatDuration(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return min ? `${h}h ${min}m` : `${h}h`;
  return `${min}m`;
}

/* ------------------------------------------------------------------ */
/* What the app has done for the team                                  */
/* ------------------------------------------------------------------ */

// Conservative estimates of support time saved, shown next to the number so buyers can judge.
export const MINUTES_PER_MESSAGE = 5; // write and post one customer update by hand
export const MINUTES_PER_DUPLICATE = 10; // find the existing bug and link a repeat report by hand

/**
 * Automated messages sent to a ticket: [{ kind: 'started'|'fix-ready'|'fixed'|'reopened', at }].
 * Tickets from before the log existed are reconstructed from their state.
 */
export function sentMessages(t = {}) {
  if (Array.isArray(t.sent)) return t.sent;
  const out = [];
  if (t.lastUpdate) out.push({ kind: t.lastUpdate, at: t.lastUpdateAt || null });
  if (t.previouslyNotifiedAt) out.push({ kind: 'fixed', at: t.previouslyNotifiedAt });
  if (t.notifiedAt) out.push({ kind: 'fixed', at: t.notifiedAt });
  return out;
}

/** Record an automated message on a ticket entry (mutates it). Keeps the last 20. */
export function logSent(t, kind, at) {
  t.sent = [...sentMessages(t), { kind, at }].slice(-20);
  return t;
}

function weekStart(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const weekLabel = (ms) => {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

/**
 * What the app has done, from the bug records: [{ bugKey, record, statusCategory }].
 * Returns totals plus a weekly series for a chart: [{ week, series, value }].
 */
export function valueStats(bugs = [], { now = new Date(), weeks = 8, windowDays = 30 } = {}) {
  let ticketsLinked = 0;
  let duplicatesCaught = 0;
  const messages = { progress: 0, fixed: 0, reopened: 0 };
  const waits = [];
  const fixes = { held: 0, watching: 0, regressed: 0 };
  const series = { Reported: new Map(), 'Told automatically': new Map() };
  const bump = (name, iso) => {
    if (!iso) return;
    const w = weekStart(iso);
    series[name].set(w, (series[name].get(w) || 0) + 1);
  };

  for (const { record, statusCategory } of bugs) {
    const tickets = record?.tickets || [];
    ticketsLinked += tickets.length;
    duplicatesCaught += Math.max(0, tickets.length - 1); // the first report created the bug
    for (const t of tickets) {
      bump('Reported', t.linkedAt);
      for (const m of sentMessages(t)) {
        if (m.kind === 'fixed') messages.fixed += 1;
        else if (m.kind === 'reopened') messages.reopened += 1;
        else messages.progress += 1;
        bump('Told automatically', m.at);
      }
      const told = t.notifiedAt || t.previouslyNotifiedAt;
      const from = t.created || t.linkedAt;
      if (told && from) waits.push((new Date(told) - new Date(from)) / DAY);
    }
    fixes.regressed += (record?.previousFixes || []).length;
    if (statusCategory === 'done' && record?.fixedAt && !(record.regressions || []).some((r) => !r.dismissed)) {
      if ((now - new Date(record.fixedAt)) / DAY >= windowDays) fixes.held += 1;
      else fixes.watching += 1;
    }
  }

  const sent = messages.progress + messages.fixed + messages.reopened;
  const minutesSaved = sent * MINUTES_PER_MESSAGE + duplicatesCaught * MINUTES_PER_DUPLICATE;

  const thisWeek = weekStart(now.toISOString());
  const weekly = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const w = thisWeek - i * 7 * DAY;
    for (const name of Object.keys(series)) weekly.push({ week: weekLabel(w), series: name, value: series[name].get(w) || 0 });
  }

  return {
    ticketsLinked,
    duplicatesCaught,
    messages: { ...messages, total: sent },
    minutesSaved,
    hoursSaved: Math.round((minutesSaved / 60) * 10) / 10,
    avgDaysToTellFixed: waits.length ? Math.round((waits.reduce((a, b) => a + b, 0) / waits.length) * 10) / 10 : null,
    fixes,
    weekly,
    assumptions: `${MINUTES_PER_MESSAGE} min per customer update written by hand, ${MINUTES_PER_DUPLICATE} min per repeat report found and linked by hand`,
  };
}
