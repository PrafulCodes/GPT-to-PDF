import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'puppeteer';
import {
  createPdfDeadline,
  buildHtml,
  generatePdf,
  getChromiumLaunchArgs,
  markdownToHtml,
  renderMessagesHtml
} from './generate-pdf';
import { normalizeLatexDelimiters } from './markdown-processing';
import { restoreRenderedMathSource } from './chatgpt-source-adapter';
import type { CanonicalDocument, CanonicalMessage } from './canonical-document';
import { renderMath, renderMathSource } from './math-renderer';
import { getConversationStats } from './parse-chat';
import { bytesToMegabytes, getPdfGenerationStats } from './pdf-stats';
import {
  formatElapsedTime,
  getExportErrorMessage,
  getLoadingNotice
} from '../components/HeroInputCard';

function canonicalDocument(
  title: string,
  messages: Array<{ role: CanonicalMessage['role']; markdown: string }>
): CanonicalDocument {
  return {
    schemaVersion: 1,
    title,
    warnings: [],
    messages: messages.map((message) => ({
      role: message.role,
      blocks: [{ type: 'markdown', markdown: message.markdown }]
    }))
  };
}

test('normalizes all supported delimiter styles without changing TeX', () => {
  const source = String.raw`\(\frac{a+b}{c+d}\) and \[\sum_{n=1}^{\infty}\frac{1}{n^2}\]`;
  const normalized = normalizeLatexDelimiters(source);

  assert.equal(normalized, String.raw`$\frac{a+b}{c+d}$ and $$
\sum_{n=1}^{\infty}\frac{1}{n^2}
$$`);
});

test('recovers TeX from already-rendered KaTeX HTML', () => {
  const rendered = '<p>Before <span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">\\frac{a}{b}</annotation></semantics></math></span></span> after</p>';

  assert.match(restoreRenderedMathSource(rendered), /\$\\frac\{a\}\{b\}\$/);
});

test('renders advanced and multiline expressions as KaTeX', async () => {
  const html = await markdownToHtml(String.raw`
Inline: $\alpha + \beta + \gamma$.

$$
\begin{align}
\sum_{n=1}^{\infty} \frac{1}{n^2} &= \frac{\pi^2}{6} \\
\det\begin{pmatrix}a & b\\c & d\end{pmatrix} &= ad-bc
\end{align}
$$
`);

  assert.match(html, /class="katex"/);
  assert.match(html, /class="katex-display"|mjx-container/);
  assert.doesNotMatch(html, /katex-error/);
  assert.match(html, /α|β|γ/);
  assert.doesNotMatch(html, /<hr\b/i);
});

test('keeps literal LaTeX in fenced code blocks', async () => {
  const html = await markdownToHtml('```latex\n\\frac{a}{b}\n```');

  assert.match(html, /<pre><code class="language-latex">\\frac\{a\}\{b\}/);
  assert.doesNotMatch(html, /class="katex"/);
});

test('renders the minimal reproduction fixture and removes ChatGPT writing wrappers', async () => {
  const fixture = String.raw`:::writing{variant="standard" title="Math"}
Inline: \(E = mc^2\)

\[\frac{a+b}{\sqrt{x^2+1}}\]

\[\sum_{n=1}^{\infty}\frac{1}{n^2}\]

\[\begin{aligned}f(x)&=x^2+1\\g(x)&=\frac{1}{x+1}\end{aligned}\]
:::`;
  const html = await markdownToHtml(fixture);

  assert.equal((html.match(/class="katex-display"/g) || []).length, 3);
  assert.equal((html.match(/class="katex-error"/g) || []).length, 0);
  assert.doesNotMatch(html, /:::writing|variant="standard"/);
});

test('does not rewrite LaTeX-looking inline code', async () => {
  const html = await markdownToHtml('Use `\\(E = mc^2\\)` as a literal example.');

  assert.match(html, /<code>\\\(E = mc\^2\\\)<\/code>/);
  assert.doesNotMatch(html, /class="katex"/);
});

test('preserves legitimate Markdown horizontal rules', async () => {
  const html = await markdownToHtml('Before\n\n---\n\nAfter');

  assert.match(html, /<hr>/);
});

test('routes unsupported KaTeX environments to MathJax without duplication', () => {
  const rendered = renderMathSource(String.raw`\begin{align}f(x)&=x^2+1\\g(x)&=x+1\end{align}`, true);

  assert.equal(rendered.engine, 'mathjax');
  assert.match(rendered.html, /mjx-container/);
});

test('records the selected math engine in generated markup', async () => {
  const html = await markdownToHtml(String.raw`Inline $\alpha+\beta$`);

  assert.match(html, /math-engine-katex/);
  assert.doesNotMatch(html, /GPTPDFMATH\d+TOKEN/);
});

test('renders multiline inline math and standalone equation environments', async () => {
  const html = await markdownToHtml(String.raw`Inline: \(
a + b
\)

\begin{equation}x^2 + y^2\end{equation}`);

  assert.match(html, /class="math-expression math-engine-katex"/);
  assert.match(html, /class="math-block math-block--display math-engine-mathjax"/);
  assert.doesNotMatch(html, /\\begin\{equation\}/);
});

test('does not mistake ordinary currency for inline math', async () => {
  const html = await markdownToHtml('Prices are $5 and $10 today.');

  assert.doesNotMatch(html, /math-expression|katex/);
  assert.match(html, /\$5/);
});

test('recovers MathJax source before sanitizing its SVG output', () => {
  const rendered = renderMath(String.raw`\begin{align}a&=b\\c&=d\end{align}`, true);
  const restored = restoreRenderedMathSource(
    `<div class="MathJax_Display"><annotation encoding="application/x-tex">\\begin{align}a&amp;=b\\\\c&amp;=d\\end{align}</annotation>${rendered.html}</div>`
  );

  assert.match(restored, /\$\$[\s\S]*\\begin\{align\}/);
});

test('includes local math fonts and print-safe equation rules in the PDF document', async () => {
  const html = await buildHtml(
    canonicalDocument('Print fixture', [{ role: 'assistant', markdown: '$$\\frac{a}{b}$$' }]),
    createPdfDeadline(10_000)
  );

  assert.match(html, /@font-face/);
  assert.match(html, /page-break-inside:avoid/);
  assert.match(html, /break-inside:avoid/);
  assert.match(html, /data:font\//);
});

test('reports content-preservation statistics without message contents', () => {
  const stats = getConversationStats([
    { role: 'assistant', html: '<p>\\(x^2\\)</p><pre><code>x</code></pre><table><tr><td>x</td></tr></table>' }
  ]);

  assert.deepEqual(stats, { messages: 1, equations: 1, codeBlocks: 1, tables: 1, blockquotes: 0 });
});

test('converts PDF bytes to decimal megabytes consistently', () => {
  assert.equal(bytesToMegabytes(1_000_000), 1);
  assert.equal(bytesToMegabytes(2_500_000), 2.5);
});

test('does not present an in-memory counter when persistent stats are unavailable', async () => {
  assert.equal(await getPdfGenerationStats(), null);
});

test('renders large conversations with bounded workers and preserves message order', async () => {
  const messages: CanonicalMessage[] = Array.from({ length: 80 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
    blocks: [{ type: 'markdown', markdown: `Message ${index}` }]
  }));

  const rendered = await renderMessagesHtml(messages, createPdfDeadline(10_000));
  const positions = Array.from(rendered.matchAll(/Message (\d+)/g), (match) => Number(match[1]));

  assert.deepEqual(positions, messages.map((_, index) => index));
});

test('stops rendering when the export deadline expires', async () => {
  await assert.rejects(
    () => renderMessagesHtml(
      [{ role: 'user', blocks: [{ type: 'markdown', markdown: 'Too late' }] }],
      createPdfDeadline(-1)
    ),
    /safe execution budget/
  );
});

test('reports an expired PDF deadline before launching Chromium', async () => {
  const result = await generatePdf(
    canonicalDocument('Expired', [{ role: 'user', markdown: 'Too late' }]),
    30_000,
    createPdfDeadline(-1)
  );

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.stage, 'deadline');
    assert.match(result.reason, /safe execution budget/);
  }
});

test('cancels a pending Chromium page render and closes only its request page', async () => {
  const controller = new AbortController();
  let markRenderStarted!: () => void;
  let finishRender!: () => void;
  let closeCalls = 0;
  const renderStarted = new Promise<void>((resolve) => {
    markRenderStarted = resolve;
  });
  const page = {
    setJavaScriptEnabled: async () => undefined,
    setOfflineMode: async () => undefined,
    setRequestInterception: async () => undefined,
    on: () => undefined,


    close: async () => {
      closeCalls += 1;
      finishRender();
    },
    setContent: async () => {
      markRenderStarted();
      await new Promise<void>((resolve) => {
        finishRender = resolve;
      });
    },
    evaluate: async () => undefined,
    waitForFunction: async () => undefined,
    pdf: async () => Buffer.from('%PDF-1.4')
  } as unknown as Page;
  const browserProvider = async () => ({
    createBrowserContext: async () => ({
      newPage: async () => page,
      close: async () => page.close()
    })
  });

  const generation = generatePdf(
    canonicalDocument('Cancelled render', [{ role: 'assistant', markdown: 'Cancelled render' }]),
    5000,
    createPdfDeadline(5000),
    controller.signal,
    browserProvider
  );
  await renderStarted;
  controller.abort();

  const result = await generation;

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.stage, 'cancelled');
  assert.equal(closeCalls, 1);
});

test('closes a Chromium page created after its request has already cancelled', async () => {
  const controller = new AbortController();
  let markNewPageStarted!: () => void;
  let resolveNewPage!: (page: Page) => void;
  let markPageClosed!: () => void;
  let closeCalls = 0;
  const newPageStarted = new Promise<void>((resolve) => {
    markNewPageStarted = resolve;
  });
  const pageClosed = new Promise<void>((resolve) => {
    markPageClosed = resolve;
  });
  const pendingPage = new Promise<Page>((resolve) => {
    resolveNewPage = resolve;
  });
  const browserProvider = async () => ({
    createBrowserContext: async () => ({
      newPage: () => {
        markNewPageStarted();
        return pendingPage;
      },
      close: async () => undefined
    })
  });
  const generation = generatePdf(
    canonicalDocument('Late page', [{ role: 'assistant', markdown: 'Late page' }]),
    5000,
    createPdfDeadline(5000),
    controller.signal,
    browserProvider
  );
  await newPageStarted;
  controller.abort();

  const result = await generation;
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.stage, 'cancelled');

  resolveNewPage({
    close: async () => {
      closeCalls += 1;
      markPageClosed();
    }
  } as unknown as Page);
  await pageClosed;
  assert.equal(closeCalls, 1);
});

test('propagates rendering failures instead of producing a partial document', async () => {
  await assert.rejects(
    () => renderMessagesHtml(
      [{ role: 'assistant', blocks: [{ type: 'markdown', markdown: 'Broken $$\\notacommand$$' }] }],
      createPdfDeadline(10_000),
      1,
      async () => {
        throw new Error('rendering failed');
      }
    ),
    /rendering failed/
  );
});

test('isolates concurrent conversation renders and preserves each result order', async () => {
  const conversations: CanonicalMessage[][] = Array.from({ length: 3 }, (_, conversationIndex) =>
    Array.from({ length: 25 }, (_, messageIndex) => ({
      role: 'assistant' as const,
      blocks: [{
        type: 'markdown' as const,
        markdown: `Conversation ${conversationIndex} message ${messageIndex}`
      }]
    }))
  );

  const rendered = await Promise.all(
    conversations.map((messages) => renderMessagesHtml(messages, createPdfDeadline(10_000)))
  );

  rendered.forEach((html, conversationIndex) => {
    const positions = Array.from(
      html.matchAll(new RegExp(`Conversation ${conversationIndex} message (\\d+)`, 'g')),
      (match) => Number(match[1])
    );
    assert.deepEqual(positions, Array.from({ length: 25 }, (_, index) => index));
  });
});

test('formats elapsed export time for immediate and long-running states', () => {
  assert.equal(formatElapsedTime(0), '0s');
  assert.equal(formatElapsedTime(9), '9s');
  assert.equal(formatElapsedTime(65), '1m 05s');
});

test('shows delayed long-conversation and extended-wait notices without fake progress', () => {
  assert.equal(getLoadingNotice(3), null);
  assert.equal(
    getLoadingNotice(4),
    "This conversation is very long. We're processing it into a PDF, which may take a little longer."
  );
  assert.equal(
    getLoadingNotice(10),
    'Still working — please keep this page open while your PDF is prepared.'
  );
});

test('uses actionable server errors and a safe fallback for failed exports', () => {
  assert.equal(getExportErrorMessage({
    message: 'This conversation is too large to safely export within the time limit. Try a shorter conversation.'
  }), 'This conversation is too large to safely export within the time limit. Try a shorter conversation.');
  assert.equal(getExportErrorMessage({ error: true }), 'PDF generation failed. Please try again.');
  assert.equal(getExportErrorMessage(null, 'Retry later.'), 'Retry later.');
});


test('renderer blocks external images and unsafe links', async () => {
  const html = await buildHtml(
    canonicalDocument('Security fixture', [{
      role: 'assistant',
      markdown: [
        '![External image](https://example.invalid/tracker.png)',
        '[Safe link](https://example.com)',
        '[Unsafe link](javascript:alert%281%29)'
      ].join('\\n\\n')
    }]),
    createPdfDeadline(10000)
  );

  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /External image/);
  assert.match(html, /href="https:\/\/example\.com"/);
  assert.doesNotMatch(html, /src="https?:/);
  assert.doesNotMatch(html, /href="javascript:/i);
});


test('does not load KaTeX fonts for plain documents', async () => {
  const html = await buildHtml(
    canonicalDocument('Plain document', [{
      role: 'assistant',
      markdown: 'A simple text-only conversation.'
    }]),
    createPdfDeadline(10000)
  );

  assert.doesNotMatch(html, /@font-face/);
});

test('embeds compact WOFF2 math fonts when required', async () => {
  const html = await buildHtml(
    canonicalDocument('Math document', [{
      role: 'assistant',
      markdown: '$$\\frac{a}{b}$$'
    }]),
    createPdfDeadline(10000)
  );

  assert.match(html, /@font-face/);
  assert.match(html, /data:font\/woff2/);
  assert.doesNotMatch(html, /data:font\/ttf;/);
  assert.doesNotMatch(html, /data:font\/woff;/);
});


test('rejects oversized documents before launching Chromium', async () => {
  let launched = false;

  const document = canonicalDocument(
    'Oversized fixture',
    Array.from({ length: 6 }, () => ({
      role: 'assistant',
      markdown: 'x'.repeat(100000)
    }))
  );

  const result = await generatePdf(
    document,
    10000,
    createPdfDeadline(10000),
    undefined,
    async () => {
      launched = true;
      throw new Error('Browser must not launch');
    }
  );

  assert.equal(result.ok, false);

  if (!result.ok) {
    assert.equal(result.stage, 'resource_limit');
  }

  assert.equal(launched, false);
});

test('rejects oversized individual markdown blocks', async () => {
  await assert.rejects(
    () => buildHtml(
      canonicalDocument('Large block', [{
        role: 'assistant',
        markdown: 'x'.repeat(128001)
      }]),
      createPdfDeadline(10000)
    ),
    /Markdown block too large/
  );
});

test('rejects oversized mathematical expressions', async () => {
  await assert.rejects(
    () => markdownToHtml(
      '$$' + 'x'.repeat(8193) + '$$'
    ),
    /Mathematical complexity exceeds budget/
  );
});

test('rejects excessive mathematical expressions per block', async () => {
  await assert.rejects(
    () => markdownToHtml(
      Array.from({ length: 257 }, () => '$x$').join(' ')
    ),
    /Mathematical complexity exceeds budget/
  );
});

test('adds --disable-dev-shm-usage once without adding --no-sandbox', () => {
  const defaultArgs = getChromiumLaunchArgs();
  assert.deepEqual(defaultArgs, ['--disable-dev-shm-usage']);
  assert.equal(defaultArgs.includes('--no-sandbox'), false);

  const dedupedArgs = getChromiumLaunchArgs(['--disable-dev-shm-usage', '--lang=en-US', '--disable-dev-shm-usage', '--lang=en-US']);
  assert.deepEqual(dedupedArgs, ['--disable-dev-shm-usage', '--lang=en-US']);
  assert.equal(dedupedArgs.filter((arg) => arg === '--disable-dev-shm-usage').length, 1);
  assert.equal(dedupedArgs.includes('--no-sandbox'), false);

  const appendedArgs = getChromiumLaunchArgs(['--lang=en-US']);
  assert.deepEqual(appendedArgs, ['--lang=en-US', '--disable-dev-shm-usage']);
  assert.equal(appendedArgs.filter((arg) => arg === '--disable-dev-shm-usage').length, 1);
  assert.equal(appendedArgs.includes('--no-sandbox'), false);
});

test('numeric inline TeX leaves the next heading, table and code intact', async () => {
  const html = await markdownToHtml([
    'For an object of mass \\(1\\text{ kg}\\).',
    '', '\\[E=mc^2\\]', '', '### Scientific constants', '',
    '| Symbol | Value |', '| --- | --- |', '| $c$ | $2.99\\times10^8$ |',
    '', '```text', '+---+   $5', '```'
  ].join('\n'));
  assert.equal((html.match(/class="math-expression /g) || []).length, 3);
  assert.match(html, /class="katex-display"/);
  assert.match(html, /<h3>Scientific constants<\/h3>/);
  assert.match(html, /<table>/);
  assert.match(html, /\+---\+   \$5/);
  assert.doesNotMatch(html, /CHATGPT_PDF_CODE_|GPTPDFMATH/);
});

test('unmatched price cannot consume a following display or heading', async () => {
  const html = await markdownToHtml('Cost $5\n\n$$x^2$$\n\n## Results\n\n$x$');
  assert.match(html, /Cost \$5/);
  assert.match(html, /class="katex-display"/);
  assert.match(html, /<h2>Results<\/h2>/);
  assert.equal((html.match(/class="katex"/g) || []).length, 2);
});
