import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import {
  CLIENT_RESPONSE_BYTE_BUDGET,
  retrieveCanonicalDocumentForClient
} from './client-conversation-retrieval';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('client retrieval consumes a bounded canonical JSON response', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    ok: true,
    document: {
      schemaVersion: 1,
      title: 'Client retrieval fixture',
      messages: [{
        role: 'assistant',
        blocks: [{ type: 'markdown', markdown: 'Hello' }]
      }],
      warnings: []
    }
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

  const result = await retrieveCanonicalDocumentForClient('https://chatgpt.com/share/valid_share-123');
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.document.schemaVersion, 1);
    assert.ok(result.responseBytes <= CLIENT_RESPONSE_BYTE_BUDGET);
  }
});

test('client retrieval rejects unsupported schema responses', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    ok: true,
    document: {
      schemaVersion: 99,
      title: 'Unsupported',
      messages: [],
      warnings: []
    }
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

  const result = await retrieveCanonicalDocumentForClient('https://chatgpt.com/share/valid_share-123');
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'UNSUPPORTED_SCHEMA');
});

test('client retrieval aborts before parsing an unsuccessful response', async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await retrieveCanonicalDocumentForClient(
    'https://chatgpt.com/share/valid_share-123',
    controller.signal
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'CANCELLED');
});
