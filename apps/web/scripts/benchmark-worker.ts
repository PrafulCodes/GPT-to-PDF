import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fetchChatPage } from '../lib/fetch-chat';
import { createPdfDeadline, generatePdf, prewarmBrowser } from '../lib/generate-pdf';
import { parseChatGptSourceDetailed } from '../lib/chatgpt-source-adapter';
import type { CanonicalDocument } from '../lib/canonical-document';

const workerStartedAt = performance.now();
const workerCpuStart = process.cpuUsage();

type FixtureMessage = {
  role: 'user' | 'assistant';
  html: string;
};

type Fixture = {
  id: string;
  category: string;
  title: string;
  repeat: number;
  turns?: number;
  messages: FixtureMessage[];
  expectedMarkers: string[];
};

type PhaseResult<T> = {
  value: T;
  wallMs: number;
  nodeCpuMs: number;
  nodeMemory: NodeJS.MemoryUsage;
};

function argument(name: string) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

function emitPhase(name: string, event: 'start' | 'end') {
  process.stdout.write(`@@PHASE ${JSON.stringify({ name, event })}\n`);
}

async function measure<T>(name: string, operation: () => Promise<T>): Promise<PhaseResult<T>> {
  emitPhase(name, 'start');
  const startedAt = performance.now();
  const cpuStart = process.cpuUsage();
  try {
    const value = await operation();
    return {
      value,
      wallMs: performance.now() - startedAt,
      nodeCpuMs: Object.values(process.cpuUsage(cpuStart)).reduce((sum, value) => sum + value, 0) / 1000,
      nodeMemory: process.memoryUsage()
    };
  } finally {
    emitPhase(name, 'end');
  }
}

function createFixtureHtml(fixture: Fixture) {
  const turns = fixture.turns ?? fixture.messages.length;
  const messages = Array.from({ length: turns }, (_, index) =>
    fixture.messages[index % fixture.messages.length]
  ).map((message) => {
    const body = Array.from({ length: fixture.repeat }, () => message.html).join('\n');
    return `<div data-testid="conversation-turn" data-message-author-role="${message.role}"><div data-message-content>${body}</div></div>`;
  });
  return `<html><head><title>${fixture.title}</title></head><body><main>${messages.join('\n')}</main></body></html>`;
}

function phaseSummary<T>(phase: PhaseResult<T>) {
  return {
    wallMs: phase.wallMs,
    nodeCpuMs: phase.nodeCpuMs,
    nodeMemory: {
      rssBytes: phase.nodeMemory.rss,
      heapUsedBytes: phase.nodeMemory.heapUsed,
      externalBytes: phase.nodeMemory.external,
      arrayBuffersBytes: phase.nodeMemory.arrayBuffers
    }
  };
}

async function runPdf(
  name: string,
  conversation: CanonicalDocument,
  pdfOutput?: string
): Promise<Record<string, unknown>> {
  const pdfPhase = await measure(name, () =>
    generatePdf(conversation, 30_000, createPdfDeadline(30_000))
  );
  const result = pdfPhase.value;

  if (!result.ok) {
    return {
      phase: phaseSummary(pdfPhase),
      success: false,
      errorStage: result.stage,
      errorCategory: result.reason,
      ...result.timing
    };
  }

  if (pdfOutput) await writeFile(pdfOutput, result.buffer);

  return {
    phase: phaseSummary(pdfPhase),
    success: true,
    pdfBytes: result.buffer.byteLength,
    ...result.timing
  };
}

async function runWorker() {
  const fixtureId = argument('--fixture');
  const concurrency = Number(argument('--concurrency') || '1');
  const pdfOutput = argument('--pdf-output');
  if (!fixtureId || ![1, 2].includes(concurrency)) {
    throw new Error('Worker requires --fixture and --concurrency 1|2');
  }

  const fixtureFile = path.resolve(process.cwd(), 'benchmarks/fixtures.json');
  const corpus = JSON.parse(await readFile(fixtureFile, 'utf8')) as { fixtures: Fixture[] };
  const fixture = corpus.fixtures.find((candidate) => candidate.id === fixtureId);
  if (!fixture) throw new Error(`Unknown fixture: ${fixtureId}`);

  const html = createFixtureHtml(fixture);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, _init) => {
    const requestUrl = input instanceof Request ? input.url : String(input);
    if (!requestUrl.startsWith('https://chatgpt.com/share/phase0-')) {
      throw new Error('Benchmark fetch attempted an unexpected URL');
    }
    return new Response(html, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  };

  const phases: Record<string, unknown> = {};
  const generated: Record<string, unknown>[] = [];
  let browserMayBeOpen = false;
  let browserVersion: string | null = null;
  let conversation: CanonicalDocument | null = null;
  let fetchMetadata: Record<string, unknown> | null = null;
  let parseMetadata: Record<string, unknown> | null = null;
  let failureMetadata: Record<string, unknown>[] = [];

  try {
    const fetchPhase = await measure('mock_fetch', () =>
      fetchChatPage(`https://chatgpt.com/share/phase0-${fixture.id}`, 5_000)
    );
    phases.mockFetch = phaseSummary(fetchPhase);
    const fetched = fetchPhase.value;
    if (!fetched.ok) throw new Error(`Mock fetch failed: ${fetched.category}`);
    fetchMetadata = {
      durationMs: fetchPhase.wallMs,
      bytes: fetched.bytes,
      attempts: fetched.attempts,
      networkRequests: 0
    };

    const parsePhase = await measure('parse', async () => parseChatGptSourceDetailed(fetched.html));
    phases.parse = {
      ...phaseSummary(parsePhase),
      parserDurationMs: parsePhase.value.diagnostics.parseDurationMs
    };
    if (!parsePhase.value.ok) throw new Error(`Fixture parse failed: ${parsePhase.value.classification}`);
    conversation = parsePhase.value.document;
    parseMetadata = {
      messageCount: conversation.messages.length,
      stats: {
        messages: conversation.messages.length,
        equations: conversation.messages.reduce((total, message) =>
          total + message.blocks.filter((block) => block.type === 'markdown')
            .reduce((count, block) => count + (block.markdown.match(/\$\$?/g)?.length || 0), 0), 0),
        codeBlocks: conversation.messages.reduce((total, message) =>
          total + message.blocks.filter((block) => block.type === 'markdown')
            .reduce((count, block) => count + (block.markdown.match(/```/g)?.length || 0), 0), 0),
        tables: conversation.messages.reduce((total, message) =>
          total + message.blocks.filter((block) => block.type === 'markdown')
            .reduce((count, block) => count + (block.markdown.match(/^\| .* \|$/gm)?.length || 0), 0), 0),
        blockquotes: conversation.messages.reduce((total, message) =>
          total + message.blocks.filter((block) => block.type === 'markdown')
            .reduce((count, block) => count + (block.markdown.match(/^>/gm)?.length || 0), 0), 0)
      },
      textCharacters: conversation.messages.reduce((total, message) =>
        total + message.blocks.reduce((subtotal, block) =>
          subtotal + (block.type === 'markdown' ? block.markdown.length : 0), 0), 0)
    };

    const invalidUrlPhase = await measure('invalid_share_url', () =>
      fetchChatPage('https://example.invalid/share/not-a-chatgpt-share', 5_000)
    );
    failureMetadata.push({
      type: 'invalid_share_url',
      ...phaseSummary(invalidUrlPhase),
      success: invalidUrlPhase.value.ok,
      errorCategory: invalidUrlPhase.value.ok ? null : invalidUrlPhase.value.category
    });

    const cancellationController = new AbortController();
    const cancelFetch = globalThis.fetch;
    globalThis.fetch = async (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) {
        reject(new Error('Cancellation fixture did not receive an AbortSignal'));
        return;
      }
      const onAbort = () => reject(new DOMException('Synthetic request cancelled', 'AbortError'));
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
    const cancelTimer = setTimeout(() => cancellationController.abort(), 25);
    try {
      const cancelledPhase = await measure('cancelled_fetch', () =>
        fetchChatPage(
          `https://chatgpt.com/share/phase0-cancel-${fixture.id}`,
          5_000,
          { signal: cancellationController.signal }
        )
      );
      failureMetadata.push({
        type: 'caller_cancelled_fetch',
        ...phaseSummary(cancelledPhase),
        success: cancelledPhase.value.ok,
        errorCategory: cancelledPhase.value.ok ? null : cancelledPhase.value.category
      });
    } finally {
      clearTimeout(cancelTimer);
      globalThis.fetch = cancelFetch;
    }

    const expiredPhase = await measure('expired_deadline', async () =>
      generatePdf(conversation!, 30_000, createPdfDeadline(-1))
    );
    failureMetadata.push({
      type: 'expired_pdf_deadline',
      ...phaseSummary(expiredPhase),
      success: expiredPhase.value.ok,
      errorCategory: expiredPhase.value.ok ? null : expiredPhase.value.stage
    });

    const cold = await runPdf('cold_generate', conversation, pdfOutput);
    generated.push({ mode: 'cold_process_browser', ...cold });
    browserMayBeOpen = Boolean(cold.success) || Number(cold.chromiumLaunchMs) > 0;

    const warm = await runPdf('warm_generate', conversation);
    generated.push({ mode: 'warm_browser', ...warm });
    browserMayBeOpen ||= Boolean(warm.success) || Number(warm.chromiumLaunchMs) > 0;

    if (concurrency === 2) {
      const concurrentPhase = await measure('concurrent_two', async () => Promise.all([
        generatePdf(conversation!, 30_000, createPdfDeadline(30_000)),
        generatePdf(conversation!, 30_000, createPdfDeadline(30_000))
      ]));
      const results = concurrentPhase.value;
      generated.push({
        mode: 'bounded_concurrent_two',
        phase: phaseSummary(concurrentPhase),
        success: results.every((result) => result.ok),
        completedJobs: results.filter((result) => result.ok).length,
        pdfBytes: results.map((result) => result.ok ? result.buffer.byteLength : null),
        timings: results.map((result) => result.timing),
        errors: results.filter((result) => !result.ok).map((result) => ({
          stage: result.stage,
          category: result.reason
        }))
      });
      browserMayBeOpen ||= results.some((result) => result.ok || result.timing.chromiumLaunchMs > 0);
    }

    if (browserMayBeOpen) {
      const cleanupPhase = await measure('browser_cleanup', async () => {
        const browser = await prewarmBrowser();
        if (!browser) throw new Error('Shared browser was unavailable during cleanup');
        browserVersion = await browser.version();
        await browser.close();
        return true;
      });
      phases.browserCleanup = phaseSummary(cleanupPhase);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  process.stdout.write(`@@RESULT ${JSON.stringify({
    fixture: {
      id: fixture.id,
      category: fixture.category,
      inputBytes: Buffer.byteLength(html),
      repeat: fixture.repeat,
      expectedMarkers: fixture.expectedMarkers
    },
    fetch: fetchMetadata,
    parse: parseMetadata,
    phases,
    failures: failureMetadata,
    generated,
    totalNodeCpuMs: Object.values(process.cpuUsage(workerCpuStart)).reduce((sum, value) => sum + value, 0) / 1000,
    workloadWallMs: performance.now() - workerStartedAt,
    browserVersion,
    nodeVersion: process.version,
    platform: process.platform,
    architecture: process.arch
  })}\n`);
}

void runWorker().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
