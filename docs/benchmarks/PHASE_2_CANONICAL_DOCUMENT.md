# GPTtoPDF 2.0 — Phase 2 Canonical Document Report

**Status:** implementation and local verification complete; production deployment remains separately gated  
**Date:** 2026-12-09

## A. Executive summary

Phase 2 established one production canonical document boundary between ChatGPT source extraction and Chromium PDF rendering.

The ChatGPT DOM/hydration/JSON extraction layer now converts source messages once into canonical Markdown blocks. The Chromium renderer consumes `CanonicalDocument` directly. It no longer reparses an obsolete source-conversation HTML representation or converts the extracted conversation back into source-specific objects before rendering.

The public HTTP generation contract and PDF output workflow remain unchanged. Existing PDF rendering, cancellation, timeout, security, Redis and telemetry behavior remain in place.

## B. Previous versus new architecture

Before Phase 2:

```text
upstream HTML
  -> ChatGPT extraction
  -> ParsedConversation<Message.html>
  -> restore/sanitize HTML
  -> HTML to Markdown
  -> Markdown to academic HTML
  -> Puppeteer PDF
```

After Phase 2:

```text
upstream HTML
  -> ChatGPT source adapter
  -> CanonicalDocument v1
     { schemaVersion, title, messages, warnings }
  -> shared Markdown/math processing
  -> Chromium/Puppeteer renderer
  -> PDF bytes
```

Source extraction owns source HTML selectors, hydration and JSON fallback. The canonical document owns portable document structure and Markdown content. The renderer owns Puppeteer, page layout, CSS, typography and PDF configuration.

## C. Canonical document contract

The authoritative contract is in [canonical-document.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.ts):

```ts
const CANONICAL_DOCUMENT_SCHEMA_VERSION = 1 as const;

type CanonicalMessageRole =
  | 'user'
  | 'assistant'
  | 'system'
  | 'unknown';

type MediaReference = {
  type: 'image';
  opaqueId: string;
  provider: 'chatgpt';
  alternativeText?: string;
  declaredWidth?: number;
  declaredHeight?: number;
  position: number;
  availability: 'unknown' | 'available' | 'unavailable';
};

type CanonicalContentBlock =
  | { type: 'markdown'; markdown: string }
  | { type: 'media'; media: MediaReference };

type CanonicalMessage = {
  role: CanonicalMessageRole;
  blocks: CanonicalContentBlock[];
};

type DocumentWarning = {
  code:
    | 'role-unknown'
    | 'partial-extraction'
    | 'unsupported-content'
    | 'media-reference';
  message: string;
};

type CanonicalDocument = {
  schemaVersion: typeof CANONICAL_DOCUMENT_SCHEMA_VERSION;
  title: string;
  messages: CanonicalMessage[];
  warnings: DocumentWarning[];
};
```

Markdown is deliberately used as the smallest existing semantically portable representation for paragraphs, headings, formatting, lists, blockquotes, code, tables and mathematics. The renderer does not receive raw upstream HTML.

Media references are opaque contract metadata. The implementation does not contain downloaded bytes, signed retrieval URLs, image proxying or image fetching.

Runtime limits are:

- title: 2048 characters
- messages: 10,000
- blocks per message: 100
- 8 MiB Markdown per block
- 50 MiB Markdown per document
- 1000 media references
- 512-character opaque media IDs
- 4096-character alternative text

These limits bound the new trust boundary. They were chosen from existing export complexity and upstream response limits; no existing 30-fixture conversation was rejected.

Validation is performed once in `generatePdf()` and also exposed as `validateCanonicalDocument()`. Internally owned canonical documents are not reserialized or repeatedly validated.

## D. Processing lifecycle

The complete server workflow is now:

1. Fetch upstream ChatGPT HTML as the existing bounded response.
2. Run `parseChatGptSourceDetailed()` once.
3. Preserve existing parser diagnostics and DOM/hydration/embedded-JSON fallback precedence.
4. Convert each extracted source message once into sanitized Markdown.
5. Recover rendered KaTeX/MathJax source before Markdown conversion.
6. Validate the resulting `CanonicalDocument`.
7. Render canonical Markdown blocks with the existing Markdown/Math processing and Chromium renderer.
8. Return the unchanged PDF byte contract and `X-PDF-Stats` response metadata.

The old HTML-to-Markdown transformation was moved out of `generate-pdf.ts`. The former per-message renderer no longer calls `restoreRenderedMathSource()`, `sanitizeMessageHtml()`, or `htmlToMarkdownSource()`.

No canonical document is JSON serialized during ordinary same-process rendering.

## E. Portability

Portable modules:

- [canonical-document.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.ts): types and runtime validation only.
- [markdown-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/markdown-processing.ts): normalization and delimiter processing only.

Environment-specific modules:

- [chatgpt-source-adapter.ts](/home/praful/GPT-to-PDF/apps/web/lib/chatgpt-source-adapter.ts): Cheerio and ChatGPT extraction.
- [generate-pdf.ts](/home/praful/GPT-to-PDF/apps/web/lib/generate-pdf.ts): unified Markdown rendering, Puppeteer and filesystem/Chromium initialization.
- [parse-chat.ts](/home/praful/GPT-to-PDF/apps/web/lib/parse-chat.ts): ChatGPT source parser and diagnostics.

Static compatibility is established by direct import and monorepo TypeScript builds. The canonical and Markdown modules contain no Node.js filesystem, Next.js, Prisma, Redis, Puppeteer or DOM APIs. Browser runtime execution was not performed.

## F. Performance comparison

### Complete 30-fixture corpus

| Metric | Phase 1 | Phase 2 | Difference | Measurement limitation |
| --- | ---: | ---: | ---: | --- |
| Cold elapsed median | 803.679 ms | 802.159 ms | -1.520 ms (-0.19%) | 30 heterogeneous fixtures, one run each; not production P95 |
| Warm elapsed median | 381.880 ms | 390.111 ms | +8.231 ms (+2.16%) | Small timing variation; warm state differs |
| Cold Node CPU median | 285.847 ms | 246.904 ms | -38.943 ms (-13.62%) | `process.cpuUsage()` wrapper interval |
| Warm Node CPU median | 55.709 ms | 52.999 ms | -2.710 ms (-4.86%) | Wrapper interval; no production distribution |
| Cold Chromium CPU lower bound median | 1260 ms | 1245 ms | -15 ms (-1.19%) | 250 ms `/proc` sampling; short-lived processes may be missed |
| Warm Chromium CPU lower bound median | 400 ms | 395 ms | -5 ms (-1.25%) | Same sampled lower-bound limitation |
| Cold sampled peak PSS max | 568.413 MiB | 576.740 MiB | +8.327 MiB (+1.46%) | PSS sampled, not cgroup memory |
| Warm sampled peak PSS max | 586.625 MiB | 659.079 MiB | +72.454 MiB (+12.35%) | PSS missed peaks and sample variance; not an exact memory measurement |
| PDF output size median | 110263.5 bytes | 110161 bytes | -102.5 bytes (-0.09%) | Heterogeneous fixture median |

### Controlled `mixed-formatting`, three runs

| Metric | Phase 1 median | Phase 2 median | Difference | Limitation |
| --- | ---: | ---: | ---: | --- |
| Cold elapsed | 868.519 ms | 876.590 ms | +8.071 ms (+0.93%) | Three local runs |
| Warm elapsed | 418.161 ms | 416.615 ms | -1.546 ms (-0.37%) | Three local runs |
| Cold Node CPU | 263.299 ms | 345.404 ms | +82.105 ms (+31.19%) | Wrapper interval; no production claim |
| Warm Node CPU | 84.071 ms | 71.463 ms | -12.608 ms (-15.0%) | Wrapper interval |
| Cold Chromium lower bound | 1450 ms | 1340 ms | -110 ms (-7.59%) | `/proc` sampled lower bound |
| Warm Chromium lower bound | 310 ms | 300 ms | -10 ms (-3.23%) | `/proc` sampled lower bound |
| HTML stage | 56 ms | 45 ms | -11 ms | Compatible application timing |
| Browser startup | 341 ms | 363 ms | +22 ms | Application-stage timing |
| Page rendering | 225 ms | 217 ms | -8 ms | Application-stage timing |
| PDF printing | 105 ms | 101 ms | -4 ms | Application-stage timing |
| Cold PDF size | 136515 bytes | 136990 bytes | +475 bytes (+0.35%) | Chromium serialization variation |

No resource measurement supports a production cost or P95 claim.

## G. Regression verification

Final test counts:

- Web application tests: **72/72 passed**.
- Analytics tests: **2/2 passed**.
- Web TypeScript: passed.
- Monorepo production build: passed, 4/4 tasks.
- Controlled PDF benchmark: 3/3 passed.
- Complete PDF corpus: 30/30 passed.
- Canonical real-Chromium cancellation smoke: passed; cancellation returned in 564 ms and the shared browser remained available.
- No benchmark orphan Chromium processes or temporary benchmark directories remained.

Canonical-specific tests cover:

- valid documents and block ordering
- unsupported schema versions
- unknown block types
- Markdown, code, table and mathematics conversion
- DOM message order
- invalid and excessive canonical structures

The complete corpus confirmed:

- all marker occurrences
- reading order where supported
- cold/warm successful generation
- 30/30 rasterizations
- 9-page long-conversation fidelity
- RTL, CJK and Unicode marker fidelity

The existing almost-empty ninth page remains a known pagination inefficiency. The existing Arabic/Hebrew extraction-order limitation remains known and is not presented as complete visual bidi validation.

## H. Removed components

Removed from the PDF renderer:

- `sanitizeMessageHtml`
- `restoreRenderedMathSource`
- `normalizeMarkdownSource` local implementation
- `normalizeLatexDelimiters` local implementation
- `collectMarkdownFromNode`
- `htmlToMarkdownSource`
- `ParsedConversation` as the production renderer contract

The source parser's `ParsedConversation` and `Message` names were replaced by `ChatGptSourceConversation` and `ChatGptSourceMessage`, so source types are clearly distinguished from the canonical contract.

The HTML-to-Markdown conversion now occurs once in [chatgpt-source-adapter.ts](/home/praful/GPT-to-PDF/apps/web/lib/chatgpt-source-adapter.ts), not again in the PDF renderer.

No dependency was added or removed. No database record, migration, schema, rendering engine or public API contract was removed.

## I. Changed files

Created:

- [canonical-document.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.ts)
- [markdown-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/markdown-processing.ts)
- [chatgpt-source-adapter.ts](/home/praful/GPT-to-PDF/apps/web/lib/chatgpt-source-adapter.ts)
- [canonical-document.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.test.ts)
- [PHASE_2_CANONICAL_DOCUMENT.md](/home/praful/GPT-to-PDF/docs/benchmarks/PHASE_2_CANONICAL_DOCUMENT.md)

Modified:

- [parse-chat.ts](/home/praful/GPT-to-PDF/apps/web/lib/parse-chat.ts): source-specific type names and retained extraction implementation.
- [generate-pdf.ts](/home/praful/GPT-to-PDF/apps/web/lib/generate-pdf.ts): canonical renderer boundary and removal of HTML conversion passes.
- [route.ts](/home/praful/GPT-to-PDF/apps/web/app/api/generate-pdf/route.ts): source adapter integration and canonical generation input.
- [benchmark-worker.ts](/home/praful/GPT-to-PDF/apps/web/scripts/benchmark-worker.ts): benchmark exercises canonical extraction and rendering.
- [generate-pdf.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/generate-pdf.test.ts): canonical document test inputs.

No historical Phase 0 file or numerical baseline was modified.

## J. Remaining blockers

- Real browser runtime portability and client/Worker execution remain future evidence.
- Real upstream media reference structures remain unverified; media is represented by synthetic contract metadata only.
- Full browser compatibility and actual mobile network consumption remain unmeasured.
- External consumers of the Phase 1 `DailyStatistic` change remain unresolved and are a separate deployment blocker.
- Production Redis/PostgreSQL, Vercel and live upstream behavior remain unavailable.
- The pre-existing missing ESLint configuration remains unresolved.
- PDF visual fidelity still requires representative manual review beyond automated markers and rasterization.

## K. Phase 3 readiness

The canonical document is stable enough for Phase 3 work to define a future lightweight retrieval API behind the source adapter. Phase 3 must not begin without separate authorization.

Phase 3 should consume `CanonicalDocument` rather than raw extracted HTML or Puppeteer-specific objects. It should retain source extraction, canonical validation and renderer-side sanitization as separate trust boundaries.

## Acceptance checklist

| Criterion | Status | Evidence |
| --- | --- | --- |
| Authoritative versioned canonical contract | PASS | `schemaVersion: 1`, typed blocks and runtime validator |
| ChatGPT extraction isolated from rendering | PASS | dedicated source adapter; renderer receives canonical data |
| Canonical document is independent of Puppeteer/Next/DB/Redis | PASS | pure canonical and Markdown modules |
| Existing extraction coverage preserved | PASS | parser fallbacks retained; 30 fixtures pass |
| Existing API contract remains compatible | PASS | same route, filename, MIME and PDF response |
| Message roles and order preserved | PASS | DOM and hydration tests; fixture extraction |
| Text, code, math, table and formatting intact | PASS | canonical/renderer tests and PDF corpus |
| Runtime validation at trust boundaries | PASS | document and block limits, unsupported schema rejection |
| Media contract prepared | PASS | synthetic media reference tests; no image retrieval |
| Portable modules verified | PARTIAL | imports/typechecks pass; browser runtime execution deferred |
| Chromium consumes canonical document | PASS | `generatePdf()` and `buildHtml()` accept canonical documents |
| No duplicate HTML-to-Markdown pass | PASS | conversion occurs in source adapter only |
| No persistent storage or serialization | PASS | in-memory document only |
| Superseded renderer types removed | PASS | production renderer no longer uses `ParsedConversation` |
| Phase 1 cancellation and cleanup preserved | PASS | tests and Chromium benchmark cleanup |
| Historical baselines unchanged | PASS | Phase 0 hashes remained unchanged |
| Controlled performance comparison | PASS | complete and controlled results recorded |
| 30 PDF fixtures pass | PASS | 30/30 |
| No new known fidelity defect | PASS | existing pagination/bidi findings unchanged |
| Web tests/typecheck/build pass | PASS | 72/72, 2/2 analytics, production build |
| Final diff reviewed | PASS | no lockfile/schema/dependency/infrastructure changes |
| Unresolved blockers documented | PASS | this report |
| Unauthorized production changes | NOT APPLICABLE | none performed |
