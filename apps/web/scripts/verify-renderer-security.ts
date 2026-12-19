import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer';
import {
  securePdfPage,
  generatePdf
} from '../lib/generate-pdf';

async function main() {
  let networkHits = 0;

  const server = http.createServer((_req, res) => {
    networkHits++;
    res.end('Unexpected network request');
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();

  assert.ok(address && typeof address !== 'string');

  const target = `http://127.0.0.1:${address.port}/blocked`;

  let browser;

  try {
    browser = await puppeteer.launch({
      headless: true,
      executablePath: process.env.CHROME_PATH || undefined
    });

    console.log('Chromium:', await browser.version());

    const page = await browser.newPage();

    await securePdfPage(page);

    await page.setContent(`
      <html>
        <body>
          <script>
            document.body.setAttribute('data-executed', 'yes');
          </script>
          <img src="${target}">
          <p>Renderer security fixture</p>
        </body>
      </html>
    `, {
      waitUntil: 'load',
      timeout: 10000
    });

    const executed = await page.evaluate(
      () => document.body.hasAttribute('data-executed')
    );

    assert.equal(executed, false);
    assert.equal(networkHits, 0);

    console.log('JavaScript execution: BLOCKED');
    console.log('External HTTP requests: BLOCKED');

    await page.close();

    const result = await generatePdf({
      schemaVersion: 1,
      title: 'GPTtoPDF Security Verification',
      warnings: [],
      messages: [{
        role: 'assistant',
        blocks: [{
          type: 'markdown',
          markdown: String.raw`
# PDF rendering verification

This is a security regression test.

Inline mathematics: \(\frac{a}{b}\)

\[
\begin{aligned}
f(x)&=x^2+1\\
g(x)&=x+1
\end{aligned}
\]

| Feature | Status |
|---|---|
| Tables | Working |
| Markdown | Working |

\`console.log("hello")\`
`
        }]
      }]
    }, 30000, undefined, undefined, async () => browser!);

    assert.ok(result.ok, JSON.stringify(result));

    assert.equal(
      result.buffer.subarray(0, 4).toString(),
      '%PDF'
    );

    const destination = path.join(
      os.homedir(),
      'Downloads',
      'gpttopdf-renderer-security.pdf'
    );

    await writeFile(destination, result.buffer);

    console.log('PDF generation: PASS');
    console.log('PDF bytes:', result.buffer.byteLength);
    console.log('Timings:', result.timing);
    console.log('Saved:', destination);
    console.log('RENDERER SECURITY SMOKE TEST PASSED');

  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
