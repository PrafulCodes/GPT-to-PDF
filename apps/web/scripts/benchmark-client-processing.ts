import { performance } from 'node:perf_hooks';
import { prepareCanonicalDocument } from '../lib/client-document-processing';

const runs = Number(process.argv.includes('--runs')
  ? process.argv[process.argv.indexOf('--runs') + 1]
  : '20');

const document = {
  schemaVersion: 1 as const,
  title: 'Server and client preparation fixture',
  warnings: [],
  messages: [{
    role: 'assistant' as const,
    blocks: [{
      type: 'markdown' as const,
      markdown: '# Heading\n\n- One\n- Two\n\n```js\nconst x = 1;\n```\n\n$E=mc^2$\n\n| Name | Count |\n| --- | --- |\n| Alpha | 7 |'
    }]
  }]
};

const samples = [];
for (let run = 1; run <= runs; run += 1) {
  const startedAt = performance.now();
  const result = prepareCanonicalDocument(document, Date.now());
  samples.push({
    run,
    success: result.ok,
    elapsedMs: performance.now() - startedAt,
    preparedOutputBytes: result.ok
      ? Buffer.byteLength(JSON.stringify(result.document), 'utf8')
      : null
  });
}

console.log(JSON.stringify({
  environment: 'node',
  runs,
  nodeVersion: process.version,
  samples
}, null, 2));
