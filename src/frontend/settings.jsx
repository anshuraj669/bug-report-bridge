// Settings page (Jira admin): projects, features, thresholds and the messages customers get.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Text,
  TextArea,
  Textfield,
  Toggle,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { renderTemplate } from '../lib/heuristics';

async function call(name, payload = {}) {
  const res = await invoke(name, payload);
  if (!res?.ok) throw new Error(res?.error || 'Something went wrong');
  return res.data;
}

const card = xcss({ padding: 'space.200', borderRadius: 'border.radius', borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid' });

function Section({ title, description, children }) {
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Stack space="space.050">
          <Heading as="h4">{title}</Heading>
          {description && <Text size="small">{description}</Text>}
        </Stack>
        {children}
      </Stack>
    </Box>
  );
}

const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'].map((p) => ({ label: p, value: p }));
const opt = (p) => (p ? { label: `${p.name} (${p.key})`, value: p.key } : null);

const TEMPLATE_INFO = {
  fixed: ['Bug is fixed', 'Posted on every linked ticket when the bug moves to Done.'],
  fixedAgain: ['Fixed after a regression', 'Instead of the above, for customers who reported the problem came back.'],
  started: ['Work started', 'When the bug moves to In Progress (if progress updates are on).'],
  fixReady: ['Fix being checked', 'When the bug moves to review / testing / QA, or a fix summary is reported.'],
  reopened: ['Reopened', 'When the bug is reopened because the fix did not hold.'],
};
const SAMPLE = { name: 'Alana', summary: 'PDF export times out for large reports', version: ' in version 2.4.1', whatChanged: 'What changed: Large reports now export in a few seconds.' };

function ToggleRow({ id, label, help, value, onChange }) {
  return (
    <Inline space="space.100" alignBlock="start">
      <Toggle id={id} isChecked={!!value} onChange={() => onChange(!value)} />
      <Stack space="space.0">
        <Label labelFor={id}>{label}</Label>
        {help && <HelperMessage>{help}</HelperMessage>}
      </Stack>
    </Inline>
  );
}

function App() {
  const [info, setInfo] = useState(null);
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [problems, setProblems] = useState([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const data = await call('getSettings');
      setInfo(data);
      setS({ ...data.settings, templates: { ...data.settings.templates } });
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  if (error) {
    return (
      <SectionMessage appearance="error" title="Settings unavailable">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!s) return <Spinner label="Loading settings" />;

  const set = (k, v) => {
    setSaved(false);
    setS({ ...s, [k]: v });
  };
  const software = info.projects.software;
  const desks = info.projects.serviceDesks;
  const findProject = (list, key) => list.find((p) => p.key === key) || (key ? { key, name: key } : null);

  const save = async () => {
    setBusy(true);
    setProblems([]);
    setSaved(false);
    try {
      const r = await call('saveSettings', { settings: s });
      if (r.saved) {
        setSaved(true);
        await load();
      } else setProblems(r.problems);
    } catch (e) {
      setProblems([e.message]);
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    setBusy(true);
    try {
      await call('resetSettings');
      await load();
      setSaved(true);
    } catch (e) {
      setProblems([e.message]);
    } finally {
      setBusy(false);
    }
  };

  const orgs = s.orgWeights || [];
  const setOrg = (i, field, value) => set('orgWeights', orgs.map((r, j) => (j === i ? { ...r, [field]: value } : r)));
  const orgOptions = (info.organizations || []).map((name) => ({ label: name, value: name }));
  const map = s.projectMap || [];
  const setRow = (i, field, value) => set('projectMap', map.map((r, j) => (j === i ? { ...r, [field]: value } : r)));

  return (
    <Stack space="space.250">
      <Stack space="space.050">
        <Heading as="h2">Bug Report Bridge settings</Heading>
        <Text>Changes apply within a minute. Customers only see the messages below; nothing else is shared with them.</Text>
      </Stack>

      <Section title="Projects" description="Where bugs from support go. Map a service desk to its own dev project if teams are split.">
        <Stack space="space.050">
          <Label labelFor="dev">Default dev project</Label>
          <Select id="dev" options={software.map(opt)} value={opt(findProject(software, s.devProjectKey))} onChange={(v) => set('devProjectKey', v?.value)} />
        </Stack>
        <Stack space="space.050">
          <Label labelFor="type">Bug issue type</Label>
          <Textfield id="type" value={s.bugIssueType} onChange={(e) => set('bugIssueType', e.target.value)} />
        </Stack>
        <Stack space="space.100">
          <Strong>Service desk → dev project</Strong>
          {map.map((row, i) => (
            <Inline key={i} space="space.100" alignBlock="center" shouldWrap>
              <Box xcss={xcss({ minWidth: '220px' })}>
                <Select placeholder="Service desk" options={desks.map(opt)} value={opt(findProject(desks, row.serviceDesk))} onChange={(v) => setRow(i, 'serviceDesk', v?.value)} />
              </Box>
              <Text>→</Text>
              <Box xcss={xcss({ minWidth: '220px' })}>
                <Select placeholder="Dev project" options={software.map(opt)} value={opt(findProject(software, row.devProject))} onChange={(v) => setRow(i, 'devProject', v?.value)} />
              </Box>
              <Button appearance="subtle" onClick={() => set('projectMap', map.filter((_, j) => j !== i))}>
                Remove
              </Button>
            </Inline>
          ))}
          <Inline>
            <Button onClick={() => set('projectMap', [...map, { serviceDesk: '', devProject: '' }])}>Add mapping</Button>
          </Inline>
        </Stack>
      </Section>

      <Section title="Features">
        <ToggleRow id="auto" label="Tell customers automatically when the bug is Done" value={s.autoNotifyOnDone} onChange={(v) => set('autoNotifyOnDone', v)} help='Off: use "Notify customers now" in the bug panel.' />
        <ToggleRow id="progress" label="Progress updates" value={s.progressUpdates} onChange={(v) => set('progressUpdates', v)} help='"Work started" and "fix being checked" messages to waiting customers.' />
        <ToggleRow id="regression" label="Regression watch" value={s.regressionWatch} onChange={(v) => set('regressionWatch', v)} help="Flag new matching tickets and 'still broken' replies after a fix." />
        <ToggleRow id="portal" label="Show fix status in the help center" value={s.portalStatus} onChange={(v) => set('portalStatus', v)} help="Customers see the stage of the fix on their request." />
        <ToggleRow id="twg" label="Use Teamwork Graph" value={s.useTeamworkGraph} onChange={(v) => set('useTeamworkGraph', v)} help="Experts, pull requests and fix progress. Off: Jira data only." />
        <ToggleRow id="sla" label="SLA awareness" value={s.slaAwareness} onChange={(v) => set('slaAwareness', v)} help="Show SLA time left on waiting tickets and rank bugs about to breach higher." />
      </Section>

      <Section
        title="Key accounts"
        description="Customers in these JSM organizations count more when ranking bugs. Weight 3 means one of their customers waiting counts like three."
      >
        {!orgOptions.length && <Text>No organizations found on support tickets yet. Add customers to organizations in your service desk, and they appear here once they raise a request.</Text>}
        {orgs.map((row, i) => (
          <Inline key={i} space="space.100" alignBlock="center" shouldWrap>
            <Box xcss={xcss({ minWidth: '260px' })}>
              <Select
                placeholder="Organization"
                options={orgOptions}
                value={row.name ? { label: row.name, value: row.name } : null}
                onChange={(v) => setOrg(i, 'name', v?.value || '')}
              />
            </Box>
            <Box xcss={xcss({ width: '90px' })}>
              <Textfield aria-label="Weight" type="number" value={String(row.weight ?? '')} onChange={(e) => setOrg(i, 'weight', Number(e.target.value))} />
            </Box>
            <Text size="small">× weight</Text>
            <Button appearance="subtle" onClick={() => set('orgWeights', orgs.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </Inline>
        ))}
        {orgOptions.length > 0 && (
          <Inline>
            <Button onClick={() => set('orgWeights', [...orgs, { name: '', weight: 3 }])}>Add key account</Button>
          </Inline>
        )}
      </Section>

      <Section title="Rules">
        <Inline space="space.200" shouldWrap>
          <Stack space="space.050">
            <Label labelFor="dup">Duplicate match (%)</Label>
            <Textfield id="dup" type="number" value={String(Math.round(s.duplicateThreshold * 100))} onChange={(e) => set('duplicateThreshold', Number(e.target.value) / 100)} />
            <HelperMessage>30 to 95. Lower finds more, with more false matches.</HelperMessage>
          </Stack>
          <Stack space="space.050">
            <Label labelFor="bump">Raise priority at (tickets)</Label>
            <Textfield id="bump" type="number" value={String(s.priorityBumpAt)} onChange={(e) => set('priorityBumpAt', Number(e.target.value))} />
            <HelperMessage>0 turns it off.</HelperMessage>
          </Stack>
          <Stack space="space.050">
            <Label labelFor="bumpTo">Raise priority to</Label>
            <Select id="bumpTo" options={PRIORITIES} value={PRIORITIES.find((p) => p.value === s.priorityBumpTo)} onChange={(v) => set('priorityBumpTo', v?.value)} />
          </Stack>
        </Inline>
        <Inline space="space.200" shouldWrap>
          <Stack space="space.050">
            <Label labelFor="window">Watch fixes for (days)</Label>
            <Textfield id="window" type="number" value={String(s.regressionWindowDays)} onChange={(e) => set('regressionWindowDays', Number(e.target.value))} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="regThr">Regression match (%)</Label>
            <Textfield id="regThr" type="number" value={String(Math.round(s.regressionThreshold * 100))} onChange={(e) => set('regressionThreshold', Number(e.target.value) / 100)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="trans">Ticket transition after "fixed"</Label>
            <Textfield id="trans" value={s.notifyTransitionName} onChange={(e) => set('notifyTransitionName', e.target.value)} />
            <HelperMessage>Part of the transition name, e.g. "waiting for customer". Empty: don't move the ticket.</HelperMessage>
          </Stack>
        </Inline>
      </Section>

      <Section title="Messages to customers" description="Leave a box empty to use the default. Placeholders are filled in for each customer.">
        {Object.entries(TEMPLATE_INFO).map(([k, [title, help]]) => {
          const text = s.templates[k] || '';
          const preview = renderTemplate(text || info.defaultTemplates[k], SAMPLE);
          return (
            <Stack key={k} space="space.075">
              <Inline space="space.100" alignBlock="center">
                <Label labelFor={`t-${k}`}>{title}</Label>
                {text ? <Lozenge appearance="inprogress">Custom</Lozenge> : <Lozenge>Default</Lozenge>}
              </Inline>
              <HelperMessage>{`${help} Placeholders: ${info.placeholders[k].map((p) => `{${p}}`).join(' ')}`}</HelperMessage>
              <TextArea id={`t-${k}`} placeholder={info.defaultTemplates[k]} value={text} onChange={(e) => set('templates', { ...s.templates, [k]: e.target.value })} />
              <Text size="small">
                <Strong>Preview:</Strong> {preview}
              </Text>
            </Stack>
          );
        })}
      </Section>

      {problems.length > 0 && (
        <SectionMessage appearance="error" title="Not saved">
          <Stack space="space.050">
            {problems.map((p) => (
              <Text key={p}>{p}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={save} isDisabled={busy}>
          Save settings
        </Button>
        <Button appearance="subtle" onClick={reset} isDisabled={busy}>
          Reset to defaults
        </Button>
        {busy && <Spinner size="small" label="Saving" />}
        {saved && <Lozenge appearance="success">Saved</Lozenge>}
      </Inline>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
