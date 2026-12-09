# GPTtoPDF 2.0 — Phase 4: Shared Client Processing, Web Workers and Resource Budgets

## 1. Project context
Project: GPTtoPDF
Repository: PrafulCodes/GPT-to-PDF
Website: [https://gpttopdf.site](https://gpttopdf.site)

Our long-term objective is to transform GPTtoPDF into a client-first, server-assisted, resource-efficient, secure, maintainable and hosting-provider-independent document conversion platform.

### Completed phases
**Phase 0 — Performance baseline**

- Reproducible benchmark infrastructure.
- Thirty synthetic regression fixtures.
- Node.js and sampled Chromium CPU measurements.
- Memory and latency measurements.
- Preserved numerical baseline.
**Phase 1 — Computational waste elimination**

- Reduced unnecessary analytics and database operations.
- Improved Redis statistics operations.
- Improved request validation, cancellation and cleanup.
- Bounded local rate-limit state.
**Phase 2 — Canonical document architecture**

- CanonicalDocument schema version 1.
- Markdown and media-reference content blocks.
- Independent ChatGPT source adapter.
- Shared Markdown-processing utilities.
- Existing Chromium renderer consumes canonical documents.
**Phase 3 — Lightweight conversation retrieval API**

- Implemented `POST /api/conversation`.
- Implemented shared conversation retrieval service.
- Both conversation and PDF endpoints reuse retrieval logic.
- Retrieval-only path does not launch Chromium.
- Added canonical validation and stricter URL validation.
- Removed redundant media-reference position field.
- Added independent retrieval concurrency protection.
Latest reported Phase 3 results:

- Web tests: 81/81 passed.
- Analytics tests: 2/2 passed.
- Complete PDF regression corpus: 30/30 passed.
- TypeScript verification: passed.
- Production build: passed.
- Retrieval benchmark median elapsed: 14.084 ms.
- Retrieval benchmark median Node CPU: 29.965 ms.
- Retrieval benchmark canonical JSON: 649 bytes.
- Retrieval benchmark Chromium subprocesses: zero.
These are local synthetic measurements, not production infrastructure measurements.

Phase 3 has been conditionally accepted for isolated local development.

Production deployment is not approved.

We are now authorized to begin Phase 4.

## 2. Required existing documents
Read:

- `docs/benchmarks/PHASE_0_BASELINE.md`
- `docs/benchmarks/phase-0-numerical-baseline.json`
- `docs/benchmarks/PHASE_1_OPTIMIZATION.md`
- `docs/benchmarks/PHASE_2_CANONICAL_DOCUMENT.md`
- `docs/benchmarks/PHASE_3_RETRIEVAL_API.md`
- `apps/web/benchmarks/fixtures.json`
Read the Engineering Master Plan if available.

This mandate is self-contained. If previous session attachments or the master plan cannot be located, continue using this document.

Do not repeat previously completed implementation phases.

Save this mandate as:

`docs/phases/PHASE_4_MANDATE.md`

Maintain only one authoritative copy of the mandate.

## 3. Primary objective
Implement and experimentally validate a shared, browser-compatible document-processing pipeline capable of executing appropriate computation on the user's device.

The client processing pipeline must:

- Consume validated CanonicalDocument v1.
- Reuse existing portable processing logic.
- Preserve supported Markdown, code, mathematical expressions and tables.
- Move sufficiently expensive computation away from the browser's main thread.
- Enforce explicit resource budgets.
- Support cancellation.
- Provide useful processing progress.
- Produce a renderer-independent prepared document or safe rendering representation.
- Avoid unnecessary memory allocation and data movement.
This phase prepares client-side document processing.

It does not select or implement the final client-side PDF generation engine.

The existing server-side PDF generation path must remain operational.

## 4. Confirmed architecture
Target experimental processing lifecycle:

```
Existing conversation retrieval API
        |
        v
Bounded canonical JSON response
        |
        v
Client document validation
        |
        v
Web Worker
        |
        +-- Shared Markdown processing
        +-- Mathematical source processing
        +-- Necessary rendering preparation
        +-- Resource-budget enforcement
        +-- Progress and cancellation
        |
        v
Prepared document result
        |
        v
Future PDF renderer
```
The actual ownership of each processing stage must be determined from verified runtime compatibility.

Do not force DOM-dependent operations into a Worker.

Keep browser-specific DOM construction on the main thread when necessary, with bounded work.

Keep the production frontend using its existing PDF generation workflow throughout Phase 4.

Any experimental client-processing integration must remain isolated from the default production user journey.

## 5. Strict scope restrictions
Do not:

- Implement the final browser-native printing workflow.
- Select the final client PDF engine.
- Introduce jsPDF, pdf-lib or another PDF writer prematurely.
- Replace the existing Chromium renderer.
- Implement the production hybrid fallback selector.
- Implement image downloading, image proxying or compression.
- Introduce additional export formats.
- Implement IndexedDB persistence without a demonstrated requirement.
- Implement conversation or PDF caching.
- Introduce WebAssembly without separately approved evidence.
- Introduce a new frontend framework.
- Migrate hosting.
- Redesign the website.
- Change public PDF API contracts.
- Remove existing security controls.
- Modify historical benchmark measurements.
- Change fixture expectations to conceal regressions.
- Perform production load tests.
- Commit, push or deploy.
No unnecessary backup files, duplicate implementations, copied source trees, `.bak` or `.old` files.

Use Git for source version history.

Remove superseded code after verifying its replacement.

Keep required server rendering and compatibility fallbacks.

## 6. Development environment
Reuse the existing Fedora development environment:

- AMD Ryzen 5 7520U.
- Four CPU cores and eight threads.
- Approximately 8 GB installed RAM.
- Node.js 22.12.0.
- npm 10.8.2.
- Existing project dependencies.
- Existing Puppeteer browser installation.
- Python 3.
- Existing PDF validation utilities.
Use:

```
export PATH="$HOME/.local/share/gptpdf-phase0/npm-10.8.2/bin:$HOME/.local/share/gptpdf-phase0/node-v22.12.0-linux-x64/bin:$PATH"

node --version
npm --version
```
Verify the expected versions.

Do not reinstall existing dependencies or browser binaries unnecessarily.

Use bounded benchmark and build concurrency.

Check effective available memory before expensive operations.

Do not lower existing memory safety thresholds merely to complete a test.

## 7. Preliminary verification gate
Before implementing the client-processing pipeline, inspect the current Phase 3 state.

### 7.1 Retrieval contract
Verify the actual:

- Request format.
- Successful response format.
- Error response format.
- Canonical schema.
- Request limits.
- Response limits.
- Timeout behavior.
- Rate-limit behavior.
- Cancellation behavior.
The endpoint is reportedly:

`POST /api/conversation`

with a `shareUrl` request property.

Use the actual implementation rather than assuming the illustrative examples are exact.

Verify at least one successful retrieval through the actual local HTTP route using isolated mocked upstream content.

The earlier malformed-input smoke test alone does not establish successful end-to-end retrieval.

Do not introduce a production-accessible mock endpoint.

### 7.2 Canonical security
Treat every canonical document received by the browser as untrusted.

Verify protection against:

- Executable HTML.
- Script injection.
- Unsafe Markdown links.
- Event-handler attributes.
- Malicious mathematical commands.
- Unauthorized external resource requests.
- Malformed document structures.
- Unexpected media references.
- Excessively large or deeply nested content.
Preserve escaped HTML examples inside legitimate code blocks.

Runtime schema validation does not replace content sanitization.

### 7.3 Known production blockers
Preserve the following unresolved issues:

- DNS rebinding and connection-level destination enforcement.
- Justification of retrieval concurrency 10.
- External DailyStatistic consumers.
- Real HTTP disconnect behavior.
- Production Redis, PostgreSQL and Vercel measurements.
- Real upstream media accessibility.
- Existing ESLint configuration.
Do not deploy the retrieval API.

Do not expand live upstream exposure merely to test client processing.

Use synthetic documents and isolated local retrieval mocks.

If a critical document safety defect affects the experimental client-processing path, resolve it before proceeding.

Other documented production-only blockers may remain deferred for isolated local development.

## 8. Stage A — Inventory existing computation
Inspect relevant modules, including:

- `canonical-document.ts`
- `markdown-processing.ts`
- `chatgpt-source-adapter.ts`
- `conversation-retrieval.ts`
- `math-renderer.ts`
- `generate-pdf.ts`
- Existing sanitization utilities.
- Existing rendering templates.
- Frontend export orchestration.
- Existing benchmark and test infrastructure.
Verify actual repository paths.

Identify every existing processing operation.

Classify each operation as:

1. Server-only.
2. Environment-independent.
3. Browser-compatible but main-thread-dependent.
4. Worker-compatible.
5. Rendering-engine-specific.
6. Unnecessary or duplicated.
For every operation, document:

- Existing owner.
- Dependencies.
- Input representation.
- Output representation.
- Estimated or measured resource cost.
- Runtime restrictions.
- Whether the operation is interruptible.
Pay particular attention to:

- Markdown normalization.
- LaTeX delimiter normalization.
- Markdown tokenization.
- Mathematical rendering.
- Code processing.
- Link validation.
- Sanitization.
- Document construction.
- HTML generation.
Do not move server-specific extraction into the browser merely to maximize client-side computation.

The existing retrieval API already produces canonical documents.

Do not fetch the same conversation or normalize the same content again without justification.

## 9. Stage B — Shared processing core
Consolidate genuinely portable processing logic into the smallest coherent set of shared modules.

The portable core must not depend on:

- Puppeteer.
- Chromium.
- Next.js server request objects.
- Prisma.
- Redis.
- Node.js filesystem APIs.
- Node.js process APIs.
- Browser-only DOM APIs where Worker execution is required.
Inspect transitive dependencies carefully.

Do not assume that every JavaScript library is Worker-compatible.

Reuse existing workspace boundaries.

Avoid creating a separate package for every utility.

The shared core should expose small, clearly defined operations accepting ordinary serializable data.

Preserve one authoritative implementation for common processing behavior.

The existing server renderer should reuse shared processing where doing so preserves correctness and avoids duplication.

Do not maintain two independent Markdown or mathematics processing implementations for client and server.

Retain environment-specific adapters only where actual runtime differences require them.

## 10. Stage C — Client retrieval and bounded response consumption
Implement the minimum experimental client retrieval integration.

Use the existing same-origin conversation API.

Requirements:

- One request per intended retrieval.
- No redundant retry loop.
- AbortSignal support.
- Correct HTTP error handling.
- Content-type verification.
- Bounded response consumption.
- Runtime canonical validation.
- Clear unsupported-version handling.
Do not blindly call `response.json()` on an arbitrarily large response.

The server currently reports a 16 MiB canonical JSON limit. Establish a separate, evidence-backed client processing budget.

Where appropriate, consume the response stream with a byte cap before decoding and parsing.

Do not rely exclusively on Content-Length.

Account for decoded text, JSON parsing allocations and structured-clone overhead.

Avoid constructing multiple complete copies of the same response.

If the client budget is exceeded, produce a structured resource-limit result rather than freezing the device.

Do not silently truncate a conversation and present an incomplete document as successful.

## 11. Stage D — Web Worker processing architecture
Implement one minimal Worker-based processing pipeline.

Prefer the existing application build tooling and native Web Worker capabilities.

Do not introduce a large Worker framework.

Define a typed communication protocol supporting:

- Processing request.
- Unique job identifier.
- Processing options where required.
- Progress update.
- Successful result.
- Structured warning.
- Structured failure.
- Resource-budget rejection.
- Cancellation.
Illustrative protocol:

```
type ProcessingRequest = {
  type: 'process';
  jobId: string;
  document: CanonicalDocument;
};

type CancellationRequest = {
  type: 'cancel';
  jobId: string;
};
```
These definitions are illustrative. Implement the smallest appropriate protocol for the actual processing pipeline.

Requirements:

- Explicit job ownership.
- Predictable job lifecycle.
- Bounded active job count.
- No unbounded queue.
- No Worker pool unless measured evidence justifies one.
- No unnecessary Worker creation on ordinary homepage visits.
- Lazy initialization when client processing is requested.
- Reliable termination and cleanup.
- No unnecessary persistent state.
Start with one Worker and one active processing job.

Do not spawn one Worker per message or CPU core.

More threads can increase memory and scheduling overhead rather than improve performance.

## 12. Stage E — Worker data movement
Investigate the cost of transferring canonical documents and prepared results between the main thread and Worker.

Compare appropriate alternatives:

- Structured-cloning a canonical document.
- Transferring an ArrayBuffer before parsing.
- Performing response parsing inside the Worker where supported.
- Returning a compact prepared representation.
- Returning bounded processing chunks where justified.
Do not introduce repeated JSON serialization simply to pass data between threads.

Use transferable buffers only where the underlying ownership and lifetime are appropriate.

Strings and ordinary objects are not transferable buffers.

Do not claim zero-copy behavior without verifying it.

Avoid retaining the original response, decoded JSON text, parsed canonical document and full prepared representation longer than necessary.

Measure message-transfer and serialization overhead where practical.

Prefer the simplest data-transfer design that meets memory and performance requirements.

## 13. Stage F — Markdown processing
Reuse the existing validated Markdown-processing implementation.

Preserve:

- Paragraphs.
- Headings.
- Nested formatting.
- Lists.
- Blockquotes.
- Inline code.
- Fenced code blocks.
- Tables.
- Links.
- Mathematical source expressions.
- Unicode.
- RTL and CJK content.
Avoid repeated normalization.

Determine whether tokenization can execute inside the Worker using existing dependencies.

If the current Markdown parser requires environment-specific behavior, isolate that requirement rather than duplicating the parser.

Preserve semantic equivalence between server and client processing.

Do not introduce unsafe raw HTML rendering.

Apply appropriate link policies and sanitization at the actual rendering boundary.

Use structured content or safe prepared markup as appropriate.

If prepared HTML is returned, document its trust model and verify that inserting it into the browser cannot execute untrusted code.

Do not assume Worker execution makes generated HTML safe.

## 14. Stage G — Mathematical processing
Inspect the current KaTeX and MathJax integration.

Preserve existing mathematical capabilities.

Determine which operations can safely execute in a Worker:

- Mathematical delimiter normalization.
- Expression identification.
- Tokenization.
- KaTeX rendering where compatible.
- Mathematical warning generation.
Investigate the actual runtime requirements of MathJax.

Do not remove MathJax merely because KaTeX handles most expressions.

If MathJax is required for existing mathematical fidelity:

- Preserve that capability.
- Load it only when required where practical.
- Document environment-specific restrictions.
- Produce a structured unsupported-processing result when a client path cannot safely reproduce the expression.
Do not silently replace unsupported mathematical expressions with incomplete or incorrect output.

Preserve original mathematical source expressions.

Test malformed and unusually complex expressions.

Enforce relevant macro-expansion, expression-size and processing limits.

Do not enable unsafe mathematical trust options.

Avoid network fetching or arbitrary resource access from mathematical content.

## 15. Stage H — Prepared document representation
Define the smallest useful output of the client-processing stage.

It may contain:

- Prepared content.
- Rendering-safe blocks or markup.
- Structured warnings.
- Document characteristics.
- Processing measurements.
- Resource-budget outcome.
Do not introduce a second competing canonical document model.

Distinguish:

- Canonical source semantics.
- Temporary prepared rendering representation.
- Final PDF output.
The prepared representation is an implementation artifact, not a new permanent source-of-truth schema.

Do not embed PDF page layout, page dimensions or engine-specific state into the canonical document.

Do not add a universal layout engine.

Do not persist prepared documents unnecessarily.

The Phase 5 renderer investigation will consume the appropriate prepared representation.

## 16. Stage I — Resource-budget architecture
Implement explicit limits rather than assuming every device can process every conversation.

Evaluate budgets for:

- Response bytes.
- Canonical document size.
- Message count.
- Block count.
- Total text length.
- Markdown complexity.
- Mathematical expression count.
- Individual expression size.
- Processing elapsed time.
- Prepared output size.
- Active job count.
- Temporary allocations where measurable.
Start from existing application limits and observed fixture workloads.

Do not invent arbitrary limits that reject ordinary conversations without evidence.

Distinguish hard safety limits from experimental performance thresholds.

Use cheap document characteristics for initial workload assessment.

Device hints such as `navigator.hardwareConcurrency` and `navigator.deviceMemory` may be useful when available.

However:

- These values may be missing or imprecise.
- They do not establish current free memory.
- They do not reliably identify device performance.
- They must not be the sole reason for selecting or rejecting a processing path.
Use measured workload behavior and actual processing outcomes wherever practical.

Do not implement a complicated adaptive-device classification system.

## 17. Stage J — Cancellation and responsiveness
Preserve the principle that abandoned computation should stop.

Support cancellation:

- Before retrieval.
- During retrieval.
- During response consumption.
- Before Worker initialization.
- During processing.
- Between document-processing units.
- During result delivery.
- On component unmount where relevant.
Use cooperative cancellation where practical.

An AbortSignal cannot automatically interrupt synchronous JavaScript already executing.

A Worker also cannot process a queued cancellation message while executing an uninterrupted synchronous task.

Implement meaningful yielding or processing checkpoints where appropriate.

Avoid yielding after every trivial operation.

Where a Worker becomes unresponsive or exceeds a hard processing deadline, terminate the request-owned Worker safely.

Ensure pending promises settle correctly.

Ensure terminated Workers do not leave active jobs, listeners or timers behind.

Ignore stale results from cancelled or superseded jobs.

Do not allow one cancelled job to terminate unrelated active work.

Do not create uncontrolled timers or background processing.

Test cancellation latency and post-cancellation resource behavior.

## 18. Stage K — Progress reporting
Implement meaningful progress reporting where actual processing stages are observable.

Potential stages:

- Retrieving conversation.
- Validating document.
- Preparing Markdown.
- Processing mathematics.
- Preparing result.
- Completed.
Do not fabricate percentage progress using arbitrary time-based animations.

Where total work is known, report actual processed units.

Where total work is unknown, use an indeterminate state.

Throttle progress messages to avoid unnecessary main-thread updates.

Do not emit a UI update for every Markdown token or mathematical expression.

Preserve the existing production export progress behavior during this phase.

## 19. Stage L — Failure handling and future fallback boundary
Define structured outcomes for:

- Successful processing.
- Invalid canonical document.
- Unsupported schema.
- Unsupported content.
- Resource budget exceeded.
- Worker initialization failure.
- Worker processing failure.
- Cancellation.
- Deadline exceeded.
- Unexpected failure.
Do not implement automatic server fallback during Phase 4.

The production hybrid integration belongs to a later phase.

Prepare a minimal result contract that allows a future orchestrator to decide whether a server fallback is appropriate.

Do not automatically issue another retrieval request following client-processing failure.

Do not introduce multiple automatic retry attempts.

Do not silently reduce document quality.

Do not retain or upload raw conversation HTML as a fallback mechanism.

Document how the current canonical representation could be reused by a future validated server fallback without unnecessarily repeating upstream retrieval.

Do not create the fallback transport endpoint during this phase.

## 20. Stage M — Frontend bundle efficiency
The client-side architecture must not make the homepage unnecessarily heavy.

Measure or inspect:

- Initial JavaScript bundle.
- Worker bundle.
- Markdown-processing dependencies.
- KaTeX dependencies.
- MathJax dependencies.
- Font assets.
- Lazy-loaded processing resources.
- Duplicate dependencies across bundles.
Ensure that client-processing resources are loaded only when required.

Do not initialize the Worker on ordinary homepage visits.

Do not preload the full mathematical processing stack without justification.

Preserve existing SEO, accessibility and responsive behavior.

Distinguish:

- Uncompressed source size.
- Emitted bundle size.
- Compressed transfer size.
- Actual runtime memory.
- Browser initialization overhead.
Do not claim a reduction in downloaded bytes solely because a dependency moved into a separate chunk.

Document additional bytes required for the first client-processing operation.

## 21. Stage N — Browser and Worker runtime verification
Phase 2 and Phase 3 established only partial portability evidence.

Phase 4 requires actual runtime testing.

Reuse the existing Puppeteer installation for local browser testing where practical.

Do not install a large new browser automation framework unnecessarily.

Verify that:

- The Worker loads in an actual browser.
- Shared processing modules execute inside it.
- No Node-only APIs are required at runtime.
- Processing produces the expected result.
- The main thread remains responsive.
- Progress messages reach the client.
- Cancellation works.
- Worker termination works.
- Multiple sequential jobs do not leak resources.
- Unsafe content does not execute or trigger unexpected network requests.
Use synthetic documents and isolated local retrieval fixtures.

Test both ordinary successful processing and malformed inputs.

Where Firefox or other locally available browsers can be tested, report their results separately.

Do not claim Safari, Firefox, Android or iOS compatibility based solely on Chromium execution.

## 22. Stage O — Low-end device feasibility
Investigate performance under constrained resources.

Use controlled desktop-browser emulation where practical:

- CPU throttling.
- Restricted processing budgets.
- Slower network conditions.
- Large conversation workloads.
- Math-heavy conversations.
- Long code blocks.
- Unicode-heavy documents.
- Rapid cancellation.
- Repeated processing.
Measure:

- Processing elapsed time.
- Main-thread blocking.
- Long tasks.
- Worker startup latency.
- Message-transfer overhead.
- Memory where observable.
- Cancellation latency.
- Responsiveness.
- Resource-budget rejection behavior.
Do not describe desktop emulation as an actual low-end Android or older iPhone test.

Browser memory APIs are limited and browser-dependent.

Do not present JavaScript heap measurements as total device RAM consumption.

Provide a concise reproducible real-device test procedure for future testing.

Real-device measurements may remain deferred if suitable hardware is unavailable, but actual local browser Worker execution is a required Phase 4 acceptance criterion.

## 23. Stage P — Performance benchmarking
Reuse existing benchmark fixtures.

Do not build a second large benchmarking framework.

Add only the minimal browser/Worker benchmark tooling necessary to establish reliable evidence.

Compare equivalent processing workloads:

1. Existing server-side content preparation.
2. Browser main-thread processing, as a controlled comparison only.
3. Browser Worker processing.
Measure:

- Processing elapsed time.
- Worker initialization time.
- Data-transfer overhead.
- Main-thread long tasks.
- Prepared result size.
- Input document size.
- Markdown processing time.
- Mathematical processing time.
- Cancellation latency.
- Peak memory where reliably observable.
- Repeated-job memory behavior.
Start with representative short, mixed-formatting, math-heavy and long fixtures.

Expand only where additional measurements are useful.

Use repeated runs for important comparisons.

Distinguish cold Worker startup from warm Worker reuse.

Use compatible measurement boundaries.

`performance.now()` measures elapsed time, not CPU time.

Do not claim browser CPU time unless a valid measurement method establishes it.

Do not reuse the withdrawn Phase 0 figure of 2.293 CPU seconds per worker.

Do not claim production infrastructure savings from experimental client processing.

Remember that moving computation to the client may reduce server expenditure while increasing client CPU, energy and memory requirements.

Measure both sides where practical.

## 24. Stage Q — Semantic and security regression tests
Add focused tests covering:

- Valid canonical documents.
- Unsupported schema versions.
- Malformed messages.
- Unknown block types.
- Oversized response handling.
- Resource-limit rejection.
- Markdown formatting.
- Nested lists.
- Tables.
- Code blocks.
- Inline and display mathematics.
- Complex mathematical environments.
- Unicode.
- RTL and CJK.
- Unsafe URL schemes.
- Malicious embedded HTML.
- Malicious mathematical content.
- Media-reference placeholders.
- Worker initialization.
- Worker failure.
- Processing success.
- Progress reporting.
- Cancellation.
- Hard deadline enforcement.
- Stale result rejection.
- Repeated job cleanup.
- Unexpected network-request prevention.
Compare observable semantic results between shared server and client preparation paths.

Do not merely assert that functions return successfully.

Do not weaken tests to accommodate an incorrect implementation.

## 25. Stage R — Existing PDF regression protection
The existing production server renderer must remain functional.

If shared processing changes affect its output, execute the complete historical PDF regression corpus.

Use:

```
npm --workspace=web run benchmark:baseline -- \
  --runs 1 \
  --concurrency 1
```
Run the controlled mixed-formatting benchmark where the changed shared processing makes a comparison relevant:

```
python3 apps/web/scripts/benchmark-baseline.py \
  --fixture mixed-formatting \
  --runs 3 \
  --concurrency 1
```
Preserve the original fixture expectations.

Check:

- Supported text completeness.
- Message ordering.
- Mathematics.
- Code blocks.
- Tables.
- Page-count expectations.
- Rasterization.
- Existing styling.
- No new rendering failures.
The Phase 3 sequential-marker benchmark correction is a valid test methodology change, but marker checks alone do not prove complete fidelity.

Perform focused semantic and visual comparisons where shared rendering behavior changed.

If the production renderer is entirely unaffected, document why a full repeated benchmark is unnecessary and run the relevant integration and smoke checks.

Do not repeatedly execute expensive benchmarks without engineering justification.

## 26. Stage S — Repository cleanup
Inspect the resulting worktree for:

- Duplicate processing implementations.
- Obsolete helpers.
- Superseded wrappers.
- Unused imports.
- Unused exports.
- Redundant types.
- Unused dependencies.
- Unnecessary generated artifacts.
- Temporary benchmark files.
- Unnecessary backup files.
Remove genuinely obsolete components after checking all references.

Do not remove necessary server rendering capabilities.

Do not delete historical measurements.

Do not retain experimental code that failed validation unless it is a small, clearly justified benchmark or regression artifact.

Do not create permanent alternative implementations as backups.

Keep one authoritative implementation of shared processing.

## 27. Stage T — Final application validation
Run applicable existing checks:

```
npm --workspace=web test

./node_modules/.bin/tsx --test packages/analytics/index.test.ts

./node_modules/.bin/tsc --noEmit -p apps/web/tsconfig.json

npm run build -- --concurrency=1

git diff --check
```
Verify actual commands against the existing repository manifests.

Additionally run:

- Browser runtime tests.
- Worker lifecycle tests.
- Cancellation tests.
- Resource-budget tests.
- Semantic-equivalence tests.
- Relevant PDF regression tests.
- Controlled client-processing benchmarks.
- Frontend bundle inspection.
The existing ESLint configuration blocker may remain deferred.

Do not introduce an unrelated lint framework migration.

Report actual final test counts.

Inspect all changed and untracked files.

Protect unrelated local changes.

Remove only unnecessary artifacts created by this task.

## 28. Required final report
Create:

`docs/benchmarks/PHASE_4_CLIENT_PROCESSING.md`

Maintain one authoritative Phase 4 report.

Include the following sections.

### A. Executive summary
Explain which processing operations moved to the client and why.

### B. Processing ownership
Provide a table:

Operation | Server | Client main thread | Worker | Justification

### C. Architecture
Document:

- Shared processing modules.
- Client retrieval integration.
- Worker lifecycle.
- Message protocol.
- Prepared representation.
- Cancellation mechanism.
- Future fallback boundary.

### D. Resource budgets
Document exact implemented limits, their rationale and failure behavior.

Distinguish hard limits from experimental thresholds.

### E. Browser compatibility
Report actual browser and Worker runtime evidence.

Clearly identify browsers and devices that were not tested.

### F. Performance comparison
Provide:

Metric | Server preparation | Client main thread | Client Worker

Processing elapsed |  |  | 

Initialization |  |  | 

Transfer overhead |  |  | 

Main-thread blocking |  |  | 

Input size |  |  | 

Prepared output size |  |  | 

Memory where measurable |  |  | 

Cancellation latency |  |  | 
Include sample counts, fixture characteristics, runtime versions and measurement limitations.

### G. Bundle impact
Report initial page bundle impact, Worker bundle size, mathematical dependencies and lazy-loading behavior.

### H. Security
Document validation, safe content preparation, unsafe link handling, mathematical safety and unexpected network-request prevention.

### I. Regression results
Report actual tests, browser runtime checks, build outcomes and relevant existing PDF regression results.

### J. Changed and removed files
List every created, modified and deleted repository-relative path.

Explain the purpose of each change.

List removed obsolete functions, types and dependencies.

### K. Remaining blockers
Separate:

- Phase 4 functional blockers.
- Browser and device compatibility limitations.
- Security blockers.
- Production deployment blockers.
- Performance measurement limitations.
- Requirements for Phase 5.
Preserve earlier unresolved production issues.

### L. Phase 5 readiness
Determine whether the client-processing foundation is ready for the PDF engine investigation.

Do not select or implement the final PDF engine.

## 29. Acceptance checklist
Classify every criterion as PASS, FAIL, PARTIAL, DEFERRED or NOT APPLICABLE, with supporting evidence.

### Shared architecture

- One authoritative canonical document contract remains.
- Shared processing avoids duplicate implementations.
- Worker-compatible modules exclude inappropriate server dependencies.
- Environment-specific responsibilities remain clearly separated.
- Existing production PDF generation remains operational.

### Client processing

- Canonical documents can be consumed in the browser.
- Client response consumption is bounded.
- Runtime document validation works.
- Actual Web Worker execution is verified.
- Markdown semantics are preserved.
- Mathematical source and supported processing are preserved.
- Prepared output has a documented trust model.
- No unnecessary persistent storage exists.

### Resource management

- Active job count is bounded.
- Processing budgets are explicit.
- Oversized workloads produce structured failures.
- No silent document truncation occurs.
- Cancellation is supported.
- Unresponsive Workers can be terminated safely.
- Stale results cannot corrupt active jobs.
- Timers and listeners are cleaned up.
- Repeated jobs do not exhibit unexplained memory growth.
- Progress reporting avoids excessive UI updates.

### Security

- Malicious Markdown is handled safely.
- Executable HTML cannot execute.
- Unsafe links are handled appropriately.
- Mathematical content is resource-bounded.
- Unexpected external resource requests are prevented.
- No sensitive media URLs or conversation content are logged.

### Performance and compatibility

- Actual browser runtime tests pass.
- Client-processing measurements are recorded.
- Worker initialization overhead is measured.
- Main-thread responsiveness is evaluated.
- Bundle impact is measured.
- Real-device limitations are documented honestly.
- Existing server processing regressions are checked.
- Relevant PDF fidelity checks pass.

### Repository health

- Relevant tests pass.
- TypeScript verification passes.
- Production build passes.
- Historical baseline files remain unchanged.
- No unnecessary backup implementations exist.
- No unnecessary dependencies are introduced.
- Final Git diff is reviewed.
- Existing frontend export workflow remains unchanged.
- No unauthorized production changes occur.
Do not mark Phase 4 complete merely because the Worker compiles.

Actual runtime execution, meaningful cancellation, bounded processing and supported-content preservation are required.

## 30. Required final response
Provide directly in your final response:

1. Implementation summary.
2. Actual shared processing architecture.
3. Exact computation ownership.
4. Actual Worker message protocol.
5. Exact resource limits.
6. Cancellation and cleanup design.
7. Browser runtime results.
8. Controlled performance measurements.
9. Frontend and Worker bundle impact.
10. Semantic and security test outcomes.
11. Relevant PDF regression results.
12. Complete test counts.
13. Exact created files.
14. Exact modified files.
15. Exact deleted files.
16. Removed obsolete components.
17. Remaining blockers.
18. Phase 4 acceptance status.
19. Phase 5 readiness recommendation.
Do not provide only a link to the local report.

Provide enough evidence for independent engineering review.

## 31. Final execution instructions
Begin with repository inspection and the targeted preliminary checks.

Implement the smallest useful shared client-processing pipeline.

Establish actual Worker runtime compatibility.

Measure performance, memory behavior and main-thread responsiveness.

Implement meaningful resource budgets and cancellation.

Preserve existing functionality.

Remove unnecessary duplicate code after validation.

Complete the engineering report and acceptance checklist.

Do not repeat previous phases.

Do not create unnecessary backups.

Do not implement Phase 5.

Do not commit, push or deploy.

Our engineering philosophy remains:

**Client-first. Server-assisted. Resource-bounded. Provider-independent. Privacy-conscious. Evidence-driven.**

The goal is not to move every possible operation onto the client's device. The goal is to execute necessary computation in the most appropriate environment while preserving fidelity, responsiveness, accessibility, security and long-term maintainability.