// Helpers for Atlassian Document Format (Jira REST v3 rich text).

/** Flatten an ADF document (or plain string) into readable plain text. */
export function adfToText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');

  switch (node.type) {
    case 'text':
      return node.text || '';
    case 'hardBreak':
      return '\n';
    case 'mention':
      return node.attrs?.text || '@user';
    case 'emoji':
      return node.attrs?.text || node.attrs?.shortName || '';
    case 'inlineCard':
      return node.attrs?.url || '';
    case 'listItem':
      return '- ' + adfToText(node.content).trim() + '\n';
    case 'paragraph':
    case 'heading':
    case 'codeBlock':
    case 'blockquote':
      return adfToText(node.content).trim() + '\n';
    default:
      return adfToText(node.content);
  }
}

const text = (t) => ({ type: 'text', text: String(t) });
const paragraph = (t) => ({ type: 'paragraph', content: t ? [text(t)] : [] });
const heading = (t, level = 3) => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const list = (items, ordered = false) => ({
  type: ordered ? 'orderedList' : 'bulletList',
  content: items.map((i) => ({ type: 'listItem', content: [paragraph(i)] })),
});

/** Build the ADF description for a bug created from a support ticket. */
export function buildBugDescription(draft, ticket) {
  const steps = (draft.stepsToReproduce || []).filter(Boolean);
  const content = [
    {
      type: 'panel',
      attrs: { panelType: 'info' },
      content: [
        paragraph(
          `Escalated from support ticket ${ticket.key} ("${ticket.summary}") by Bug Report Bridge. ` +
            `Reported by ${ticket.reporterName || 'a customer'}.`
        ),
      ],
    },
    heading('Steps to reproduce'),
    steps.length ? list(steps, true) : paragraph('Not provided yet.'),
    heading('Expected result'),
    paragraph(draft.expected || 'Not provided.'),
    heading('Actual result'),
    paragraph(draft.actual || 'Not provided.'),
    heading('Environment'),
    paragraph(draft.environment || 'Unknown.'),
    heading('Suggested severity'),
    paragraph(`${draft.severity || 'Medium'}: ${draft.severityReason || ''}`.trim()),
  ];
  if (draft.missingInfo?.length) {
    content.push(heading('Still missing'), list(draft.missingInfo));
  }
  return { type: 'doc', version: 1, content };
}

/** A plain one-paragraph ADF doc. */
export function adfParagraph(t) {
  return { type: 'doc', version: 1, content: [paragraph(t)] };
}
