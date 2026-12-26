import assert from 'node:assert/strict';
import test from 'node:test';
import { getClientIp } from './security';

test('Cloudflare client identity is explicit, strict and independent of XFF length', () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = ['NODE_ENV', 'GPTPDF_CLIENT_IP_SOURCE', 'TRUST_PROXY_HOPS']
    .map(key => [key, env[key]] as const);
  const read = (cf?: string, xff = '192.0.2.1, 192.0.2.2, 192.0.2.3') => {
    const headers = new Headers({ 'x-forwarded-for': xff });
    if (cf !== undefined) headers.set('cf-connecting-ip', cf);
    return getClientIp(new Request('https://www.gpttopdf.site/api/stats', { headers }));
  };
  try {
    env.NODE_ENV = 'production';
    env.TRUST_PROXY_HOPS = '3';
    delete env.GPTPDF_CLIENT_IP_SOURCE;
    assert.equal(read('203.0.113.8'), '192.0.2.1');
    env.GPTPDF_CLIENT_IP_SOURCE = 'cloudflare';
    assert.equal(read('203.0.113.8'), '203.0.113.8');
    assert.equal(read('203.0.113.8', '192.0.2.1'), '203.0.113.8');
    assert.equal(read('2001:db8::2', ''), '2001:db8::2');
    for (const value of [undefined, '', 'invalid', '::1%lo', '192.0.2.2, 192.0.2.3']) {
      assert.equal(read(value), 'unknown');
    }
    env.GPTPDF_CLIENT_IP_SOURCE = 'typo';
    assert.equal(read('203.0.113.8'), 'unknown');
    env.GPTPDF_CLIENT_IP_SOURCE = 'xff';
    assert.equal(read('203.0.113.8'), '192.0.2.1');
    env.NODE_ENV = 'development';
    env.TRUST_PROXY_HOPS = '0';
    env.GPTPDF_CLIENT_IP_SOURCE = 'cloudflare';
    assert.equal(read('203.0.113.8'), '127.0.0.1');
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  }
});
