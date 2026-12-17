// Rule-based versions of the AI features. No network calls, no cost.
// Pure functions only (no Forge imports) so they can be unit tested.

const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'];

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

export function sentences(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);
}

const uniq = (arr) => [...new Set(arr.filter(Boolean))];

/* ------------------------------------------------------------------ */
/* Environment, errors, steps                                          */
/* ------------------------------------------------------------------ */

const ENV_PATTERNS = [
  /\b(chrome|firefox|safari|edge|opera|brave)(?:\s*v?\d+(?:\.\d+)*)?/gi,
  /\b(windows|win)\s*(?:10|11|7|8(?:\.1)?)\b/gi,
  /\bmac\s?os(?:\s*\d+(?:\.\d+)*)?|\bmacbook(?:\s(?:air|pro))?|\bimac\b/gi,
  /\b(ios|ipados|android)(?:\s*\d+(?:\.\d+)*)?/gi,
  /\b(ubuntu|linux|chromebook)\b/gi,
  /\b(iphone|ipad|pixel|galaxy)\b(?:\s*\w+)?/gi,
  /\bv(?:ersion)?\s?\d+\.\d+(?:\.\d+)?/gi,
  /\b(work laptop|mobile app|desktop app)\b/gi,
];

export function extractEnvironment(text) {
  const found = [];
  for (const re of ENV_PATTERNS) {
    for (const m of String(text || '').matchAll(re)) found.push(m[0].trim());
  }
  // Keep the longest form of each match ("Chrome 130" over "Chrome").
  const lower = uniq(found).sort((a, b) => b.length - a.length);
  return lower.filter((e, i) => !lower.slice(0, i).some((o) => o.toLowerCase().includes(e.toLowerCase())));
}

export function extractErrorMessages(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/["“'‘]([^"”'’\n]{6,160})["”'’]/g)) out.push(m[1].trim());
  for (const m of String(text || '').matchAll(/\b(?:error|exception)\s*(?:code)?\s*[:#]?\s*([A-Z0-9_-]{3,}|\d{3})\b/g)) {
    out.push(m[0].trim());
  }
  return uniq(out);
}

const ACTION_RE =
  /\b(click|clicked|clicking|press|pressed|pressing|open|opened|opening|go to|went to|navigate|select|selected|choose|upload|uploaded|download|log ?in|logged in|sign ?in|submit|submitted|type|typed|enter|entered|tap|tapped|save|saving|export|exporting|try|trying|tried|run|ran|install)\b/i;

export function extractSteps(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim());
  const numbered = lines.filter((l) => /^(\d+[.)]|[-*•])\s+/.test(l)).map((l) => l.replace(/^(\d+[.)]|[-*•])\s+/, ''));
  if (numbered.length >= 2) return numbered.slice(0, 8);
  return sentences(text)
    .filter((s) => ACTION_RE.test(s))
    .slice(0, 5);
}

/* ------------------------------------------------------------------ */
/* Symptoms and severity                                               */
/* ------------------------------------------------------------------ */

const SYMPTOM_RE =
  /\b(error|crash|crashes|crashed|fail|fails|failed|failing|broken|doesn'?t|does not|didn'?t|won'?t|can'?t|cannot|unable|nothing happens|does nothing|blank|white|spinner|spins|stuck|freez|hang|slow|timeout|timed out|wrong|incorrect|off by|missing|not working|went wrong)\w*/i;
const EXPECT_RE = /\b(should|expected|expect|supposed to|used to|normally|previously|still works|works fine)\b/i;

export function extractSymptoms(text) {
  return sentences(text).filter((s) => SYMPTOM_RE.test(s));
}

const SEVERITY_RULES = [
  ['Critical', /\b(data loss|lost (?:all|my) data|security|breach|outage|everyone|all users|whole company|production (?:is )?down|site (?:is )?down|cannot log ?in|can'?t log ?in)\b/i],
  ['High', /\b(crash\w*|every time|always|blocked|blocking|urgent|asap|deadline|client|customer meeting|tomorrow|can'?t|cannot|unable|nothing downloads|not working|fails?|failed|went wrong)\b/i],
  ['Low', /\b(typo|cosmetic|minor|alignment|spacing|colou?r|font|nice to have|small issue)\b/i],
];

export function guessSeverity(text) {
  for (const [level, re] of SEVERITY_RULES) {
    const m = String(text || '').match(re);
    if (m) return { severity: level, reason: `Ticket mentions "${m[0]}".` };
  }
  return { severity: 'Medium', reason: 'No signs of data loss, outage or a full blocker.' };
}

/* ------------------------------------------------------------------ */
/* Bug draft                                                           */
/* ------------------------------------------------------------------ */

const TITLE_NOISE = /^(urgent|help|please help|hi|hello|issue|problem|bug)\s*[:!,-]*\s*/i;

export function cleanTitle(summary) {
  let t = String(summary || 'Untitled issue').trim();
  for (let i = 0; i < 3; i++) t = t.replace(TITLE_NOISE, '');
  t = t.replace(/[!?.]+$/, '').replace(/\s+/g, ' ');
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 120) || 'Untitled issue';
}

/** Build a bug draft from a ticket and its comments, without AI. Same shape as the AI draft. */
export function draftBugFromText(ticket, comments = []) {
  const commentText = comments.map((c) => c.body).join('\n');
  const all = `${ticket.summary}\n${ticket.description || ''}\n${commentText}`;
  const body = `${ticket.description || ''}\n${commentText}`;

  const steps = extractSteps(body);
  const symptoms = extractSymptoms(body);
  const errors = extractErrorMessages(body);
  const env = extractEnvironment(all);
  const expectSentence = sentences(body).find((s) => EXPECT_RE.test(s) && !SYMPTOM_RE.test(s));
  const { severity, reason } = guessSeverity(all);

  const actualParts = uniq([...symptoms.slice(0, 2), ...errors.map((e) => `Error shown: "${e}"`)]);
  const actual = actualParts.length ? actualParts.join(' ') : sentences(body)[0] || ticket.summary;

  const missingInfo = [];
  if (!steps.length) missingInfo.push('Exact steps to reproduce');
  if (!env.length) missingInfo.push('Browser or device, and operating system');
  if (!errors.length && !/screenshot|attached/i.test(all)) missingInfo.push('Exact error message or a screenshot');

  const customerQuestion = missingInfo.length
    ? `Hi ${ticket.reporterName?.split(' ')[0] || 'there'}, thanks for reporting this. ` +
      `So our developers can fix it quickly, could you tell us: ` +
      missingInfo.map((m) => m.charAt(0).toLowerCase() + m.slice(1)).join('; ') +
      '?'
    : '';

  return {
    title: cleanTitle(ticket.summary),
    stepsToReproduce: steps,
    expected: expectSentence || 'The action completes without errors.',
    actual,
    environment: env.length ? env.join(', ') : 'Unknown',
    severity: SEVERITIES.includes(severity) ? severity : 'Medium',
    severityReason: reason,
    missingInfo,
    customerQuestion,
    generatedBy: 'rules',
  };
}

/* ------------------------------------------------------------------ */
/* Duplicate detection: TF-IDF cosine similarity with synonym groups   */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set(
  (
    'a an the and or but if then so to of in on at by for with from as is are was were be been being it its this that these those ' +
    'i me my we our you your he she they them their his her im ive dont doesnt didnt cant wont its thats theres ' +
    'do does did done have has had not no yes just also very really still again even only any some all every each ' +
    'when where what which who how why while after before since until about into over under than too more most ' +
    'can could would should will shall may might must get got gets getting make made use used using try tried trying ' +
    'hi hello thanks thank please help need want like know see seems seem one two time times today morning day week ' +
    // words from our own bug template, so every escalated bug doesn't look alike
    'escalated support ticket reported report bridge customer steps reproduce expected actual result environment severity ' +
    'suggested missing provided unknown medium high low critical mentions shown'
  ).split(' ')
);

// Words people use interchangeably map to one token.
const SYNONYMS = [
  ['fail', 'crash crashes crashed crashing broken break breaks error errors fails failed failing failure wrong problem issue bug nothing blank white spinner spins stuck freeze freezes frozen hang hangs'],
  ['export', 'export exports exporting exported download downloads downloading save saving print printing'],
  ['pdf', 'pdf pdfs'],
  ['login', 'login log logon signin sign authenticate authentication password sso'],
  ['slow', 'slow slowly lag lags laggy loading load loads takes forever timeout'],
  ['button', 'button btn link icon'],
  ['click', 'click clicks clicked clicking press presses pressed pressing tap taps tapped tapping hit'],
  ['report', 'report reports reporting'],
  ['import', 'import imports importing upload uploads uploading'],
  ['time', 'time times timezone clock hours hour ahead behind'],
];
const SYN_MAP = new Map();
for (const [canon, words] of SYNONYMS) for (const w of words.split(' ')) SYN_MAP.set(w, canon);

function stem(w) {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\b[a-z][a-z0-9_]+-\d+\b/g, ' ') // issue keys
    .replace(/\b(time|times|timed|timing)[\s-]+out\b/g, ' timeout ') // "times out" is a symptom, not two filler words
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w) && !/^\d+$/.test(w))
    .map((w) => SYN_MAP.get(w) || SYN_MAP.get(stem(w)) || stem(w));
}

// Almost every bug report says something "fails"; that word alone shouldn't make two reports look alike.
const GENERIC_WEIGHT = { fail: 0.5 };

function termFreq(tokens, weight, into = new Map()) {
  for (const t of tokens) into.set(t, (into.get(t) || 0) + weight * (GENERIC_WEIGHT[t] ?? 1));
  return into;
}

function docVector(summary, description) {
  // The summary counts double: it's the best signal of what the problem is.
  return termFreq(tokenize(description).slice(0, 200), 1, termFreq(tokenize(summary), 2));
}

/**
 * Score candidate bugs against a ticket. Returns [{key, summary, status, confidence, reason}],
 * best first, with confidence in 0..1 (same shape as the AI version).
 */
export function rankDuplicatesByText(ticket, candidates, minConfidence = 0.3) {
  if (!candidates.length) return [];
  const docs = candidates.map((c) => docVector(c.summary, c.description));
  const query = docVector(ticket.summary, ticket.description);

  // Inverse document frequency over the ticket + all candidates.
  const all = [query, ...docs];
  const df = new Map();
  for (const d of all) for (const t of d.keys()) df.set(t, (df.get(t) || 0) + 1);
  const idf = (t) => Math.log((1 + all.length) / (1 + (df.get(t) || 0))) + 1;

  const weigh = (d) => {
    const v = new Map();
    let norm = 0;
    for (const [t, f] of d) {
      const w = f * idf(t);
      v.set(t, w);
      norm += w * w;
    }
    return { v, norm: Math.sqrt(norm) || 1 };
  };
  const q = weigh(query);

  // Share of a title's (IDF-weighted) words that appear anywhere in the other report.
  // Titles carry the core of the problem; long descriptions shouldn't drown them out.
  const coverage = (titleTokens, otherDoc) => {
    const terms = new Set(titleTokens);
    let total = 0;
    let hit = 0;
    for (const t of terms) {
      const w = idf(t) * (GENERIC_WEIGHT[t] ?? 1);
      total += w;
      if (otherDoc.has(t)) hit += w;
    }
    return total ? hit / total : 0;
  };
  const ticketTitle = tokenize(ticket.summary);

  return candidates
    .map((c, i) => {
      const d = weigh(docs[i]);
      let dot = 0;
      const shared = [];
      for (const [t, w] of q.v) {
        const w2 = d.v.get(t);
        if (w2) {
          dot += w * w2;
          shared.push(t);
        }
      }
      const cosine = dot / (q.norm * d.norm);
      const score =
        0.5 * cosine + 0.25 * coverage(ticketTitle, docs[i]) + 0.25 * coverage(tokenize(c.summary), query);
      // Short texts rarely score high even when they match; stretch the scale a little.
      const confidence = Math.min(1, Math.round(Math.sqrt(score) * 100) / 100);
      return {
        key: c.key,
        summary: c.summary,
        status: c.status,
        confidence,
        reason: shared.length ? `Shares key terms: ${shared.slice(0, 5).join(', ')}.` : '',
      };
    })
    .filter((r) => r.confidence >= minConfidence)
    .sort((a, b) => b.confidence - a.confidence);
}

/* ------------------------------------------------------------------ */
/* Customer reports summary and fix message                            */
/* ------------------------------------------------------------------ */

/** Summarise several customer tickets about one bug, without AI. Same shape as the AI version. */
export function summariseReportsFromText(tickets) {
  const envCounts = new Map();
  const errors = [];
  const symptoms = [];
  let steps = [];
  for (const t of tickets) {
    const text = `${t.summary}\n${t.description || ''}\n${t.comments || ''}`;
    for (const e of extractEnvironment(text)) envCounts.set(e, (envCounts.get(e) || 0) + 1);
    errors.push(...extractErrorMessages(text));
    symptoms.push(t.summary, ...extractSymptoms(`${t.description || ''}`).slice(0, 1));
    const s = extractSteps(`${t.description || ''}\n${t.comments || ''}`);
    if (s.length > steps.length) steps = s;
  }
  const environments = [...envCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([e, n]) => (n > 1 ? `${e} (${n} reports)` : e));
  return {
    commonSymptoms: uniq(symptoms).slice(0, 8),
    environments,
    likelyReproSteps: steps,
    errorMessages: uniq(errors),
    notes:
      environments.length > 1
        ? `Reported on ${environments.length} different environments, so the cause is probably not browser-specific.`
        : '',
    generatedBy: 'rules',
  };
}

/* Customer message templates. Admins can edit them; placeholders are filled in here. */

export const DEFAULT_TEMPLATES = Object.freeze({
  fixed:
    'Hi {name}, good news: the problem you reported ("{summary}") has been fixed{version}. {whatChanged} ' +
    "Please refresh the page or restart the app and try again. If you still see the problem, just reply here and we'll look into it straight away.",
  fixedAgain:
    'Hi {name}, thanks for your patience: the problem you reported ("{summary}") is now fixed properly{version}. {whatChanged} ' +
    "Please refresh the page or restart the app and try again. If you still see the problem, just reply here and we'll look into it straight away.",
  started:
    'Hi {name}, a quick update: a developer has started working on the problem you reported ("{summary}"). ' +
    "We'll let you know here as soon as it's fixed. There's nothing you need to do.",
  fixReady:
    'Hi {name}, good progress: a fix for the problem you reported ("{summary}") has been made and is now being checked before it\'s released. ' +
    "We'll let you know here as soon as it's available.",
  reopened:
    'Hi {name}, thank you for letting us know, and sorry the problem is back. ' +
    "We've reopened it with our development team and will update you here as soon as it's properly fixed.",
});

export const TEMPLATE_PLACEHOLDERS = {
  fixed: ['name', 'summary', 'version', 'whatChanged'],
  fixedAgain: ['name', 'summary', 'version', 'whatChanged'],
  started: ['name', 'summary'],
  fixReady: ['name', 'summary'],
  reopened: ['name', 'summary'],
};

/** Fill {placeholders}; unknown ones are left as typed so admins notice. Tidies spaces left by empty values. */
export function renderTemplate(template, vars) {
  return String(template)
    .replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([.,!?])/g, '$1')
    .trim();
}

/** Placeholders in a template that the message type doesn't support. */
export function unknownPlaceholders(kind, template) {
  const allowed = TEMPLATE_PLACEHOLDERS[kind] || [];
  return [...new Set([...String(template).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].filter((k) => !allowed.includes(k));
}

const pick = (templates, kind) => templates?.[kind] || DEFAULT_TEMPLATES[kind];
const firstName = (ticket) => (ticket.reporterName ? ticket.reporterName.split(' ')[0] : 'there');

export function fixMessageTemplate(bug, ticket, fixReport = null, templates = null) {
  const versionList = fixReport?.version ? [fixReport.version] : bug.fixVersions || [];
  let whatChanged = '';
  if (fixReport?.customerSummary) {
    const s = fixReport.customerSummary.trim();
    whatChanged = `What changed: ${s}${/[.!?]$/.test(s) ? '' : '.'}`;
  }
  return renderTemplate(pick(templates, ticket.reportedAgainAt ? 'fixedAgain' : 'fixed'), {
    name: firstName(ticket),
    summary: ticket.summary,
    version: versionList.length ? ` in version ${versionList.join(', ')}` : '',
    whatChanged,
  });
}

/**
 * Check a fix summary that will be shown to customers (usually written by a coding agent).
 * Returns { ok, text, problems }. Problems are phrased so an agent can rewrite and retry.
 */
export function checkCustomerSummary(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  const problems = [];
  if (text.length < 20) problems.push('Too short: write one or two full sentences (at least 20 characters).');
  if (text.length > 600) problems.push('Too long: keep it under 600 characters.');
  if (/https?:\/\/|www\./i.test(text)) problems.push('Remove links; customers should not get internal URLs.');
  if (/\b[A-Z][A-Z0-9_]+-\d+\b/.test(text)) problems.push('Remove issue keys (like DEV-42); customers do not know them.');
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) problems.push('Remove email addresses.');
  if (/`|\b\w+\.(js|ts|py|java|go|rb|cs|php|tsx|jsx)\b|\w+\(\)|\bat \w+\.\w+/.test(text)) {
    problems.push('Remove code, file names and function names.');
  }
  const jargon = text.match(
    /\b(pull request|PR|commit|merged?|branch|refactor(ed)?|regression|null ?pointer|exception|stack ?trace|race condition|endpoint|backend|frontend|deploy(ed|ment)?|hotfix|repo(sitory)?)\b/gi
  );
  if (jargon) {
    problems.push(`Avoid developer jargon (${[...new Set(jargon.map((j) => j.toLowerCase()))].join(', ')}); describe what the customer will notice.`);
  }
  return { ok: problems.length === 0, text, problems };
}

/* ------------------------------------------------------------------ */
/* Teamwork Graph helpers: related-work search terms, experts, fix stage */
/* ------------------------------------------------------------------ */

const SYN_GROUPS = new Map(SYNONYMS.map(([canon, words]) => [canon, words.split(' ')]));

/**
 * Words to search the dev project for related work, from the ticket title.
 * Each meaningful title word plus a couple of its synonyms ("export" also finds "download").
 */
export function searchTerms(ticket, max = 8) {
  const out = [];
  const add = (w) => {
    if (w && w.length > 2 && !out.includes(w) && out.length < max) out.push(w);
  };
  for (const t of tokenize(ticket.summary)) {
    if (GENERIC_WEIGHT[t] !== undefined) continue; // "fails" matches half the backlog
    add(t);
    // Jira search already matches word forms, so only add real synonyms (download, save), not "exports".
    const isForm = (w) => out.some((o) => w.startsWith(o) && /^(s|es|ed|ing|ly|d)$/.test(w.slice(o.length)));
    const syns = (SYN_GROUPS.get(t) || []).filter((w) => w !== t);
    let added = 0;
    for (const w of syns) {
      if (added >= 2) break;
      if (isForm(w) || out.includes(w)) continue;
      add(w);
      added++;
    }
  }
  return out;
}

/**
 * Rank people who know this area. Evidence:
 *  - assignee of similar work (finished work counts more)
 *  - author of a pull request linked to similar work (from Teamwork Graph)
 *  - reviewer of such a pull request
 * related: [{key, summary, confidence, statusCategory, assignee:{name, accountId}}]
 * devWorkByKey: { [key]: { pullRequests: [{title, author, reviewers}] } }
 */
export function rankExperts(related, devWorkByKey = {}, max = 3) {
  const people = new Map();
  const credit = (user, points, reason) => {
    if (!user?.accountId) return;
    const p = people.get(user.accountId) || { accountId: user.accountId, name: user.name, score: 0, reasons: [] };
    p.score += points;
    p.reasons.push({ points, text: reason });
    people.set(user.accountId, p);
  };

  for (const item of related) {
    const pct = `${Math.round(item.confidence * 100)}% similar`;
    const done = item.statusCategory === 'done';
    credit(item.assignee, item.confidence * (done ? 1.5 : 1), `${done ? 'Worked on' : 'Working on'} ${item.key} "${item.summary}" (${pct})`);
    for (const pr of devWorkByKey[item.key]?.pullRequests || []) {
      credit(pr.author, item.confidence * 1.5, `Wrote pull request "${pr.title}" for ${item.key}`);
      for (const r of pr.reviewers || []) credit(r, item.confidence * 0.75, `Reviewed pull request "${pr.title}" for ${item.key}`);
    }
  }

  return [...people.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((p) => ({
      accountId: p.accountId,
      name: p.name,
      score: Math.round(p.score * 100) / 100,
      reasons: p.reasons
        .sort((a, b) => b.points - a.points)
        .slice(0, 3)
        .map((r) => r.text),
    }));
}

/**
 * Where is the fix? Combines the bug's Jira status with linked dev work.
 * Returns { stage, detail } in plain words a support agent can pass on.
 */
export function fixStage(statusCategory, devWork = {}) {
  const prs = devWork.pullRequests || [];
  const deps = (devWork.deployments || []).filter((d) => d.state === 'SUCCESSFUL');
  const prod = deps.find((d) => d.environmentType === 'PRODUCTION');
  if (prod) return { stage: 'Released', detail: `Deployed to ${prod.environment || 'production'}.` };
  if (deps.length) return { stage: 'Being tested', detail: `Deployed to ${deps[0].environment || 'a test environment'}, not production yet.` };
  if (prs.some((p) => p.status === 'MERGED')) return { stage: 'Fix merged', detail: 'The fix is merged and waiting to be released.' };
  const open = prs.filter((p) => p.status === 'OPEN' || p.status === 'DRAFT');
  if (open.length) return { stage: 'Fix in review', detail: `${open.length} pull request${open.length > 1 ? 's' : ''} open.` };
  if ((devWork.branches || []).length || (devWork.commits || []).length) {
    return { stage: 'In development', detail: 'A developer has started on the code.' };
  }
  if (statusCategory === 'done') return { stage: 'Done', detail: 'The bug is marked done.' };
  if (statusCategory === 'indeterminate') return { stage: 'In progress', detail: 'The bug is being worked on.' };
  return { stage: 'Not started', detail: 'Nobody has started on the bug yet.' };
}

/* ------------------------------------------------------------------ */
/* Knowledge risk and "what changed recently"                          */
/* ------------------------------------------------------------------ */

const DAY = 24 * 60 * 60 * 1000;

/** Is someone marked away on `now`? away = { until: 'YYYY-MM-DD', ... } or null. */
export function isAway(away, now = new Date()) {
  if (!away?.until) return false;
  return new Date(`${away.until}T23:59:59Z`).getTime() >= now.getTime();
}

/**
 * How exposed is this area to one person being unavailable?
 * experts: rankExperts() output (best first). awayById: { [accountId]: {until} }.
 * teammates: [{accountId, name, team}] people in the top expert's teams (optional).
 * Returns { level: 'high'|'medium'|'low'|'unknown', message, concentrated, topExpert, backup }.
 */
export function knowledgeRisk(experts, awayById = {}, teammates = [], now = new Date()) {
  if (!experts.length) {
    return { level: 'unknown', message: 'Nobody has worked on similar items yet, so there is no expert to rely on.', concentrated: false, topExpert: null, backup: null };
  }
  const total = experts.reduce((n, e) => n + e.score, 0) || 1;
  const top = experts[0];
  const share = top.score / total;
  const concentrated = experts.length === 1 || share >= 0.7;
  const away = (id) => isAway(awayById[id], now);
  const topAway = away(top.accountId);
  const until = topAway ? awayById[top.accountId].until : null;

  const otherExpert = experts.slice(1).find((e) => !away(e.accountId));
  const mate = teammates.find((t) => t.accountId !== top.accountId && !away(t.accountId));
  const backup = otherExpert
    ? { accountId: otherExpert.accountId, name: otherExpert.name, why: otherExpert.reasons[0] || 'Has worked on related items' }
    : mate
    ? { accountId: mate.accountId, name: mate.name, why: `On ${top.name}'s team${mate.team ? ` (${mate.team})` : ''}` }
    : null;

  const who = top.name;
  const pct = Math.round(share * 100);
  let level;
  let message;
  if (concentrated && topAway) {
    level = 'high';
    message = `Only ${who} knows this area (${pct}% of the evidence) and they are away until ${until}.`;
  } else if (topAway) {
    level = 'medium';
    message = `${who} knows this area best but is away until ${until}.`;
  } else if (concentrated) {
    level = 'medium';
    message = `Knowledge is concentrated: ${who} has ${pct}% of the evidence for this area.`;
  } else {
    level = 'low';
    message = `Knowledge is spread across ${experts.length} people.`;
  }
  if (level !== 'low') message += backup ? ` Backup: ${backup.name}.` : ' No backup found.';
  return { level, message, concentrated, topExpert: { accountId: top.accountId, name: who, share: Math.round(share * 100) / 100, awayUntil: until }, backup };
}

// Calendar days (UTC) between a change and the first report: Dec 7 -> Dec 9 is "2 days before".
function daysBefore(anchorMs, whenIso) {
  const day = (ms) => Math.floor(ms / DAY);
  const days = day(anchorMs) - day(new Date(whenIso).getTime());
  if (days <= 0) return 'the same day as';
  return days === 1 ? '1 day before' : `${days} days before`;
}

/**
 * Changes in the related area shortly before customers first reported the problem.
 * anchorIso: first customer report. related: [{key, summary, confidence, resolvedAt, assignee, fixVersions}].
 * devWorkByKey: Teamwork Graph dev work per related key. versions: [{name, releaseDate, released}].
 * Returns suspects, most likely first: [{kind, when, score, text, key?, url?}].
 */
export function rankRecentChanges(anchorIso, { related = [], devWorkByKey = {}, versions = [] } = {}, windowDays = 14) {
  const anchor = new Date(anchorIso).getTime();
  const start = anchor - windowDays * DAY;
  const end = anchor + DAY; // same-day changes count
  const inWindow = (iso) => {
    if (!iso) return false;
    const t = new Date(iso).getTime();
    return t >= start && t <= end;
  };
  // Closer to the first report = more suspicious (1.0 on the day, 0.2 at the edge of the window).
  const recency = (iso) => Math.max(0.2, 1 - Math.max(0, anchor - new Date(iso).getTime()) / (windowDays * DAY));
  const out = [];

  for (const r of related) {
    const pct = `${Math.round(r.confidence * 100)}% similar`;
    if (inWindow(r.resolvedAt)) {
      out.push({
        kind: 'work-finished',
        key: r.key,
        when: r.resolvedAt,
        score: r.confidence * recency(r.resolvedAt),
        text: `${r.key} "${r.summary}" was finished ${daysBefore(anchor, r.resolvedAt)} the first report${r.assignee?.name ? ` (${r.assignee.name})` : ''}, ${pct}.`,
      });
    }
    const dw = devWorkByKey[r.key] || {};
    for (const pr of dw.pullRequests || []) {
      if (pr.status === 'MERGED' && inWindow(pr.updatedAt)) {
        out.push({
          kind: 'pull-request-merged',
          key: r.key,
          url: pr.url,
          when: pr.updatedAt,
          score: r.confidence * recency(pr.updatedAt) * 1.2,
          text: `Pull request "${pr.title}" for ${r.key} was merged ${daysBefore(anchor, pr.updatedAt)} the first report${pr.author?.name ? ` (${pr.author.name})` : ''}.`,
        });
      }
    }
    for (const d of dw.deployments || []) {
      if (d.state === 'SUCCESSFUL' && inWindow(d.updatedAt)) {
        out.push({
          kind: 'deployment',
          key: r.key,
          url: d.url,
          when: d.updatedAt,
          score: r.confidence * recency(d.updatedAt) * 1.1,
          text: `${r.key} was deployed to ${d.environment || 'an environment'} ${daysBefore(anchor, d.updatedAt)} the first report.`,
        });
      }
    }
  }

  for (const v of versions) {
    if (!v.released || !inWindow(v.releaseDate)) continue;
    const inside = related.filter((r) => (r.fixVersions || []).includes(v.name));
    out.push({
      kind: 'release',
      when: v.releaseDate,
      // A release is less specific than the work inside it, so it ranks just below that work.
      score: (inside.length ? 0.3 + Math.max(...inside.map((r) => r.confidence)) * 0.4 : 0.25) * recency(v.releaseDate),
      text: `Version ${v.name} was released ${daysBefore(anchor, v.releaseDate)} the first report${
        inside.length ? `; it includes ${inside.map((r) => r.key).join(', ')}` : ''
      }.`,
    });
  }

  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((s) => ({ ...s, score: Math.round(s.score * 100) / 100 }));
}

/* ------------------------------------------------------------------ */
/* Regression watch: did the fix hold?                                 */
/* ------------------------------------------------------------------ */

// A customer reply after "it's fixed". Phrases that clearly say it is still broken.
const STILL_BROKEN = [
  /\b(not|isn'?t|wasn'?t|hasn'?t been|never) (been )?(fixed|resolved|solved)\b/i,
  /\bstill (not|doesn'?t|does not|isn'?t|can'?t|cannot|won'?t|fail|failing|fails|broken|happening|getting|seeing|get|see|have|having|crash|crashing|times? out|timing out|the same|blank|stuck|an? error)\b/i,
  /\b(happen(s|ing|ed)?|broke(n)?|fail(s|ing|ed)?|crash(es|ing|ed)?|back|is back|came back|started) again\b/i,
  /\bsame (problem|issue|error|bug|thing|behaviou?r)\b/i,
  /\b(didn'?t|did not|doesn'?t|does not) (help|work|fix|change)\b/i,
  /\bno (luck|change|difference)\b/i,
];
const FAILURE = /\b(error|fail(s|ed|ing|ure)?|broken|crash(es|ed|ing)?|times? out|timed out|timeout|blank|stuck|nothing happens|can'?t|cannot|unable|not working|doesn'?t work|does not work|won'?t)\b/i;
const HAPPY = /\b(works?( fine| now| again| great| perfectly)?|working( now| again| fine)?|all good|fixed it|thank(s| you)|resolved|perfect|great)\b/i;

/**
 * Is this customer reply (posted after we said "it's fixed") a sign the fix didn't hold?
 * Returns { stillBroken, confidence, reason }. Leans cautious: a plain "thanks" is not a regression.
 */
export function classifyCustomerReply(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return { stillBroken: false, confidence: 0, reason: 'Empty reply.' };
  const strong = STILL_BROKEN.find((re) => re.test(text));
  if (strong) {
    const m = text.match(strong)[0];
    return { stillBroken: true, confidence: 0.9, reason: `The customer wrote "${m}".` };
  }
  const fail = text.match(FAILURE);
  const happy = HAPPY.test(text);
  if (fail && !happy) {
    return { stillBroken: true, confidence: 0.6, reason: `The customer mentions a problem ("${fail[0]}").` };
  }
  if (fail && happy) {
    return { stillBroken: false, confidence: 0.4, reason: 'Mixed reply (thanks plus a problem word); not flagged.' };
  }
  return { stillBroken: false, confidence: 0.8, reason: happy ? 'The customer confirms it works.' : 'No sign of the problem.' };
}

/**
 * Regression watch for one bug. A fix is watched for `windowDays` after it was marked Done.
 * signals: [{ ticketKey, source: 'customer-reply'|'new-ticket', dismissed? }].
 * Returns { state: 'not-fixed'|'watching'|'regressed'|'held', message, fixedAt, daysSinceFix, daysLeft, active }.
 */
export function regressionWatch({ statusCategory, fixedAt, signals = [], windowDays = 30, now = new Date() }) {
  const active = signals.filter((s) => !s.dismissed);
  if (statusCategory !== 'done' || !fixedAt) {
    return { state: 'not-fixed', message: 'Not fixed yet, so there is nothing to watch.', fixedAt: null, daysSinceFix: null, daysLeft: null, active };
  }
  const since = Math.max(0, Math.floor((now.getTime() - new Date(fixedAt).getTime()) / DAY));
  const daysLeft = Math.max(0, windowDays - since);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (active.length) {
    const replies = active.filter((s) => s.source === 'customer-reply').length;
    const fresh = active.length - replies;
    const parts = [];
    if (replies) parts.push(`${plural(replies, 'customer')} said it is still broken`);
    if (fresh) parts.push(`${plural(fresh, 'new ticket')} ${fresh === 1 ? 'matches' : 'match'} it`);
    return {
      state: 'regressed',
      message: `The fix may not have held: ${parts.join(' and ')} since it was marked Done ${since === 0 ? 'today' : `${plural(since, 'day')} ago`}.`,
      fixedAt,
      daysSinceFix: since,
      daysLeft,
      active,
    };
  }
  if (daysLeft === 0) {
    return { state: 'held', message: `The fix held: no customer reported the problem again in the ${windowDays} days after it was marked Done.`, fixedAt, daysSinceFix: since, daysLeft, active };
  }
  return {
    state: 'watching',
    message: `Watching the fix: no new reports in ${plural(since, 'day')} since it was marked Done. Watching for ${plural(daysLeft, 'more day')}.`,
    fixedAt,
    daysSinceFix: since,
    daysLeft,
    active,
  };
}

/** Public reply to a customer whose problem came back, posted when the bug is reopened. */
export function regressionAckMessage(ticket, templates = null) {
  return renderTemplate(pick(templates, 'reopened'), { name: firstName(ticket), summary: ticket.summary });
}

/* ------------------------------------------------------------------ */
/* Progress updates to waiting customers                               */
/* ------------------------------------------------------------------ */

// Milestones customers hear about before "it's fixed". Each is sent at most once per ticket.
export const MILESTONES = { started: 1, 'fix-ready': 2 };
const TESTING_STATUS = /review|test|qa|verif|staging|ready for release|ready to deploy/i;

/**
 * Which customer milestone has the bug reached? Uses only Jira data, so it works in triggers.
 * Returns 'started' | 'fix-ready' | null (not started, or Done: Done has its own message).
 */
export function progressMilestone({ statusName, statusCategory, hasFixReport = false }) {
  if (statusCategory === 'done') return null;
  if (hasFixReport || TESTING_STATUS.test(String(statusName || ''))) return 'fix-ready';
  if (statusCategory === 'indeterminate') return 'started';
  return null;
}

/** Should this ticket get the milestone update? Only forward, and never after it was told it's fixed. */
export function shouldSendUpdate(ticket, milestone) {
  if (!milestone || ticket.notifiedAt) return false;
  return (MILESTONES[milestone] || 0) > (MILESTONES[ticket.lastUpdate] || 0);
}

/** Plain-language progress update. Never promises a date. */
export function progressMessage(milestone, ticket, templates = null) {
  return renderTemplate(pick(templates, milestone === 'started' ? 'started' : 'fixReady'), {
    name: firstName(ticket),
    summary: ticket.summary,
  });
}

/* ------------------------------------------------------------------ */
/* Customer-pain dashboard                                             */
/* ------------------------------------------------------------------ */

const PRIORITY_WEIGHT = { highest: 1.5, critical: 1.5, blocker: 1.5, high: 1.25, medium: 1, low: 0.8, lowest: 0.7 };

/**
 * How much is this bug hurting customers right now? Customers still waiting count most
 * (weighted by their account, see impact.accountImpact), then how long they've waited (diminishing),
 * priority, and SLA risk; a regression doubles it.
 */
export function painScore({ customersWaiting = 0, waitingDays = 0, priority = '', regressed = false, slaFactor = 1 }) {
  if (!customersWaiting) return 0;
  const wait = 1 + Math.log2(1 + Math.max(0, waitingDays)) / 2; // 0d → 1, 3d → 2, 15d → 3
  const p = PRIORITY_WEIGHT[String(priority).toLowerCase()] ?? 1;
  return Math.round(customersWaiting * wait * p * (regressed ? 2 : 1) * slaFactor * 10) / 10;
}

/** Whole days between an ISO date and now. */
export function daysSince(iso, now = new Date()) {
  if (!iso) return 0;
  return Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / DAY));
}


/* ------------------------------------------------------------------ */
/* Customer portal: fix status the customer can see                    */
/* ------------------------------------------------------------------ */

export const PORTAL_STEPS = ['Reported', 'With developers', 'Being worked on', 'Being checked', 'Fixed'];

/**
 * What the customer sees on their request in the help center. Customer-safe only:
 * no issue keys, no developer names, no dates promised.
 * ticket: the ticket entry in the bug record (or null if not escalated).
 */
export function portalStatus({ ticket, bugStatusCategory, fixSummary = null, othersAffected = 0 }) {
  if (!ticket) return null;
  let step;
  let message;
  if (ticket.notifiedAt) {
    step = 4;
    message = 'This problem has been fixed. If you still see it, reply on this request and we will look at it straight away.';
  } else if (ticket.reportedAgainAt) {
    step = 2;
    message = 'Thanks for telling us the problem came back. Our developers are working on it again.';
  } else if (ticket.lastUpdate === 'fix-ready') {
    step = 3;
    message = 'A fix has been made and is being checked before it is released.';
  } else if (ticket.lastUpdate === 'started' || bugStatusCategory === 'indeterminate') {
    step = 2;
    message = 'A developer is working on this problem.';
  } else {
    step = 1;
    message = 'Our support team passed this problem to the developers. It is waiting to be picked up.';
  }
  return {
    step,
    stage: PORTAL_STEPS[step],
    steps: PORTAL_STEPS,
    message,
    othersAffected:
      othersAffected > 0
        ? `You're not the only one: ${othersAffected} other customer${othersAffected === 1 ? ' has' : 's have'} reported this, so it has extra attention.`
        : null,
    whatChanged: step === 4 && fixSummary ? fixSummary : null,
    updatedAt: ticket.notifiedAt || ticket.lastUpdateAt || ticket.linkedAt || null,
  };
}
