import assert from 'node:assert/strict';
import test from 'node:test';
import { readRedisStats } from './pdf-stats';

test('reads both PDF counters with one Redis command', async () => {
  const calls: string[][] = [];
  const stats = await readRedisStats({
    mget: async (countKey, bytesKey) => {
      calls.push([countKey, bytesKey]);
      return ['42', 1_500_000];
    }
  });

  assert.deepEqual(calls, [['pdf_generated_count', 'pdf_generated_bytes']]);
  assert.deepEqual(stats, { pdfGeneratedCount: 42, pdfGeneratedBytes: 1_500_000 });
});
