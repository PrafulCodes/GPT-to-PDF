import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANONICAL_DOCUMENT_SCHEMA_VERSION,
  validateCanonicalDocument
} from './canonical-document';
import { parseChatGptSourceDetailed, chatGptHtmlToMarkdown } from './chatgpt-source-adapter';

test('accepts a valid canonical document and preserves block order', () => {
  const result = validateCanonicalDocument({
    schemaVersion: CANONICAL_DOCUMENT_SCHEMA_VERSION,
    title: 'Canonical fixture',
    messages: [{
      role: 'assistant',
      blocks: [
        { type: 'markdown', markdown: '# Heading\n\n- nested\n- formatting\n\n```js\nconst x = 1;\n```' },
        { type: 'media', media: {
          type: 'image',
          provider: 'chatgpt',
          opaqueId: 'synthetic-media-1',
          alternativeText: 'Synthetic image',
          availability: 'unknown'
        } }
      ]
    }],
    warnings: []
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.document.messages[0].blocks.length, 2);
  }
});

test('rejects unsupported schema versions and invalid block types', () => {
  const schema = validateCanonicalDocument({
    schemaVersion: 2,
    title: 'Unsupported',
    messages: [],
    warnings: []
  });
  assert.equal(schema.ok, false);
  if (!schema.ok) assert.equal(schema.code, 'unsupported-schema');

  const block = validateCanonicalDocument({
    schemaVersion: 1,
    title: 'Invalid',
    messages: [{ role: 'user', blocks: [{ type: 'html', html: '<script>x</script>' }] }],
    warnings: []
  });
  assert.equal(block.ok, false);
  if (!block.ok) assert.equal(block.code, 'invalid-document');
});

test('ChatGPT adapter produces Markdown blocks with math, code and tables', () => {
  const markdown = chatGptHtmlToMarkdown(`
    <h2>Heading</h2>
    <p><strong>Bold</strong> and <code>inline</code></p>
    <pre><code>const x = 1;</code></pre>
    <table><tr><th>Name</th></tr><tr><td>Fixture</td></tr></table>
    <p>\\(x^2\\)</p>
  `);

  assert.match(markdown, /^## Heading/m);
  assert.match(markdown, /\*\*Bold\*\*/);
  assert.match(markdown, /`inline`/);
  assert.match(markdown, /```/);
  assert.match(markdown, /\| Name \|/);
  assert.match(markdown, /\$\$?/);
});

test('ChatGPT source adapter preserves DOM message order and canonical schema', () => {
  const result = parseChatGptSourceDetailed(`
    <html><body>
      <div data-testid="conversation-turn" data-message-author-role="user">
        <div data-message-content><p>Question</p></div>
      </div>
      <div data-testid="conversation-turn" data-message-author-role="assistant">
        <div data-message-content><p>Answer</p></div>
      </div>
    </body></html>
  `);

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.document.schemaVersion, 1);
  assert.deepEqual(result.document.messages.map((message) => message.role), ['user', 'assistant']);
  assert.match(result.document.messages[0].blocks[0].type === 'markdown'
    ? result.document.messages[0].blocks[0].markdown
    : '', /Question/);
});

test('sanitizes executable HTML and unsafe links while preserving code literals', () => {
  const markdown = chatGptHtmlToMarkdown(`
    <p onclick="alert(1)"><script>alert(1)</script>Hello
      <a href="javascript:alert(1)">unsafe</a>
      <a href="//evil.example">protocol relative</a>
      <img src="https://evil.example/private.png" alt="private">
    </p>
    <pre><code>&lt;script&gt;literal&lt;/script&gt;</code></pre>
  `);

  assert.doesNotMatch(markdown, /onclick=|javascript:|evil\.example|alert\(1\)/);
  assert.match(markdown, /Hello/);
  assert.match(markdown, /&lt;script&gt;literal&lt;\/script&gt;|<script>literal<\/script>/);
});

test('rejects extra properties and excessive warning structures', () => {
  const extra = validateCanonicalDocument({
    schemaVersion: 1,
    title: 'Extra',
    messages: [{ role: 'user', blocks: [{ type: 'markdown', markdown: 'safe' }], secret: true }],
    warnings: []
  });
  assert.equal(extra.ok, false);

  const warnings = validateCanonicalDocument({
    schemaVersion: 1,
    title: 'Warnings',
    messages: [{ role: 'user', blocks: [{ type: 'markdown', markdown: 'safe' }] }],
    warnings: Array.from({ length: 101 }, (_, index) => ({
      code: 'unsupported-content',
      message: `Warning ${index}`
    }))
  });
  assert.equal(warnings.ok, false);
});
