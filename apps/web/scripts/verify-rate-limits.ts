import assert from 'node:assert/strict';
import { db } from '@repo/db';
import { getClientIp } from '../lib/security';
import {
  enforceGenerateRateLimits,
  enforceStatsRateLimit,
  enforceTelemetryRateLimit,
  normalizeRateIdentity,
  acquirePdfConcurrencySlot
} from '../lib/abuse-protection';

async function main() {
  const url = new URL(process.env.DATABASE_URL || '');

  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/gpttopdf_test');

  const req = new Request('https://gpttopdf.site', {
    headers: {
      'x-forwarded-for': '198.51.100.99, 203.0.113.7'
    }
  });

  process.env.TRUST_PROXY_HOPS = '1';
  assert.equal(getClientIp(req), '203.0.113.7');
  console.log('Trusted proxy client IP extraction: PASS');

  const results = await Promise.all(
    Array.from({ length: 25 }, () =>
      enforceGenerateRateLimits('203.0.113.20')
    )
  );

  assert.equal(results.filter(r => r.success).length, 10);
  assert.equal(results.filter(r => !r.success).length, 15);
  assert.ok(results.every(r => !r.unavailable));

  console.log('Concurrent per-IP rate limiting: PASS');

  assert.equal(
    (await enforceGenerateRateLimits('203.0.113.21')).success,
    true
  );

  console.log('Independent client quotas: PASS');

  assert.equal(
    normalizeRateIdentity('::ffff:192.0.2.1'),
    '192.0.2.1'
  );

  assert.equal(
    normalizeRateIdentity('2001:db8:1234:5678::1'),
    normalizeRateIdentity('2001:db8:1234:5678::99')
  );

  for (let i = 1; i <= 10; i++) {
    assert.equal(
      (await enforceGenerateRateLimits(
        `2001:db8:1234:5678::${i}`
      )).success,
      true
    );
  }

  assert.equal(
    (await enforceGenerateRateLimits(
      '2001:db8:1234:5678::99'
    )).success,
    false
  );

  console.log('IPv6 address rotation protection: PASS');

  process.env.RATE_LIMIT_GENERATE_DAILY_BUDGET = '22';

  assert.equal(
    (await enforceGenerateRateLimits('203.0.113.22')).success,
    true
  );

  assert.equal(
    (await enforceGenerateRateLimits('203.0.113.23')).success,
    false
  );

  console.log('Shared global request budget: PASS');

  const stats = await Promise.all(
    Array.from({ length: 65 }, () =>
      enforceStatsRateLimit('203.0.113.30')
    )
  );

  assert.equal(stats.filter(r => r.success).length, 60);
  console.log('Statistics rate limit: PASS');

  const telemetry = await Promise.all(
    Array.from({ length: 12 }, () =>
      enforceTelemetryRateLimit('203.0.113.31')
    )
  );

  assert.equal(telemetry.filter(r => r.success).length, 10);
  console.log('Telemetry rate limit: PASS');

  const slot = await acquirePdfConcurrencySlot();

  assert.equal(slot.acquired, true);
  assert.equal(
    (await acquirePdfConcurrencySlot()).acquired,
    false
  );

  if (slot.acquired) {
    await slot.release();
    await slot.release();
  }

  console.log('PDF backpressure and safe release: PASS');

  delete process.env.RATE_LIMIT_SECRET;

  const unavailable = await enforceGenerateRateLimits(
    '203.0.113.40'
  );

  assert.equal(unavailable.success, false);
  assert.equal(unavailable.unavailable, true);

  console.log('Production fail-closed protection: PASS');
  console.log('ALL RATE LIMIT TESTS PASSED');
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
