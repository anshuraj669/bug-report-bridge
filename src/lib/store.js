// Ticket <-> bug mapping in Forge Key-Value Storage.
//   ticket:<TICKET-KEY> -> { bugKey, linkedAt, notifiedAt? }
//   bug:<BUG-KEY>       -> { tickets: [{ key, summary, reporterName, reporterAccountId, linkedAt, notifiedAt? }],
//                            priorityBumped?: boolean, lastNotifiedAt?: string, fixReport?,
//                            fixedAt?, regressions?: [signal], previousFixes?: [...] }
//   away:<accountId>    -> { until: 'YYYY-MM-DD', name, setBy, setAt }

import { kvs, WhereConditions } from '@forge/kvs';

const ticketKey = (k) => `ticket:${k}`;
const bugKey = (k) => `bug:${k}`;

export async function getTicketLink(ticket) {
  return (await kvs.get(ticketKey(ticket))) || null;
}

export async function getBugRecord(bug) {
  return (await kvs.get(bugKey(bug))) || { tickets: [] };
}

export async function saveBugRecord(bug, record) {
  await kvs.set(bugKey(bug), record);
}

/** Record that `ticket` is linked to `bug`. Returns the updated bug record. */
export async function recordLink(ticket, bug) {
  const now = new Date().toISOString();
  const record = await getBugRecord(bug);
  if (!record.tickets.some((t) => t.key === ticket.key)) {
    record.tickets.push({
      key: ticket.key,
      summary: ticket.summary,
      reporterName: ticket.reporterName,
      reporterAccountId: ticket.reporterAccountId,
      created: ticket.created,
      linkedAt: now,
    });
  }
  await kvs.set(bugKey(bug), record);
  await kvs.set(ticketKey(ticket.key), { bugKey: bug, linkedAt: now });
  return record;
}

/** All bug records: [{ bugKey, record }]. Paginates up to `max` entries. */
export async function listBugRecords(max = 500) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith('bug:')).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results) out.push({ bugKey: r.key.slice('bug:'.length), record: r.value });
    cursor = page.nextCursor;
  } while (cursor && out.length < max);
  return out;
}

export async function markTicketNotified(ticket, bug, when) {
  const link = (await getTicketLink(ticket)) || { bugKey: bug };
  await kvs.set(ticketKey(ticket), { ...link, notifiedAt: when });
}

/** The customer will be told again on the next fix (used when a fix didn't hold). */
export async function clearTicketNotified(ticket) {
  const link = await getTicketLink(ticket);
  if (!link) return;
  const { notifiedAt, ...rest } = link;
  await kvs.set(ticketKey(ticket), { ...rest, previouslyNotifiedAt: notifiedAt || null });
}

/* People marked away (holiday, leave). Used for knowledge-risk warnings. */

export async function getAway(accountIds) {
  const out = {};
  await Promise.all(
    [...new Set(accountIds)].map(async (id) => {
      const v = await kvs.get(`away:${id}`);
      if (v) out[id] = v;
    })
  );
  return out;
}

export async function setAway(accountId, value) {
  if (value) await kvs.set(`away:${accountId}`, value);
  else await kvs.delete(`away:${accountId}`);
}

/* Regression watch signals on a bug: a customer said it's still broken, or a new ticket matches it. */

export async function addRegressionSignal(bug, signal) {
  const record = await getBugRecord(bug);
  record.regressions = record.regressions || [];
  const existing = record.regressions.find((r) => r.ticketKey === signal.ticketKey && r.source === signal.source);
  if (existing) return { record, added: false };
  record.regressions.push({ ...signal, detectedAt: new Date().toISOString() });
  await kvs.set(bugKey(bug), record);
  return { record, added: true };
}
