import assert from 'node:assert/strict';
import { db } from '@repo/db';
import {
  getPdfGenerationStats,
  incrementPdfGenerationStats
} from '../lib/pdf-stats';

async function main() {
  const url = new URL(process.env.DATABASE_URL || '');

  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/gpttopdf_test');

  const initial = await getPdfGenerationStats();

  assert.deepEqual(initial, {
    pdfGeneratedCount: 33701,
    pdfGeneratedBytes: 38454008902
  });

  console.log('Historical counter restoration: PASS');

  const results = await Promise.all(
    Array.from({ length: 23 }, (_, index) =>
      incrementPdfGenerationStats(1000 + index)
    )
  );

  assert.ok(results.every(Boolean));

  const expectedBytes = 38454008902 +
    Array.from({ length: 23 }, (_, index) => 1000 + index)
      .reduce((a, b) => a + b, 0);

  const final = await getPdfGenerationStats();

  assert.deepEqual(final, {
    pdfGeneratedCount: 33724,
    pdfGeneratedBytes: expectedBytes
  });

  console.log('23 concurrent increments: PASS');
  console.log('Final statistics:', final);

  const checkpoints = await db.$queryRaw<Array<{
    totalCount: bigint;
    newExports: bigint;
  }>>`
    SELECT "totalCount", "newExports"
    FROM "PdfCounterCheckpoint"
    ORDER BY "totalCount"
  `;

  assert.deepEqual(
    checkpoints.map(row => Number(row.totalCount)),
    [33701, 33711, 33721]
  );

  assert.deepEqual(
    checkpoints.map(row => Number(row.newExports)),
    [0, 10, 20]
  );

  console.log('Every-tenth-export checkpoints: PASS');
  console.log('ALL POSTGRESQL COUNTER TESTS PASSED');
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
