import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DatePicker,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  TextArea,
  Textfield,
  User,
} from '@forge/react';
import { invoke } from '@forge/bridge';

async function call(name, payload = {}) {
  const res = await invoke(name, payload);
  if (!res?.ok) throw new Error(res?.error || 'Something went wrong');
  return res.data;
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString() : '-');

const statusAppearance = (cat) =>
  cat === 'done' ? 'success' : cat === 'indeterminate' ? 'inprogress' : 'default';

function ErrorMessage({ error }) {
  if (!error) return null;
  return (
    <SectionMessage appearance="error" title="Error">
      <Text>{error}</Text>
    </SectionMessage>
  );
}

/* ------------------------------------------------------------------ */
/* Teamwork Graph: experts, related work, fix progress                 */
/* ------------------------------------------------------------------ */

const prAppearance = (s) => (s === 'MERGED' ? 'success' : s === 'DECLINED' ? 'removed' : 'inprogress');
const stageAppearance = (s) =>
  s === 'Released' || s === 'Done' ? 'success' : s === 'Not started' || s === 'Not escalated' ? 'default' : 'inprogress';

function useLoad(name) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    call(name)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [version]);
  return { data, error, reload: () => setVersion((v) => v + 1) };
}

const today = () => new Date().toISOString().slice(0, 10);
const riskAppearance = { high: 'error', medium: 'warning', low: 'success', unknown: 'information' };
const riskTitle = { high: 'High knowledge risk', medium: 'Knowledge risk', low: 'Knowledge is shared', unknown: 'No experts yet' };

/** Mark an expert away until a date, or back. Availability isn't in Jira, so the team records it here. */
function AwayControl({ expert, onChange }) {
  const [open, setOpen] = useState(false);
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const save = async (value) => {
    setBusy(true);
    setError(null);
    try {
      await call('setAway', { accountId: expert.accountId, until: value, name: expert.name });
      setOpen(false);
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (expert.awayUntil) {
    return (
      <Inline space="space.050" alignBlock="center">
        <Lozenge appearance="moved">{`Away until ${expert.awayUntil}`}</Lozenge>
        <Button spacing="compact" appearance="subtle" onClick={() => save(null)} isDisabled={busy}>
          Mark back
        </Button>
      </Inline>
    );
  }
  if (!open) {
    return (
      <Button spacing="compact" appearance="subtle" onClick={() => setOpen(true)}>
        Mark away
      </Button>
    );
  }
  return (
    <Inline space="space.050" alignBlock="center" shouldWrap>
      <DatePicker value={until} minDate={today()} onChange={(v) => setUntil(v)} />
      <Button spacing="compact" onClick={() => save(until)} isDisabled={busy || !until}>
        Save
      </Button>
      <Button spacing="compact" appearance="subtle" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      {error && <Text size="small">{error}</Text>}
    </Inline>
  );
}

/** Changes in the related area just before customers first reported the problem. */
function RecentChanges() {
  const { data, error } = useLoad('getRecentChanges');
  if (error) return <Text size="small">Recent changes unavailable: {error}</Text>;
  if (!data) return <Spinner size="small" label="Looking for recent changes" />;
  return (
    <Stack space="space.100">
      <Heading as="h5">What changed recently</Heading>
      <Text size="small">{`First customer report: ${fmtDate(data.firstReport)}. ${data.note}`}</Text>
      {data.suspects.map((c, i) => (
        <Inline key={i} space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={i === 0 ? 'removed' : 'default'}>{i === 0 ? 'Top suspect' : c.kind.replace(/-/g, ' ')}</Lozenge>
          {c.url ? (
            <Link href={c.url} openNewTab>
              {c.text}
            </Link>
          ) : (
            <Text>{c.text}</Text>
          )}
        </Inline>
      ))}
      <GraphNote status={data.teamworkGraph} />
    </Stack>
  );
}

function GraphNote({ status }) {
  if (!status?.note) return null;
  return <Text size="small">{status.note}</Text>;
}

function PullRequests({ prs }) {
  if (!prs?.length) return null;
  return (
    <Stack space="space.050">
      {prs.map((p) => (
        <Inline key={p.id + p.title} space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={prAppearance(p.status)}>{p.status}</Lozenge>
          {p.url ? <Link href={p.url} openNewTab>{p.title}</Link> : <Text>{p.title}</Text>}
          {p.author && <Text size="small">by {p.author}</Text>}
        </Inline>
      ))}
    </Stack>
  );
}

/** Fix progress for a bug, or for the bug a ticket was escalated to. */
function FixProgress() {
  const { data, error } = useLoad('getFixProgress');
  if (error) return <Text size="small">Fix progress unavailable: {error}</Text>;
  if (!data) return <Spinner size="small" label="Checking fix progress" />;
  if (!data.escalated) return null;
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Strong>Fix progress</Strong>
        <Lozenge appearance={stageAppearance(data.stage)}>{data.stage}</Lozenge>
        <Text>{data.detail}</Text>
      </Inline>
      {data.fixSummary && (
        <Text>
          <Strong>What changed:</Strong> {data.fixSummary}
        </Text>
      )}
      <PullRequests prs={data.pullRequests} />
      {data.deployments.map((d, i) => (
        <Text key={i}>{`Deployment: ${d.environment || d.name} (${String(d.state).toLowerCase()})`}</Text>
      ))}
      {data.linkedWork.length > 0 && (
        <Text>
          <Strong>Linked work:</Strong>{' '}
          {data.linkedWork.map((w) => `${w.key} ${w.summary} (${w.status})`).join(' · ')}
        </Text>
      )}
      <GraphNote status={data.teamworkGraph} />
    </Stack>
  );
}

/**
 * Who knows this area + related work. `onPick` turns each expert into a selectable choice
 * (support view, before the bug exists); `onAssign` assigns the current bug directly.
 */
function TeamContext({ picked, onPick, onAssign, assigned }) {
  const { data, error, reload } = useLoad('getTeamContext');
  if (error) return <Text size="small">Expert search unavailable: {error}</Text>;
  if (!data) return <Spinner size="small" label="Finding experts with Teamwork Graph" />;
  if (!data.experts.length && !data.relatedWork.length) {
    return <Text size="small">No related work found in the dev project.</Text>;
  }
  return (
    <Stack space="space.150">
      {data.knowledgeRisk && data.knowledgeRisk.level !== 'low' && (
        <SectionMessage appearance={riskAppearance[data.knowledgeRisk.level]} title={riskTitle[data.knowledgeRisk.level]}>
          <Text>{data.knowledgeRisk.message}</Text>
          {data.knowledgeRisk.backup && <Text size="small">{`Why ${data.knowledgeRisk.backup.name}: ${data.knowledgeRisk.backup.why}`}</Text>}
          {onAssign && data.knowledgeRisk.backup && (
            <Button
              spacing="compact"
              onClick={() => onAssign(data.knowledgeRisk.backup.accountId)}
              isDisabled={assigned === data.knowledgeRisk.backup.accountId}
            >
              {assigned === data.knowledgeRisk.backup.accountId ? 'Assigned to backup' : `Assign to ${data.knowledgeRisk.backup.name}`}
            </Button>
          )}
          {onPick && data.knowledgeRisk.backup && (
            <Button spacing="compact" onClick={() => onPick(data.knowledgeRisk.backup.accountId)}>
              {`Assign new bug to ${data.knowledgeRisk.backup.name}`}
            </Button>
          )}
        </SectionMessage>
      )}
      {data.experts.length > 0 && (
        <Stack space="space.100">
          <Heading as="h5">Who knows this area</Heading>
          {data.experts.map((e) => (
            <Stack key={e.accountId} space="space.050">
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <User accountId={e.accountId} />
                {(e.teams || []).map((t) => (
                  <Lozenge key={t.name}>{t.name}</Lozenge>
                ))}
                <AwayControl expert={e} onChange={reload} />
                {onPick && (
                  <Button
                    spacing="compact"
                    appearance={picked === e.accountId ? 'primary' : 'default'}
                    onClick={() => onPick(picked === e.accountId ? null : e.accountId)}
                  >
                    {picked === e.accountId ? 'Will assign' : 'Assign new bug'}
                  </Button>
                )}
                {onAssign && (
                  <Button spacing="compact" onClick={() => onAssign(e.accountId)} isDisabled={assigned === e.accountId}>
                    {assigned === e.accountId ? 'Assigned' : 'Assign'}
                  </Button>
                )}
              </Inline>
              <Text size="small">{e.reasons.join(' · ')}</Text>
            </Stack>
          ))}
        </Stack>
      )}
      {data.relatedWork.length > 0 && (
        <Stack space="space.050">
          <Heading as="h5">Related work</Heading>
          {data.relatedWork.map((w) => (
            <Stack key={w.key} space="space.025">
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance={statusAppearance(w.statusCategory)}>{w.status}</Lozenge>
                <Strong>{w.key}</Strong>
                <Text>{w.summary}</Text>
                <Text size="small">{`${Math.round(w.confidence * 100)}% similar${w.assignee ? ` · ${w.assignee}` : ''}`}</Text>
              </Inline>
              <PullRequests prs={w.pullRequests} />
            </Stack>
          ))}
        </Stack>
      )}
      <GraphNote status={data.teamworkGraph} />
    </Stack>
  );
}

/** The plain-language fix summary customers will get. Usually written by a coding agent via MCP. */
function FixSummaryEditor({ fixReport, reload }) {
  const [text, setText] = useState(fixReport?.customerSummary || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  const save = async (value) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await call('saveFixSummary', { customerSummary: value });
      setText(value);
      setSaved(true);
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.100">
      <Heading as="h5">What we'll tell customers</Heading>
      {fixReport ? (
        <Text size="small">
          {`Written by ${fixReport.source} on ${fmtDate(fixReport.reportedAt)}`}
          {fixReport.version ? ` · version ${fixReport.version}` : ''}
        </Text>
      ) : (
        <Text size="small">
          Optional. Describe what customers will notice; it's added to the "it's fixed" message. Coding agents can fill
          this in with the report-fix-ready MCP tool.
        </Text>
      )}
      {fixReport?.prUrl && (
        <Link href={fixReport.prUrl} openNewTab>
          Pull request
        </Link>
      )}
      <TextArea value={text} onChange={(e) => setText(e.target.value)} />
      <ErrorMessage error={error} />
      <Inline space="space.100" alignBlock="center">
        <Button onClick={() => save(text)} isDisabled={busy || !text.trim()}>
          Save
        </Button>
        {fixReport && (
          <Button appearance="subtle" onClick={() => save('')} isDisabled={busy}>
            Clear
          </Button>
        )}
        {saved && <Text size="small">Saved.</Text>}
        {busy && <Spinner size="small" label="Saving" />}
      </Inline>
    </Stack>
  );
}

/* ------------------------------------------------------------------ */
/* Regression watch: did the fix hold?                                 */
/* ------------------------------------------------------------------ */

const sourceLabel = (s) => (s.source === 'customer-reply' ? 'Customer replied' : `New ticket · ${Math.round(s.confidence * 100)}% match`);

function RegressionWatch({ onChanged }) {
  const { data, error, reload } = useLoad('getRegressionWatch');
  const [busy, setBusy] = useState(null);
  const [failure, setFailure] = useState(null);
  const [done, setDone] = useState(null);

  if (error) return <Text size="small">Regression watch unavailable: {error}</Text>;
  if (!data) return <Spinner size="small" label="Checking whether the fix held" />;

  const act = async (label, name, payload) => {
    setBusy(label);
    setFailure(null);
    try {
      const r = await call(name, payload);
      if (name === 'reopenAsRegression') setDone(r);
      reload();
      if (onChanged) await onChanged();
    } catch (e) {
      setFailure(e.message);
    } finally {
      setBusy(null);
    }
  };

  const previous = data.previousFixes?.length ? (
    <Text size="small">
      {data.previousFixes
        .map((f) => `Fixed ${fmtDate(f.fixedAt)}, reopened ${fmtDate(f.reopenedAt)} after ${f.reports} report(s)${f.whatChanged ? `: "${f.whatChanged}"` : ''}`)
        .join(' · ')}
    </Text>
  ) : null;

  if (done) {
    return (
      <SectionMessage appearance="information" title={`Reopened (${done.status})`}>
        <Text>
          {`${done.customersTold.length} customer(s) were told it is being looked at again`}
          {done.linked.length ? `; linked ${done.linked.join(', ')}` : ''}
          {'. They will be told automatically when it is Done again.'}
        </Text>
      </SectionMessage>
    );
  }

  if (data.state === 'regressed') {
    return (
      <SectionMessage appearance="error" title="Fix may not have held">
        <Stack space="space.100">
          <Text>{data.message}</Text>
          {data.signals.map((s) => (
            <Stack key={s.ticketKey + s.source} space="space.025">
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance="removed">{sourceLabel(s)}</Lozenge>
                <Strong>{s.ticketKey}</Strong>
                <Text>{s.reporterName || 'Customer'}</Text>
                <Text>{s.summary}</Text>
                <Button
                  spacing="compact"
                  appearance="subtle"
                  onClick={() => act(`dismiss-${s.ticketKey}`, 'dismissRegression', { ticketKey: s.ticketKey })}
                  isDisabled={!!busy}
                >
                  Not related
                </Button>
              </Inline>
              {s.excerpt && <Text size="small">{`"${s.excerpt}"`}</Text>}
            </Stack>
          ))}
          <Inline space="space.100" alignBlock="center">
            <Button appearance="danger" onClick={() => act('reopen', 'reopenAsRegression')} isDisabled={!!busy}>
              Reopen bug and tell these customers
            </Button>
            {busy && <Spinner size="small" label="Working" />}
          </Inline>
          <ErrorMessage error={failure} />
          {previous}
        </Stack>
      </SectionMessage>
    );
  }

  if (data.state === 'watching' || data.state === 'held') {
    return (
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center">
          <Strong>Regression watch</Strong>
          <Lozenge appearance={data.state === 'held' ? 'success' : 'inprogress'}>{data.state === 'held' ? 'Fix held' : 'Watching'}</Lozenge>
        </Inline>
        <Text size="small">{data.message}</Text>
        {previous}
      </Stack>
    );
  }
  return previous ? (
    <Stack space="space.050">
      <Strong>Earlier fixes that didn't hold</Strong>
      {previous}
    </Stack>
  ) : null;
}

/* ------------------------------------------------------------------ */
/* Support ticket view                                                 */
/* ------------------------------------------------------------------ */

function SupportView({ state, reload }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [title, setTitle] = useState('');
  const [question, setQuestion] = useState('');
  const [manualBugKey, setManualBugKey] = useState('');
  const [asked, setAsked] = useState(false);
  const [assignee, setAssignee] = useState(null);

  const run = async (label, fn) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  // Already escalated: show the linked bug.
  if (state.bug) {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="success" title="Escalated to development">
          <Inline space="space.100" alignBlock="center">
            <Strong>{state.bug.key}</Strong>
            <Text>{state.bug.summary}</Text>
            <Lozenge appearance={statusAppearance(state.bug.statusCategory)}>{state.bug.status}</Lozenge>
          </Inline>
          <Text>
            {state.link?.notifiedAt
              ? `Customer was notified of the fix on ${fmtDate(state.link.notifiedAt)}.`
              : 'The customer will be notified automatically when the bug is fixed.'}
          </Text>
        </SectionMessage>
        {state.regression && (
          <SectionMessage appearance="warning" title="Customer says it's still broken">
            <Text>
              {`Flagged on ${state.bug.key}: ${state.regression.reason} The dev team can reopen the bug from its Bug Report Bridge panel.`}
            </Text>
          </SectionMessage>
        )}
        <FixProgress />
      </Stack>
    );
  }

  const analyse = () =>
    run('analyse', async () => {
      const data = await call('analyseTicket');
      setAnalysis(data);
      setTitle(data.draft.title);
      setQuestion(data.draft.customerQuestion || '');
    });

  const createBug = () =>
    run('create', async () => {
      await call('createBug', { draft: { ...analysis.draft, title, assigneeAccountId: assignee || undefined } });
      await reload();
    });

  const linkTo = (bugKey) =>
    run(`link-${bugKey}`, async () => {
      await call('linkToBug', { bugKey });
      await reload();
    });

  const askCustomer = () =>
    run('ask', async () => {
      await call('askCustomer', { message: question });
      setAsked(true);
    });

  if (!analysis) {
    return (
      <Stack space="space.150">
        <Text>Is this a product bug? Draft a developer-ready report and check for duplicate bugs in one click.</Text>
        <ErrorMessage error={error} />
        <Inline space="space.100" alignBlock="center">
          <Button appearance="primary" onClick={analyse} isDisabled={!!busy}>
            Escalate to Dev
          </Button>
          {busy === 'analyse' && <Spinner size="small" label="Analysing ticket" />}
        </Inline>
      </Stack>
    );
  }

  const { draft, duplicates, recentlyFixed = [] } = analysis;

  const reopenWith = (bugKey) =>
    run(`reopen-${bugKey}`, async () => {
      await call('reopenWithTicket', { bugKey });
      await reload();
    });

  return (
    <Stack space="space.200">
      <ErrorMessage error={error} />

      {recentlyFixed.length > 0 && (
        <SectionMessage appearance="error" title="This may be a fix that didn't hold">
          <Stack space="space.100">
            {recentlyFixed.map((d) => (
              <Inline key={d.key} space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance="removed">{`${Math.round(d.confidence * 100)}% match`}</Lozenge>
                <Strong>{d.key}</Strong>
                <Text>{d.summary}</Text>
                <Text size="small">{`fixed ${fmtDate(d.fixedAt)}`}</Text>
                <Button appearance="danger" onClick={() => reopenWith(d.key)} isDisabled={!!busy}>
                  {`Link and reopen ${d.key}`}
                </Button>
              </Inline>
            ))}
            <Text size="small">Reopening tells this customer the team is on it, and they will be told when it is fixed again.</Text>
          </Stack>
        </SectionMessage>
      )}

      {duplicates.length > 0 && (
        <SectionMessage appearance="warning" title="This looks like an existing bug">
          <Stack space="space.100">
            {duplicates.map((d) => (
              <Inline key={d.key} space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance="moved">{`${Math.round(d.confidence * 100)}% match`}</Lozenge>
                <Strong>{d.key}</Strong>
                <Text>{d.summary}</Text>
                <Button onClick={() => linkTo(d.key)} isDisabled={!!busy}>
                  Link to {d.key}
                </Button>
              </Inline>
            ))}
            <Text>{duplicates[0].reason}</Text>
          </Stack>
        </SectionMessage>
      )}

      <Box>
        <Heading as="h4">Bug draft</Heading>
        <Stack space="space.100">
          <Label labelFor="bug-title">Title</Label>
          <Textfield id="bug-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Inline space="space.100" alignBlock="center">
            <Text>Severity:</Text>
            <Lozenge appearance={draft.severity === 'Critical' || draft.severity === 'High' ? 'removed' : 'default'}>
              {draft.severity}
            </Lozenge>
            <Text>{draft.severityReason}</Text>
          </Inline>
          <Text>
            <Strong>Steps:</Strong>{' '}
            {draft.stepsToReproduce.length
              ? draft.stepsToReproduce.map((s, i) => `${i + 1}. ${s}`).join('  ')
              : 'Not provided'}
          </Text>
          <Text>
            <Strong>Expected:</Strong> {draft.expected}
          </Text>
          <Text>
            <Strong>Actual:</Strong> {draft.actual}
          </Text>
          <Text>
            <Strong>Environment:</Strong> {draft.environment}
          </Text>
        </Stack>
      </Box>

      {draft.missingInfo.length > 0 && (
        <SectionMessage appearance="information" title="Missing information">
          <Stack space="space.100">
            <Text>{draft.missingInfo.join(' • ')}</Text>
            {asked ? (
              <Text>Question sent to the customer.</Text>
            ) : (
              <>
                <Label labelFor="customer-question">Ask the customer</Label>
                <TextArea id="customer-question" value={question} onChange={(e) => setQuestion(e.target.value)} />
                <Button onClick={askCustomer} isDisabled={!!busy || !question.trim()}>
                  Send to customer
                </Button>
              </>
            )}
          </Stack>
        </SectionMessage>
      )}

      <TeamContext picked={assignee} onPick={setAssignee} />
      <RecentChanges />

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button appearance="primary" onClick={createBug} isDisabled={!!busy || !title.trim()}>
          Create new bug
        </Button>
        <Textfield
          placeholder="or link to bug key, e.g. DEV-12"
          value={manualBugKey}
          onChange={(e) => setManualBugKey(e.target.value)}
        />
        <Button onClick={() => linkTo(manualBugKey)} isDisabled={!!busy || !manualBugKey.trim()}>
          Link
        </Button>
        {busy && <Spinner size="small" label="Working" />}
      </Inline>
    </Stack>
  );
}

/* ------------------------------------------------------------------ */
/* Dev bug view                                                        */
/* ------------------------------------------------------------------ */

function BugView({ state, reload }) {
  const { impact, issue } = state;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [assigned, setAssigned] = useState(null);

  const assign = async (accountId) => {
    setError(null);
    try {
      await call('assignBug', { accountId });
      setAssigned(accountId);
    } catch (e) {
      setError(e.message);
    }
  };

  const graph = (
    <Stack space="space.150">
      <RegressionWatch onChanged={reload} />
      <FixProgress />
      <TeamContext onAssign={assign} assigned={assigned} />
      <RecentChanges />
    </Stack>
  );

  if (!impact.ticketCount) {
    return (
      <Stack space="space.150">
        <Text>No support tickets are linked to this bug yet.</Text>
        <ErrorMessage error={error} />
        {graph}
      </Stack>
    );
  }

  const notify = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await call('notifyNow'));
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const pending = impact.tickets.filter((t) => !t.notifiedAt).length;

  return (
    <Stack space="space.150">
      <Inline space="space.200" alignBlock="center">
        <Heading as="h3">{`${impact.customerCount} customer${impact.customerCount === 1 ? '' : 's'} affected`}</Heading>
        <Lozenge appearance="removed">{`${impact.ticketCount} ticket${impact.ticketCount === 1 ? '' : 's'}`}</Lozenge>
        {impact.priorityBumped && <Lozenge appearance="moved">Priority raised</Lozenge>}
      </Inline>
      <Text>
        First report: {fmtDate(impact.firstReport)} · Latest: {fmtDate(impact.latestReport)}
      </Text>
      {impact.keyAccounts?.length > 0 && (
        <SectionMessage appearance="warning" title={`Key account${impact.keyAccounts.length === 1 ? '' : 's'} affected`}>
          <Text>{impact.accountsLabel}</Text>
        </SectionMessage>
      )}
      {!impact.keyAccounts?.length && impact.accountsLabel && <Text>Accounts: {impact.accountsLabel}</Text>}
      {impact.sla?.breached > 0 && (
        <SectionMessage appearance="error" title={`SLA breached on ${impact.sla.breached} ticket${impact.sla.breached === 1 ? '' : 's'}`}>
          <Text>{impact.sla.label}. Support can't close these tickets until this bug is fixed.</Text>
        </SectionMessage>
      )}
      {!impact.sla?.breached && impact.sla?.soonest && (
        <SectionMessage appearance={impact.sla.atRisk ? 'warning' : 'information'} title={impact.sla.atRisk ? 'SLA at risk' : 'SLA'}>
          <Text>{impact.sla.label}</Text>
        </SectionMessage>
      )}

      <Stack space="space.050">
        {impact.tickets.map((t) => (
          <Inline key={t.key} space="space.100" alignBlock="center">
            <Strong>{t.key}</Strong>
            <Text>{t.reporterName || 'Customer'}</Text>
            <Text>{t.summary}</Text>
            {t.notifiedAt ? (
              <Lozenge appearance="success">Notified</Lozenge>
            ) : (
              <Lozenge>{t.lastUpdate === 'fix-ready' ? 'Told: fix being checked' : t.lastUpdate === 'started' ? 'Told: work started' : 'Waiting for fix'}</Lozenge>
            )}
          </Inline>
        ))}
      </Stack>

      <ErrorMessage error={error} />
      {result && <SectionMessage appearance="success" title={`Notified ${result.notified} customer(s)`} />}
      {pending > 0 && <FixSummaryEditor fixReport={impact.fixReport} reload={reload} />}

      {pending > 0 && (
        <Inline space="space.100" alignBlock="center">
          <Button onClick={notify} isDisabled={busy}>
            {issue.statusCategory === 'done' ? 'Notify customers now' : 'Notify customers now (bug not Done yet)'}
          </Button>
          {busy && <Spinner size="small" label="Notifying" />}
        </Inline>
      )}
      {graph}
    </Stack>
  );
}

/* ------------------------------------------------------------------ */

function App() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);

  const load = async () => {
    try {
      setState(await call('getPanelState'));
    } catch (e) {
      setError(e.message);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (error) return <ErrorMessage error={error} />;
  if (!state) return <Spinner label="Loading" />;

  if (state.mode === 'support') return <SupportView state={state} reload={load} />;
  if (state.mode === 'bug') return <BugView state={state} reload={load} />;
  return (
    <Text>
      Bug Report Bridge works on service desk tickets and on bugs in the {state.devProjectKey} project.
    </Text>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
