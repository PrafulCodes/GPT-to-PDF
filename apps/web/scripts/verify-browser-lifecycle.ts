import assert from 'node:assert/strict';
import {
  generatePdf,
  prewarmBrowser
} from '../lib/generate-pdf';
import type { CanonicalDocument } from '../lib/canonical-document';

async function main() {
  const [first, second] = await Promise.all([
    prewarmBrowser(),
    prewarmBrowser()
  ]);

  assert.ok(first && second);
  assert.equal(first, second);

  console.log('Single-flight browser initialization: PASS');

  try {
    const originalContexts = first.browserContexts().length;

    const a = await first.createBrowserContext();
    const b = await first.createBrowserContext();

    try {
      await a.setCookie({
        name: 'isolation-test',
        value: 'private',
        domain: 'example.invalid'
      });

      assert.ok(
        (await a.cookies()).some(
          cookie => cookie.name === 'isolation-test'
        )
      );

      assert.ok(
        !(await b.cookies()).some(
          cookie => cookie.name === 'isolation-test'
        )
      );

      console.log('Browser context storage isolation: PASS');
    } finally {
      await a.close();
      await b.close();
    }

    const document: CanonicalDocument = {
      schemaVersion: 1,
      title: 'Lifecycle verification',
      warnings: [],
      messages: [{
        role: 'assistant',
        blocks: [{
          type: 'markdown',
          markdown: 'Browser lifecycle regression test.'
        }]
      }]
    };

    for (let i = 1; i <= 3; i++) {
      const result = await generatePdf(document);

      assert.ok(result.ok, JSON.stringify(result));

      assert.equal(
        first.browserContexts().length,
        originalContexts
      );

      console.log(`PDF ${i}: PASS — context cleaned up`);
    }

    const warmBrowser = await prewarmBrowser();

    assert.equal(warmBrowser, first);

    console.log('Warm browser reuse: PASS');

  } finally {
    await first.close();
  }

  const recovered = await prewarmBrowser();

  assert.ok(recovered);
  assert.notEqual(recovered, first);

  try {
    assert.equal(recovered.connected, true);
    console.log('Browser recovery after disconnect: PASS');
  } finally {
    await recovered.close();
  }

  console.log('ALL LIFECYCLE TESTS PASSED');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
