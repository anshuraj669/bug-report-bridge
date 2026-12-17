// Customer-pain dashboard: a project page that answers "what should we fix next?"
// by how many customers are waiting and for how long, plus regressions and fixes under watch.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  BarChart,
  Box,
  Button,
  DonutChart,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

async function call(name, payload = {}) {
  const res = await invoke(name, payload);
  if (!res?.ok) throw new Error(res?.error || 'Something went wrong');
  return res.data;
}

const tile = xcss({
  padding: 'space.150',
  borderRadius: 'border.radius',
  backgroundColor: 'color.background.neutral',
  minWidth: '140px',
});

function Stat({ label, value, appearance }) {
  return (
    <Box xcss={tile}>
      <Stack space="space.050">
        <Heading as="h2">{String(value)}</Heading>
        <Inline space="space.050" alignBlock="center">
          {appearance ? <Lozenge appearance={appearance}>{label}</Lozenge> : <Text size="small">{label}</Text>}
        </Inline>
      </Stack>
    </Box>
  );
}

const statusAppearance = (cat) => (cat === 'done' ? 'success' : cat === 'indeterminate' ? 'inprogress' : 'default');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString() : '-');
const updateLabel = { started: 'Told: work started', 'fix-ready': 'Told: fix being checked' };

const bugLink = (key) => (
  <Link href={`/browse/${key}`} openNewTab>
    {key}
  </Link>
);

function SlaCell({ sla }) {
  if (!sla?.soonest) return <Text size="small">-</Text>;
  if (sla.breached) return <Lozenge appearance="removed">{`${sla.breached} breached`}</Lozenge>;
  const left = sla.soonest.friendly;
  return sla.atRisk ? <Lozenge appearance="moved">{`${left} left`}</Lozenge> : <Text size="small">{`${left} left`}</Text>;
}

// What the app has done: the numbers a support lead shows their manager.
function ValuePanel({ value }) {
  if (!value?.ticketsLinked) return null;
  const fixes = [
    { label: 'Held', value: value.fixes.held },
    { label: 'Under watch', value: value.fixes.watching },
    { label: "Didn't hold", value: value.fixes.regressed },
  ].filter((f) => f.value > 0);
  return (
    <Stack space="space.150">
      <Heading as="h4">What Bug Report Bridge has done</Heading>
      <Inline space="space.150" shouldWrap>
        <Stat label="repeat reports linked, not re-triaged" value={value.duplicatesCaught} />
        <Stat label="customer updates sent automatically" value={value.messages.total} />
        <Stat label="hours of support time saved (est.)" value={value.hoursSaved} />
        <Stat label="avg days until a customer heard it's fixed" value={value.avgDaysToTellFixed ?? '-'} />
      </Inline>
      <Text size="small">{`Estimate assumes ${value.assumptions}. Updates: ${value.messages.progress} progress, ${value.messages.fixed} "it's fixed", ${value.messages.reopened} "it's back, we're on it".`}</Text>
      <Inline space="space.200" shouldWrap>
        <Box xcss={xcss({ minWidth: '420px', flexGrow: 2 })}>
          <BarChart
            data={value.weekly}
            xAccessor="week"
            yAccessor="value"
            colorAccessor="series"
            title="Customer reports vs. automatic updates"
            subtitle="Per week, last 8 weeks"
            height={280}
          />
        </Box>
        {fixes.length > 0 && (
          <Box xcss={xcss({ minWidth: '260px', flexGrow: 1 })}>
            <DonutChart
              data={fixes}
              colorAccessor="label"
              labelAccessor="label"
              valueAccessor="value"
              title="Did the fixes hold?"
              height={280}
            />
          </Box>
        )}
      </Inline>
    </Stack>
  );
}

function FixNextTable({ rows }) {
  const head = {
    cells: [
      { key: 'rank', content: '#' },
      { key: 'bug', content: 'Bug' },
      { key: 'waiting', content: 'Customers waiting' },
      { key: 'accounts', content: 'Accounts' },
      { key: 'sla', content: 'SLA' },
      { key: 'days', content: 'Waiting for' },
      { key: 'status', content: 'Status' },
      { key: 'owner', content: 'Owner' },
      { key: 'told', content: 'Customers told' },
      { key: 'pain', content: 'Pain' },
    ],
  };
  const body = rows.map((r, i) => ({
    key: r.bugKey,
    cells: [
      { key: 'rank', content: <Text>{String(i + 1)}</Text> },
      {
        key: 'bug',
        content: (
          <Stack space="space.025">
            <Inline space="space.075" alignBlock="center" shouldWrap>
              {bugLink(r.bugKey)}
              {r.reopenedBefore > 0 && <Lozenge appearance="removed">Regression</Lozenge>}
            </Inline>
            <Text size="small">{r.summary}</Text>
          </Stack>
        ),
      },
      { key: 'waiting', content: <Strong>{`${r.customersWaiting} of ${r.customerCount}`}</Strong> },
      {
        key: 'accounts',
        content: r.accounts ? (
          <Stack space="space.025">
            {r.keyAccounts?.length > 0 && <Lozenge appearance="moved">Key account</Lozenge>}
            <Text size="small">{r.accounts}</Text>
          </Stack>
        ) : (
          <Text size="small">-</Text>
        ),
      },
      { key: 'sla', content: <SlaCell sla={r.sla} /> },
      { key: 'days', content: <Text>{r.customersWaiting ? plural(r.waitingDays, 'day') : '-'}</Text> },
      {
        key: 'status',
        content: (
          <Inline space="space.050" shouldWrap>
            <Lozenge appearance={statusAppearance(r.statusCategory)}>{r.status}</Lozenge>
            {r.priority && <Text size="small">{r.priority}</Text>}
          </Inline>
        ),
      },
      { key: 'owner', content: r.assignee ? <Text>{r.assignee}</Text> : <Lozenge appearance="moved">Unassigned</Lozenge> },
      {
        key: 'told',
        content: r.lastUpdate ? <Lozenge appearance="inprogress">{updateLabel[r.lastUpdate]}</Lozenge> : <Text size="small">Not yet</Text>,
      },
      { key: 'pain', content: <Strong>{String(r.pain)}</Strong> },
    ],
  }));
  return <DynamicTable head={head} rows={body} emptyView="No open bugs from support. Nice." />;
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await call('getDashboard'));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, []);

  if (error) {
    return (
      <SectionMessage appearance="error" title="Could not load the dashboard">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Loading customer pain" />;

  const { totals, fixNext, regressed, watching } = data;
  const top = fixNext[0];

  return (
    <Stack space="space.300">
      <Inline space="space.150" alignBlock="center" spread="space-between">
        <Stack space="space.050">
          <Heading as="h2">Customer pain</Heading>
          <Text size="small">
            {`Bugs escalated from support in ${data.devProjectKey}, ranked by customers still waiting (key accounts count more), how long they've waited, priority, SLA risk and regressions.`}
          </Text>
        </Stack>
        <Button onClick={load} isDisabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </Inline>

      {data.notADevProject && (
        <SectionMessage appearance="information" title="Not a dev project">
          <Text>{`This project isn't set up as a dev project in the Bug Report Bridge settings, so bugs from all dev projects (${data.devProjectKey}) are shown.`}</Text>
        </SectionMessage>
      )}

      <Inline space="space.150" shouldWrap>
        <Stat label="customers waiting" value={totals.customersWaiting} />
        <Stat label="open bugs" value={totals.openBugs} />
        <Stat label="longest wait (days)" value={totals.longestWaitDays} />
        <Stat label="unassigned" value={totals.unassigned} appearance={totals.unassigned ? 'moved' : undefined} />
        <Stat label="fixes that didn't hold" value={totals.regressions} appearance={totals.regressions ? 'removed' : undefined} />
        <Stat label="fixes under watch" value={totals.watching} appearance={totals.watching ? 'inprogress' : undefined} />
        <Stat label="key accounts waiting" value={totals.keyAccountsWaiting} appearance={totals.keyAccountsWaiting ? 'moved' : undefined} />
        <Stat
          label={totals.slaBreached ? 'SLAs breached' : 'SLAs at risk'}
          value={totals.slaBreached || totals.slaAtRisk}
          appearance={totals.slaBreached ? 'removed' : totals.slaAtRisk ? 'moved' : undefined}
        />
      </Inline>

      {top && top.customersWaiting > 0 && (
        <SectionMessage appearance="warning" title={`Fix next: ${top.bugKey}`}>
          <Text>
            {`${top.summary}: ${plural(top.customersWaiting, 'customer')} waiting for ${plural(top.waitingDays, 'day')}`}
            {top.assignee ? `, owned by ${top.assignee}.` : ', and nobody owns it yet. Open the bug to see who knows this area.'}
          </Text>
          {top.keyAccounts?.length > 0 && <Text>{`Key accounts: ${top.accounts}.`}</Text>}
          {top.sla?.soonest && <Text>{top.sla.breached ? `SLA breached: ${top.sla.label}.` : `SLA: ${top.sla.label}.`}</Text>}
        </SectionMessage>
      )}

      {regressed.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Fixes that may not have held</Heading>
          {regressed.map((r) => (
            <Inline key={r.bugKey} space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance="removed">{plural(r.regressions, 'report')}</Lozenge>
              {bugLink(r.bugKey)}
              <Text>{r.summary}</Text>
              <Text size="small">{`fixed ${fmtDate(r.fixedAt)} · open the bug to reopen it`}</Text>
            </Inline>
          ))}
        </Stack>
      )}

      <Stack space="space.100">
        <Heading as="h4">Fix next</Heading>
        <FixNextTable rows={fixNext} />
      </Stack>

      <ValuePanel value={data.value} />

      {watching.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Recently fixed, under watch</Heading>
          {watching.map((r) => (
            <Inline key={r.bugKey} space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance="success">Watching</Lozenge>
              {bugLink(r.bugKey)}
              <Text>{r.summary}</Text>
              <Text size="small">{`fixed ${fmtDate(r.fixedAt)} · ${plural(r.customerCount, 'customer')} told`}</Text>
            </Inline>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
