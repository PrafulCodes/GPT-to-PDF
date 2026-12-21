import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { getClientIp, parseTrustedProxyHops, readJsonBodyWithLimit } from './security';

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

test('parses TRUST_PROXY_HOPS strictly and fails closed on invalid values', () => {
  assert.equal(parseTrustedProxyHops(undefined), 0);
  assert.equal(parseTrustedProxyHops(''), 0);
  assert.equal(parseTrustedProxyHops('0'), 0);
  assert.equal(parseTrustedProxyHops('1'), 1);
  assert.equal(parseTrustedProxyHops('3'), 3);
  assert.equal(parseTrustedProxyHops('10'), 10);

  for (const invalid of [
    '-1',
    '1.5',
    'abc',
    '01',
    ' 1',
    '1 ',
    ' 1 ',
    '11',
    '999999999999999999999',
    '+1',
    'NaN',
    'Infinity'
  ]) {
    assert.equal(parseTrustedProxyHops(invalid), 0, `expected ${JSON.stringify(invalid)} to fail closed`);
  }
});

test('getClientIp fails closed in production and selects deterministically from X-Forwarded-For right-to-left', () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousHops = process.env.TRUST_PROXY_HOPS;
  const env = process.env as Record<string, string | undefined>;
  // Proxy-chain order (left to right): [client/spoofed, ..., proxyN, closestProxy]
  // With TRUST_PROXY_HOPS=N, the Nth entry from the right is selected deterministically.
  const req = new Request('https://gpttopdf.site', {
    headers: { 'x-forwarded-for': '192.0.2.250, 198.51.100.99, 203.0.113.7' }
  });

  try {
    // Development fallback remains local-only when TRUST_PROXY_HOPS is unset/0
    env.NODE_ENV = 'development';
    delete env.TRUST_PROXY_HOPS;
    assert.equal(getClientIp(req), '127.0.0.1');

    // Production fails closed when unset, 0, or malformed
    env.NODE_ENV = 'production';
    delete env.TRUST_PROXY_HOPS;
    assert.equal(getClientIp(req), 'unknown');

    env.TRUST_PROXY_HOPS = '0';
    assert.equal(getClientIp(req), 'unknown');

    env.TRUST_PROXY_HOPS = 'invalid';
    assert.equal(getClientIp(req), 'unknown');

    // Missing or empty X-Forwarded-For fails closed even when TRUST_PROXY_HOPS is enabled
    env.TRUST_PROXY_HOPS = '1';
    assert.equal(getClientIp(new Request('https://gpttopdf.site')), 'unknown');
    assert.equal(getClientIp(new Request('https://gpttopdf.site', { headers: { 'x-forwarded-for': '' } })), 'unknown');
    assert.equal(getClientIp(new Request('https://gpttopdf.site', { headers: { 'x-forwarded-for': '   ,  ' } })), 'unknown');

    // Spoofed leftmost IP is ignored when selecting from the right
    env.TRUST_PROXY_HOPS = '1';
    assert.equal(getClientIp(req), '203.0.113.7');

    // Multiple trusted hops select the Nth entry from the right
    env.TRUST_PROXY_HOPS = '2';
    assert.equal(getClientIp(req), '198.51.100.99');

    // More trusted hops than available entries fails closed
    env.TRUST_PROXY_HOPS = '4';
    assert.equal(getClientIp(req), 'unknown');

    // Whitespace around comma-separated entries is trimmed deterministically
    const spacedReq = new Request('https://gpttopdf.site', {
      headers: { 'x-forwarded-for': ' 192.0.2.1 ,  198.51.100.99 ,  203.0.113.7 ' }
    });
    env.TRUST_PROXY_HOPS = '1';
    assert.equal(getClientIp(spacedReq), '203.0.113.7');

    // Valid IPv6 and mixed IPv4/IPv6 chains
    const ipv6Req = new Request('https://gpttopdf.site', {
      headers: { 'x-forwarded-for': '192.0.2.250, 2001:db8::1' }
    });
    assert.equal(getClientIp(ipv6Req), '2001:db8::1');

    const mixedReq = new Request('https://gpttopdf.site', {
      headers: { 'x-forwarded-for': '2001:db8::99, 198.51.100.50, 2001:db8::1' }
    });
    env.TRUST_PROXY_HOPS = '2';
    assert.equal(getClientIp(mixedReq), '198.51.100.50');

    // Malformed IP at selected index fails closed
    const badIpReq = new Request('https://gpttopdf.site', {
      headers: { 'x-forwarded-for': '198.51.100.99, not-an-ip' }
    });
    env.TRUST_PROXY_HOPS = '1';
    assert.equal(getClientIp(badIpReq), 'unknown');
  } finally {
    env.NODE_ENV = previousNodeEnv;
    if (previousHops === undefined) delete env.TRUST_PROXY_HOPS;
    else env.TRUST_PROXY_HOPS = previousHops;
  }
});
