import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLIENT_PROCESSING_BUDGETS,
  assessClientDocumentBudget,
  prepareCanonicalDocument
} from './client-document-processing';

test('prepares a valid canonical document without raw executable HTML', () => {
  const result = prepareCanonicalDocument({
    schemaVersion: 1,
    title: 'Client fixture',
    warnings: [],
    messages: [{
      role: 'assistant',
      blocks: [{ type: 'markdown', markdown: '# Heading\n\n- one\n- two\n\n> quoted text\n\n```html\n<script>literal</script>\n![code sample](https://example.invalid/image.png)\n```\n\n$E=mc^2$\n\n| Name | Count |\n| --- | --- |\n| Alpha | 7 |' }]
    }]
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.document.characteristics.messages, 1);
    assert.match(result.document.messages[0].blocks[0].markdown, /^> quoted text/m);
    assert.match(result.document.messages[0].blocks[0].markdown, /<script>literal<\/script>/);
    assert.match(result.document.messages[0].blocks[0].markdown, /!\[code sample\]\(https:\/\/example\.invalid\/image\.png\)/);
    assert.ok(result.document.characteristics.mathExpressions >= 1);
    assert.ok(result.document.characteristics.codeBlocks >= 1);
    assert.ok(result.document.characteristics.tables >= 1);
    assert.doesNotMatch(result.document.messages[0].blocks[0].markdown, /<script>alert/);
  }
});

test('strips executable raw HTML outside fenced code blocks', () => {
  const result = prepareCanonicalDocument({
    schemaVersion: 1,
    title: 'Raw HTML',
    warnings: [],
    messages: [{
      role: 'assistant',
      blocks: [{ type: 'markdown', markdown: 'Before <script>alert(1)</script> and <svg onload="alert(1)"><circle/></svg> after.' }]
    }]
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.doesNotMatch(result.document.messages[0].blocks[0].markdown, /<script|<svg|onload/i);
    assert.match(result.document.messages[0].blocks[0].markdown, /Before\s+and\s+after\./);
  }
});

test('rejects unsupported schemas and resource-limit overloads', () => {
  const unsupported = prepareCanonicalDocument({
    schemaVersion: 2,
    title: 'Unsupported',
    warnings: [],
    messages: []
  });
  assert.equal(unsupported.ok, false);
  if (!unsupported.ok) assert.equal(unsupported.code, 'UNSUPPORTED_SCHEMA');

  const overloaded = assessClientDocumentBudget({
    schemaVersion: 1,
    title: 'Large',
    warnings: [],
    messages: Array.from({ length: CLIENT_PROCESSING_BUDGETS.messages + 1 }, () => ({
      role: 'assistant',
      blocks: [{ type: 'markdown', markdown: 'small' }]
    }))
  });
  assert.equal(overloaded?.ok, false);
  if (overloaded && !overloaded.ok) assert.equal(overloaded.code, 'RESOURCE_LIMIT_EXCEEDED');
});

test('removes unsafe Markdown links but preserves HTTPS links and code blocks', () => {
  const result = prepareCanonicalDocument({
    schemaVersion: 1,
    title: 'Links',
    warnings: [],
    messages: [{
      role: 'assistant',
      blocks: [{ type: 'markdown', markdown: '[safe](https://example.com) [bad](javascript:alert(1))\n\n```html\n<a href=\"javascript:alert(1)\">literal</a>\n```' }]
    }]
  });

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'UNSAFE_CONTENT');
});

test('rejects Markdown image references before client rendering', () => {
  const result = prepareCanonicalDocument({
    schemaVersion: 1,
    title: 'Images',
    warnings: [],
    messages: [{
      role: 'assistant',
      blocks: [{ type: 'markdown', markdown: '![remote image](https://example.invalid/image.png)' }]
    }]
  });

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'UNSAFE_CONTENT');
});

test('rejects dangerous mathematical commands and oversized expressions', () => {
  const dangerous = prepareCanonicalDocument({
    schemaVersion: 1,
    title: 'Math',
    warnings: [],
    messages: [{
      role: 'assistant',
      blocks: [{ type: 'markdown', markdown: String.raw`$\href{javascript:alert(1)}{click}$` }]
    }]
  });
  assert.equal(dangerous.ok, false);
  if (!dangerous.ok) assert.equal(dangerous.code, 'RESOURCE_LIMIT_EXCEEDED');

  const oversized = prepareCanonicalDocument({
    schemaVersion: 1,
    title: 'Math',
    warnings: [],
    messages: [{
      role: 'assistant',
      blocks: [{ type: 'markdown', markdown: `$${'x'.repeat(CLIENT_PROCESSING_BUDGETS.individualExpressionCharacters + 1)}$` }]
    }]
  });
  assert.equal(oversized.ok, false);
  if (!oversized.ok) assert.equal(oversized.code, 'RESOURCE_LIMIT_EXCEEDED');
});
