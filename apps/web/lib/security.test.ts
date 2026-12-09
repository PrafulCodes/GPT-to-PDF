import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { readJsonBodyWithLimit } from './security';

test('cancels a request body read when its request signal aborts', async () => {
  const controller = new AbortController();
  const request = new NextRequest('http://localhost/api/generate-pdf', {
    method: 'POST',
    body: '{"url":"https://chatgpt.com/share/example"}',
    signal: controller.signal
  });
  const pending = readJsonBodyWithLimit(request, 1024);
  controller.abort();

  const result = await pending;

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.cancelled, true);
});
