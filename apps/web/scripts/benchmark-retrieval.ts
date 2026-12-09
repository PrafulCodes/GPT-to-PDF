import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { retrieveCanonicalConversation, serializeCanonicalConversation } from '../lib/conversation-retrieval';

type FixtureMessage = {
  role: 'user' | 'assistant';
  html: string;
};

type Fixture = {
  id: string;
  title: string;
  repeat: number;
  turns?: number;
  messages: FixtureMessage[];
};

async function main() {
  const fixtureId = process.argv.includes('--fixture')
    ? process.argv[process.argv.indexOf('--fixture') + 1]
    : 'mixed-formatting';
  const runs = Number(process.argv.includes('--runs')
    ? process.argv[process.argv.indexOf('--runs') + 1]
    : '3');

  const webDir = path.resolve(process.cwd());
  const corpus = JSON.parse(
    await readFile(path.join(webDir, 'benchmarks', 'fixtures.json'), 'utf8')
  ) as { fixtures: Fixture[] };
  const fixture = corpus.fixtures.find((candidate) => candidate.id === fixtureId);
  if (!fixture) throw new Error(`Unknown fixture: ${fixtureId}`);

  const turns = fixture.turns ?? fixture.messages.length;
  const html = `<html><head><title>${fixture.title}</title></head><body><main>${Array.from({ length: turns }, (_, index) => {
    const message = fixture.messages[index % fixture.messages.length];
    const body = Array.from({ length: fixture.repeat }, () => message.html).join('\n');
    return `<div data-testid="conversation-turn" data-message-author-role="${message.role}">
      <div data-message-content>${body}</div>
    </div>`;
  }).join('\n')}</main></body></html>`;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(html))
    }
  });

  try {
    const samples = [];
    for (let run = 1; run <= runs; run += 1) {
      const startedAt = performance.now();
      const cpuStartedAt = process.cpuUsage();
      const result = await retrieveCanonicalConversation(
        `https://chatgpt.com/share/phase3-${fixtureId}-${run}`
      );
      const cpu = process.cpuUsage(cpuStartedAt);
      const elapsedMs = performance.now() - startedAt;
      let canonicalBytes: number | null = null;
      if (result.ok) {
        const serialized = serializeCanonicalConversation(result.document);
        canonicalBytes = serialized.ok ? serialized.bytes : null;
      }
      samples.push({
        run,
        success: result.ok,
        elapsedMs,
        nodeCpuMs: (cpu.user + cpu.system) / 1000,
        inputBytes: Buffer.byteLength(html),
        canonicalResponseBytes: canonicalBytes,
        extractionParsingMs: result.ok ? result.parsingDurationMs : null,
        upstreamDurationMs: result.ok ? result.upstreamDurationMs : null,
        chromiumSubprocessCount: 0,
        peakNodeRssBytes: process.memoryUsage().rss
      });
    }

    console.log(JSON.stringify({
      fixtureId,
      runs,
      networkAccess: 'mocked',
      chromiumSubprocessCount: 0,
      nodeVersion: process.version,
      samples
    }, null, 2));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void main();
