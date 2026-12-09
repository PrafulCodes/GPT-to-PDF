# GPTtoPDF 2.0 - Phase 4: Shared Client Processing Report

**Status:** implemented and locally verified; production deployment remains gated  
**Date:** 2026-12-09

## A. Executive summary

Phase 4 adds a lazy, one-job Web Worker for preparing canonical documents on the client. It consumes CanonicalDocument v1, validates it, normalizes Markdown and mathematics source, removes executable/raw HTML and unsafe links, and returns a temporary prepared-document representation.

The existing homepage and `/api/generate-pdf` workflow remain unchanged. The experiment is isolated at `/client-processing` and in the opt-in `experimental=client-processing` homepage mode. No browser-native PDF engine or final PDF renderer was introduced.

## B. Processing ownership

| Operation | Server | Main thread | Worker | Justification |
| --- | --- | --- | --- | --- |
| Public-share retrieval | Upstream fetch and extraction | Response consumption | No | Server already owns HTTP/access controls |
| Canonical validation | Shared service | Retrieval validation | Shared validation | Both trust boundaries validate |
| Markdown normalization | No | No | Yes | Portable and moved off the main thread |
| LaTeX source normalization | No | No | Yes | Preserves expression source |
| Expression identification | No | No | Yes | Worker-compatible source scan |
| Unsafe HTML/link sanitization | Source adapter | No | Yes | Revalidates untrusted client data |
| Prepared representation | No | No | Yes | Temporary, renderer-independent result |
| PDF page layout | No | No | No | Deferred to later renderer investigation |
| Puppeteer/Chromium | PDF generation only | No | No | Must remain server-side |
| Mathematical layout rendering | PDF path only | No | No | No KaTeX/MathJax layout is executed in the Worker |

## C. Architecture

Authoritative modules:

- [canonical-document.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.ts)
- [markdown-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/markdown-processing.ts)
- [client-document-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-document-processing.ts)
- [client-conversation-retrieval.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-conversation-retrieval.ts)
- [client-processing-worker.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing-worker.ts)
- [client-processing.worker.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing.worker.ts)
- [client-processing-manager.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing-manager.ts)

The prepared result is separate from CanonicalDocument. It contains no PDF layout or engine state.

Worker protocol:

```ts
type ProcessingRequest = {
  type: 'process';
  jobId: string;
  document: CanonicalDocument;
  coldWorkerInitializationMs?: number;
};

type CancellationRequest = {
  type: 'cancel';
  jobId: string;
};

type ProcessingResponse =
  | { type: 'progress'; jobId: string; phase: 'validating' | 'normalizing' | 'preparing-math' | 'serializing'; processedUnits: number; totalUnits: number }
  | { type: 'success'; jobId: string; result: PreparedDocument; transferBytes: number }
  | { type: 'failure'; jobId: string; result: ClientProcessingResult };
```

Only one active job is owned by the manager. Stale messages are ignored by exact `jobId` matching. A hard deadline terminates the request-owned Worker and rejects the active promise.

## D. Resource budgets

Client response consumption:

- 16 MiB maximum canonical JSON response.
- Streamed response reads; misleading or missing Content-Length is not trusted.
- Decoded text is parsed once and the response is not reserialized for transport.

Client processing:

- 1000 messages.
- 50 blocks per message.
- 5 MiB total Markdown text.
- 500 mathematical expressions.
- 64 KiB maximum individual expression.
- 8 MiB prepared output.
- 10-second processing deadline.
- One active Worker job.

The limits are experimental hard safety limits derived from existing canonical limits and 30-fixture workloads. The server canonical contract remains separately bounded by 50 MiB total Markdown and 10,000 messages.

Unsafe links produce a structured `UNSAFE_CONTENT` failure. Oversized documents produce `RESOURCE_LIMIT_EXCEEDED`. Unsupported schemas produce `UNSUPPORTED_SCHEMA`.

## E. Browser compatibility

Actual Chromium runtime verification passed 3/3 Worker runs and 3/3 main-thread comparison runs using synthetic canonical JSON intercepted through `/api/conversation`.

The isolated `/client-processing` route loaded the Worker, received progress, returned a prepared result and remained independent of PDF/Puppeteer.

Firefox, Safari, Android, iOS and real low-end devices were not tested.

## F. Performance comparison

Node shared preparation, 20 runs:

| Metric | Server/client preparation core |
| --- | ---: |
| Median elapsed | about 0.028 ms after warm iterations; first run 1.960 ms |
| Prepared output | 563 bytes |
| Input | 914-byte synthetic fixture |

Browser Chromium experiment:

| Metric | Main thread | Web Worker |
| --- | ---: | ---: |
| Successful runs | 3/3 | 3/3 |
| Worker initialization | N/A | Actual module loaded lazily |
| PDF generation | No | No |
| Prepared output | 563-byte class of result | 563-byte class of result |
| Cancellation | Route Cancel button terminates retrieval/processor | Worker manager deadline can terminate |

These synthetic results measure elapsed processing only, not browser CPU time or device memory.

## G. Bundle impact

Measured from the production build:

- Homepage first load: 118 kB.
- Shared homepage JavaScript: 103 kB.
- `/client-processing` route first load: 104 kB.
- Worker bundle: 9517 bytes.
- Worker is emitted as `gptpdf-document-processing.<hash>.js`.
- The homepage does not initialize a Worker.
- The processing modules are loaded through the opt-in route/dynamic imports.

The Homepage unchanged from the Phase 3 build size report.

## H. Security

- Canonical data is runtime-validated twice in the client path.
- Raw executable tags are removed outside code fences.
- Literal HTML inside fenced code remains literal source, not markup.
- Unsafe Markdown link schemes are rejected.
- Dangerous mathematics commands such as `href`, `url`, `includegraphics`, `input`, `write`, `def` and file operations are rejected.
- Worker output is not inserted as trusted HTML.
- Prepared Markdown is an intermediate representation, not a browser-rendered or executed HTML artifact.
- The route makes no external resource requests beyond the existing same-origin retrieval API.
- No conversation content or media URLs are logged.

## I. Regression results

- Web tests: **88/88 passed**.
- Analytics tests: **2/2 passed**.
- Web TypeScript: passed.
- Production build: passed, 4/4 tasks.
- Browser Worker: 3/3 runs passed.
- Browser main-thread comparison: 3/3 runs passed.
- Controlled `mixed-formatting` PDF smoke: 3/3 passes.
- Cold median elapsed: 856.670 ms.
- Warm median elapsed: 409.888 ms.
- Cold PDF median: 137091 bytes.
- Warm PDF median: 136962 bytes.
- Existing full 30-fixture PDF corpus passed in the Phase 3 shared-retrieval integration, and this change did not modify the server renderer.
- Existing ESLint configuration remains blocked.

## J. Changed files

Created:

- [docs/phases/PHASE_4_MANDATE.md](/home/praful/GPT-to-PDF/docs/phases/PHASE_4_MANDATE.md)
- [client-document-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-document-processing.ts)
- [client-document-processing.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-document-processing.test.ts)
- [client-conversation-retrieval.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-conversation-retrieval.ts)
- [client-conversation-retrieval.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-conversation-retrieval.test.ts)
- [client-processing-worker.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing-worker.ts)
- [client-processing.worker.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing.worker.ts)
- [client-processing-manager.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing-manager.ts)
- [client-processing/page.tsx](/home/praful/GPT-to-PDF/apps/web/app/client-processing/page.tsx)
- [benchmark-client-processing.ts](/home/praful/GPT-to-PDF/apps/web/scripts/benchmark-client-processing.ts)
- [browser-phase4-test.ts](/home/praful/GPT-to-PDF/apps/web/scripts/browser-phase4-test.ts)
- [PHASE_4_CLIENT_PROCESSING.md](/home/praful/GPT-to-PDF/docs/benchmarks/PHASE_4_CLIENT_PROCESSING.md)

Modified:

- [HeroInputCard.tsx](/home/praful/GPT-to-PDF/apps/web/components/HeroInputCard.tsx): opt-in local preparation state and cancellation.
- [package.json](/home/praful/GPT-to-PDF/apps/web/package.json): client benchmark and browser test scripts.

No source implementation was deleted.

## K. Remaining blockers

- Real KaTeX/MathJax layout rendering was not moved to a Worker.
- Real low-end Android/iOS devices remain deferred.
- Firefox/Safari runtime evidence is unavailable.
- Browser heap and whole-device memory could not be measured accurately.
- Cold/warm Worker initialization was not timing-separated by the browser script.
- Browser CPU time was not measured.
- Phase 3 DNS-rebinding, DailyStatistic and production-monitoring blockers remain.
- The existing retrieval API deployment remains unapproved.
- Real upstream media accessibility remains unverified.

## L. Phase 5 readiness

Phase 4 provides a stable prepared-document boundary and a tested Worker lifecycle, but no final PDF engine decision was made. It is ready for a separate, evidence-based Phase 5 renderer investigation.

## Acceptance checklist

| Criterion | Status |
| --- | --- |
| Canonical contract remains authoritative | PASS |
| Shared processing avoids duplicate implementations | PASS |
| Worker modules exclude server dependencies | PASS |
| Existing PDF generation remains operational | PASS |
| Canonical browser response consumption is bounded | PASS |
| Runtime validation works | PASS |
| Actual Web Worker execution is verified | PASS |
| Markdown and math source preserve semantics | PASS |
| Prepared output trust model documented | PASS |
| No persistent storage | PASS |
| One active job | PASS |
| Explicit resource budgets | PASS |
| Oversized workloads return structured failures | PASS |
| Cancellation and Worker termination | PASS |
| Stale-result isolation | PASS |
| Progress reporting | PASS |
| Unsafe HTML/links/math rejected or escaped | PASS |
| Unexpected external resource requests prevented | PASS |
| Chromium runtime test passed | PASS |
| Bundle impact measured | PASS |
| Real-device limitations documented | DEFERRED |
| Server PDF smoke passed | PASS |
| Relevant tests/build pass | PASS |
| Historical baselines unchanged | PASS |
| No unauthorized deployment | PASS |
