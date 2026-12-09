import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acquireConversationRetrievalSlot,
  runFallbackWindow
} from './abuse-protection';

test('fallback rate-limit storage stays bounded and fails closed at capacity', () => {
  const first = runFallbackWindow('bounded-test-0', 2, 60_000);
  assert.equal(first.success, true);

  for (let index = 1; index < 10_000; index += 1) {
    assert.equal(runFallbackWindow(`bounded-test-${index}`, 2, 60_000).success, true);
  }

  const overflow = runFallbackWindow('bounded-test-overflow', 2, 60_000);
  assert.equal(overflow.success, false);
  assert.equal(overflow.remaining, 0);

  assert.equal(runFallbackWindow('bounded-test-0', 2, 60_000).success, true);
  assert.equal(runFallbackWindow('bounded-test-0', 2, 60_000).success, false);
});

test('retrieval concurrency is bounded independently and double release is safe', async () => {
  const slots = await Promise.all(
    Array.from({ length: 10 }, () => acquireConversationRetrievalSlot())
  );
  assert.equal(slots.every((slot) => slot.acquired), true);

  const busy = await acquireConversationRetrievalSlot();
  assert.equal(busy.acquired, false);

  await Promise.all(slots.map((slot) => slot.acquired ? slot.release() : Promise.resolve()));
  await Promise.all(slots.map((slot) => slot.acquired ? slot.release() : Promise.resolve()));

  const afterRelease = await acquireConversationRetrievalSlot();
  assert.equal(afterRelease.acquired, true);
  if (afterRelease.acquired) await afterRelease.release();
});
