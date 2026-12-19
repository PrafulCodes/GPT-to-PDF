import assert from 'node:assert/strict';
import test from 'node:test';
import { createPdfStatsStore } from './pdf-stats';

test('reads historical counters without losing byte precision', async () => {
  const store = createPdfStatsStore(async () => [{
    totalCount: BigInt(33701),
    totalBytes: BigInt('38454008902')
  }]);

  assert.deepEqual(await store.read(), {
    pdfGeneratedCount: 33701,
    pdfGeneratedBytes: 38454008902
  });
});

test('increments counters with a single parameterized query', async () => {
  let calls = 0;

  const store = createPdfStatsStore(async (sql, ...values) => {
    calls++;

    assert.match(sql.join(''), /UPDATE "PdfCounter"/);
    assert.match(sql.join(''), /INSERT INTO "PdfCounterCheckpoint"/);
    assert.deepEqual(values, [BigInt(100000)]);

    return [{
      totalCount: BigInt(33702),
      totalBytes: BigInt('38454108902')
    }];
  });

  assert.deepEqual(await store.increment(100000), {
    pdfGeneratedCount: 33702,
    pdfGeneratedBytes: 38454108902
  });

  assert.equal(calls, 1);
});

test('does not fabricate missing persistent counters', async () => {
  const store = createPdfStatsStore(async () => []);

  assert.equal(await store.read(), null);
  assert.equal(await store.increment(1000), null);
});

test('rejects invalid PDF bytes before querying PostgreSQL', async () => {
  const store = createPdfStatsStore(async () => {
    throw new Error('Database must not be called');
  });

  await assert.rejects(() => store.increment(-1), /Invalid PDF/);
  await assert.rejects(() => store.increment(0), /Invalid PDF/);
  await assert.rejects(() => store.increment(1.5), /Invalid PDF/);
});
