import puppeteer from 'puppeteer';

async function main() {
  const mode = process.argv.includes('--mode')
    ? process.argv[process.argv.indexOf('--mode') + 1]
    : 'worker';
  const runs = Number(process.argv.includes('--runs')
    ? process.argv[process.argv.indexOf('--runs') + 1]
    : '3');
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    page.on('console', (message) => console.log('browser-console:', message.text()));
    page.on('pageerror', (error) => {
      console.log(
        'browser-pageerror:',
        error instanceof Error ? error.stack || error.message : String(error)
      );
    });
    page.on('response', (response) => {
      if (response.status() >= 400) console.log('browser-response:', response.status(), response.url());
    });
    page.on('request', (request) => {
      if (request.url().includes('/api/conversation')) {
        console.log('conversation-request:', request.method(), request.postData());
      }
    });
    await page.setRequestInterception(true);
    page.on('request', async (request) => {
      if (request.url().endsWith('/api/conversation')) {
        await request.respond({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            document: {
              schemaVersion: 1,
              title: 'Browser Worker Fixture',
              messages: [{
                role: 'assistant',
                blocks: [{
                  type: 'markdown',
                  markdown: '# Browser Worker\n\n- One\n- Two\n\n```js\nconst x = 1;\n```\n\n$E=mc^2$'
                }]
              }],
              warnings: []
            }
          })
        });
      } else {
        await request.continue();
      }
    });

    const samples = [];
    for (let run = 1; run <= runs; run += 1) {
      await page.goto(`http://localhost:3101/client-processing?mode=${mode}`, {
        waitUntil: 'networkidle2'
      });
      await page.evaluate(() => {
        const input = document.querySelector('#shareUrl') as HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, 'https://chatgpt.com/share/valid_share-123');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        (document.querySelector('main button') as HTMLButtonElement)?.click();
      });
      await page.waitForFunction(
        () => document.body.innerText.includes('Prepared:')
          || document.body.innerText.includes('Main-thread prepared:')
          || document.body.innerText.includes('The conversation could not be retrieved'),
        { timeout: 15000 }
      ).catch(() => {});
      const startedText = await page.evaluate(() => document.body.innerText);
      samples.push({
        run,
        prepared: startedText.includes('Prepared:') || startedText.includes('Main-thread prepared:')
      });
    }
    console.log(JSON.stringify({ mode, runs, samples }));
  } finally {
    await browser.close();
  }
}

void main();
