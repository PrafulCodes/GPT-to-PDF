import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/conversation/route';
import {
  MAX_CANONICAL_RESPONSE_BYTES,
  retrieveCanonicalConversation,
  serializeCanonicalConversation
} from './conversation-retrieval';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('retrieval route rejects malformed and unsupported share input', async () => {
  const malformed = await POST(new NextRequest('http://localhost/api/conversation', {
    method: 'POST',
    body: '{',
    headers: { 'content-type': 'application/json' }
  }));
  assert.equal(malformed.status, 400);

  const unsupported = await POST(new NextRequest('http://localhost/api/conversation', {
    method: 'POST',
    body: JSON.stringify({ shareUrl: 'https://example.com/share/valid_share-123' }),
    headers: { 'content-type': 'application/json' }
  }));
  assert.equal(unsupported.status, 400);
  const payload = await unsupported.json();
  assert.equal(payload.ok, false);
  assert.equal(payload.error.code, 'INVALID_SHARE_URL');
});

test('retrieval route returns canonical JSON without PDF counters or raw HTML', async () => {
  globalThis.fetch = async (_input, init) => {
    const signal = init?.signal;
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const html = `
      <html><head><title>Retrieval fixture</title></head><body>
        <div data-testid="conversation-turn" data-message-author-role="user">
          <div data-message-content><p>Question</p></div>
        </div>
        <div data-testid="conversation-turn" data-message-author-role="assistant">
          <div data-message-content><p>Answer <strong>with formatting</strong></p></div>
        </div>
      </body></html>
    `;
    return new Response(html, {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-length': String(Buffer.byteLength(html)) }
    });
  };

  const response = await POST(new NextRequest('http://localhost/api/conversation', {
    method: 'POST',
    body: JSON.stringify({ shareUrl: 'https://chatgpt.com/share/valid_share-123' }),
    headers: { 'content-type': 'application/json', 'user-agent': 'retrieval-test' }
  }));

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-canonical-schema-version'), '1');

  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.document.schemaVersion, 1);
  assert.deepEqual(payload.document.messages.map((message: { role: string }) => message.role), ['user', 'assistant']);
  assert.doesNotMatch(JSON.stringify(payload), /<html>|<!doctype/i);
  assert.equal(payload.document.messages[0].blocks[0].type, 'markdown');
});

test('bounded serialization returns one JSON payload below the response limit', () => {
  const document = {
    schemaVersion: 1 as const,
    title: 'Small',
    warnings: [],
    messages: [{
      role: 'assistant' as const,
      blocks: [{ type: 'markdown' as const, markdown: 'Small response' }]
    }]
  };

  const serialized = serializeCanonicalConversation(document);
  assert.equal(serialized.ok, true);
  if (serialized.ok) {
    assert.equal(serialized.bytes, Buffer.byteLength(serialized.json, 'utf8'));
    assert.ok(serialized.bytes < MAX_CANONICAL_RESPONSE_BYTES);
  }
});

test('cancellation stops retrieval before upstream fetch', async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await retrieveCanonicalConversation(
    'https://chatgpt.com/share/valid_share-123',
    { signal: controller.signal }
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'REQUEST_CANCELLED');
});
