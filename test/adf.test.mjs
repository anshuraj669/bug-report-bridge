import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adfToText, buildBugDescription } from '../src/lib/adf.js';

test('adfToText flattens paragraphs, lists and mentions', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Export crashes' }] },
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Chrome 130' }] }] },
        ],
      },
      { type: 'paragraph', content: [{ type: 'mention', attrs: { text: '@Sam' } }] },
    ],
  };
  assert.equal(adfToText(doc).trim(), 'Export crashes\n- Chrome 130\n@Sam');
  assert.equal(adfToText(null), '');
  assert.equal(adfToText('plain'), 'plain');
});

test('buildBugDescription produces valid ADF with ticket reference', () => {
  const adf = buildBugDescription(
    { stepsToReproduce: ['Open report', 'Click Export'], expected: 'PDF', actual: 'Crash', severity: 'High', missingInfo: ['App version'] },
    { key: 'HELP-1', summary: 'PDF broken', reporterName: 'Alex' }
  );
  assert.equal(adf.type, 'doc');
  const text = adfToText(adf);
  assert.match(text, /HELP-1/);
  assert.match(text, /- Click Export/);
  assert.match(text, /Still missing/);
});
